import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { QueryTypes, type Transaction } from 'sequelize';
import { RECOVERY_CODE_COUNT, type TwoStepStatus } from '@bible-artisan/contracts';
import { DependencyUnavailableError, TwoStepError } from '../../../common/errors/domain-errors';
import { ENV } from '../../../config/config.module';
import { type Env, twoStepKey } from '../../../config/env';
import { DATABASE } from '../../../database/database.module';
import type { Database } from '../../../database/database';
import { UserRecoveryCode } from '../../../database/models/user-recovery-code.model';
import { UserTwoStep } from '../../../database/models/user-two-step.model';
import { User } from '../../../database/models/user.model';
import { countAttempt } from '../attempt-limit';
import { NotificationEmailService } from '../email/notification-email.service';
import { SessionService } from '../session.service';
import { SecretBox } from './secret-box';
import { base32, matchingStep, otpauthUri } from './totp';

/**
 * Tries within the window before 429. Lower than a password's: only someone who already has the
 * password gets this far, and there are only a million codes.
 */
export const TWO_STEP_MAX_ATTEMPTS = 5;
/** RFC 4226 §4 recommends 160 bits. */
const SECRET_BYTES = 20;

/**
 * Two-step sign-in with an authenticator app (ADR 0001, "two-step sign-in" addendum). Callers check
 * the password themselves, first. Wrong codes have a limit of their own, which the right password
 * does not clear.
 */
@Injectable()
export class TwoStepService {
  private readonly box: SecretBox | null;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ENV) env: Env,
    private readonly sessions: SessionService,
    private readonly emails: NotificationEmailService,
  ) {
    const key = twoStepKey(env);
    this.box = key && new SecretBox(key);
  }

  async status(userId: string): Promise<TwoStepStatus> {
    const [enabled, recoveryCodesLeft] = await Promise.all([
      this.isOn(userId),
      UserRecoveryCode.count({ where: { userId } }),
    ]);
    return { available: this.box !== null, enabled, recoveryCodesLeft };
  }

  async isOn(userId: string, transaction?: Transaction): Promise<boolean> {
    const row = await UserTwoStep.findByPk(userId, { transaction });
    return Boolean(row?.enabledAt);
  }

  /**
   * A new secret to put in an authenticator app. Nothing changes until `enable` gets a code from
   * it; starting again replaces a secret that was never used.
   */
  async start(userId: string, email: string): Promise<{ secret: string; uri: string }> {
    const secret = randomBytes(SECRET_BYTES);
    const started = await this.db.query(
      `INSERT INTO user_two_step (user_id, secret_sealed) VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE
         SET secret_sealed = EXCLUDED.secret_sealed, failed_attempts = 0
         WHERE user_two_step.enabled_at IS NULL
       RETURNING user_id`,
      { bind: [userId, this.requireBox().seal(secret, userId)], type: QueryTypes.SELECT },
    );
    if (started.length === 0) throw new TwoStepError('TWO_STEP_ALREADY_ON');
    return { secret: base32(secret), uri: otpauthUri(secret, email) };
  }

  /**
   * Turns it on with a first code from the app, and signs every other device out: they got in with
   * the password alone. Returns the recovery codes, shown only now.
   */
  async enable(userId: string, sessionId: string, code: string): Promise<string[]> {
    const setUp = await UserTwoStep.findByPk(userId);
    if (!setUp) throw new TwoStepError('TWO_STEP_NOT_STARTED');
    if (setUp.enabledAt) throw new TwoStepError('TWO_STEP_ALREADY_ON');
    const secret = this.requireBox().open(setUp.secretSealed, userId);
    await countAttempt(this.db, 'user_two_step', userId, TWO_STEP_MAX_ATTEMPTS);
    const step = matchingStep(secret, tidy(code), new Date());
    if (step === null) throw new TwoStepError('TWO_STEP_INVALID');
    return this.db.transaction(async (transaction) => {
      await this.lockUser(userId, transaction);
      // Only the secret the code was checked against, and only once.
      const [turnedOn] = await UserTwoStep.update(
        { enabledAt: new Date(), lastUsedStep: step, failedAttempts: 0 },
        {
          where: { userId, enabledAt: null, secretSealed: setUp.secretSealed },
          transaction,
        },
      );
      if (turnedOn === 0) throw new TwoStepError('TWO_STEP_NOT_STARTED');
      await this.sessions.revokeOthers(userId, sessionId, transaction);
      await this.emails.notify(userId, 'two_step_on', transaction);
      return this.replaceRecoveryCodes(userId, transaction);
    });
  }

  /** The second step of signing in, once the password was right. Does nothing while it is off. */
  async checkSignIn(userId: string, code: string | undefined): Promise<void> {
    if (!(await this.isOn(userId))) return;
    if (code === undefined) throw new TwoStepError('TWO_STEP_REQUIRED');
    await this.check(userId, code);
  }

  /** Replaces the recovery codes, given a code. */
  async renewRecoveryCodes(userId: string, code: string): Promise<string[]> {
    await this.check(userId, code);
    return this.db.transaction((transaction) => this.replaceRecoveryCodes(userId, transaction));
  }

  /** Turns it off, given a code. */
  async disable(userId: string, code: string): Promise<void> {
    await this.check(userId, code);
    await this.db.transaction(async (transaction) => {
      await this.lockUser(userId, transaction);
      const removed = await UserTwoStep.destroy({ where: { userId }, transaction });
      if (removed > 0) await this.emails.notify(userId, 'two_step_off', transaction);
    });
  }

  /** Takes a code from the app or a recovery code, either of them once. */
  private async check(userId: string, typed: string): Promise<void> {
    const twoStep = await UserTwoStep.findByPk(userId);
    if (!twoStep?.enabledAt) throw new TwoStepError('TWO_STEP_NOT_STARTED');
    const code = tidy(typed);
    // Opened before the try is counted: a missing key must not use up the tries that a recovery
    // code needs.
    const secret = /^\d{6}$/.test(code)
      ? this.requireBox().open(twoStep.secretSealed, userId)
      : null;
    await countAttempt(this.db, 'user_two_step', userId, TWO_STEP_MAX_ATTEMPTS);
    if (secret) {
      const step = matchingStep(secret, code, new Date());
      // The comparison in SQL decides between two requests with the same code.
      const taken =
        step === null
          ? []
          : await this.db.query(
              `UPDATE user_two_step SET last_used_step = $2, failed_attempts = 0
                WHERE user_id = $1 AND last_used_step < $2 RETURNING user_id`,
              { bind: [userId, step], type: QueryTypes.SELECT },
            );
      if (taken.length > 0) return;
    } else {
      const used = await UserRecoveryCode.destroy({
        where: { userId, codeHash: hashRecoveryCode(userId, code) },
      });
      if (used > 0) {
        await UserTwoStep.update({ failedAttempts: 0 }, { where: { userId } });
        return;
      }
    }
    throw new TwoStepError('TWO_STEP_INVALID');
  }

  /**
   * First in a transaction that turns it on or off. A sign-in holds this row until its session is
   * written, so one that began before is seen, and signed out, by `enable`. A purge takes it first
   * too, so the two can't deadlock.
   */
  private async lockUser(userId: string, transaction: Transaction): Promise<void> {
    await User.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE });
  }

  private async replaceRecoveryCodes(userId: string, transaction: Transaction): Promise<string[]> {
    // Two replacements at once take turns, so only one set is left.
    await UserTwoStep.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE });
    const codes = Array.from({ length: RECOVERY_CODE_COUNT }, newRecoveryCode);
    await UserRecoveryCode.destroy({ where: { userId }, transaction });
    await UserRecoveryCode.bulkCreate(
      codes.map((code) => ({ userId, codeHash: hashRecoveryCode(userId, tidy(code)) })),
      { transaction },
    );
    return codes;
  }

  /** Without the key (TWO_STEP_KEY) app codes can't be checked; recovery codes still work. */
  private requireBox(): SecretBox {
    if (!this.box) throw new DependencyUnavailableError();
    return this.box;
  }
}

/** Codes are shown in groups and typed in many ways: spaces, hyphens and case don't matter. */
const tidy = (code: string): string => code.replace(/[\s-]/g, '').toLowerCase();

/** Twelve letters and digits, `xxxx-xxxx-xxxx`: 60 random bits, and never six digits. */
function newRecoveryCode(): string {
  const code = base32(randomBytes(8)).slice(0, 12).toLowerCase();
  return `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8)}`;
}

const hashRecoveryCode = (userId: string, code: string): string =>
  createHash('sha256').update(`${userId}:${code}`).digest('hex');
