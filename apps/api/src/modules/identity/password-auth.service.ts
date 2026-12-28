import { Inject, Injectable } from '@nestjs/common';
import { literal, Op, QueryTypes, type Transaction } from 'sequelize';
import {
  AccountDeletedError,
  EmailTakenError,
  InvalidCredentialsError,
  RateLimitedError,
} from '../../common/errors/domain-errors';
import type { Database } from '../../database/database';
import { DATABASE } from '../../database/database.module';
import { User } from '../../database/models/user.model';
import { UserPassword } from '../../database/models/user-password.model';
import type { SignedInUser } from './auth.service';
import { hashPassword, verifyPassword } from './password-hash';
import { SessionService } from './session.service';

/** Sign-in tries an account takes within the window before it answers 429. */
export const PASSWORD_MAX_ATTEMPTS = 10;
export const PASSWORD_ATTEMPT_WINDOW_MINUTES = 15;

const WINDOW_SQL = `interval '${PASSWORD_ATTEMPT_WINDOW_MINUTES} minutes'`;

/**
 * Email and password accounts and sign-in (ADR 0001, "email and password sign-in" addendum).
 * Choosing a new password is `AuthService.resetPassword`: it needs an emailed code. Hashing is slow
 * on purpose and never runs inside a transaction.
 */
@Injectable()
export class PasswordAuthService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly sessions: SessionService,
  ) {}

  /**
   * Creates the account and signs it in. Any existing account, one that never chose a password or
   * is being deleted included, is `EMAIL_TAKEN`: knowing an email must never be enough to put a
   * password on someone's account. `email` is already normalized by the contract schema.
   */
  async signUp(
    email: string,
    password: string,
    presentedToken: string | undefined,
  ): Promise<{ user: SignedInUser; token: string }> {
    if ((await User.count({ where: { normalizedEmail: email } })) > 0) throw new EmailTakenError();
    const passwordHash = await hashPassword(password);
    return this.db.transaction(async (transaction) => {
      // The unique email decides between two sign-ups at once.
      const [user] = await this.db.query<SignedInUser>(
        `INSERT INTO "user" (normalized_email) VALUES ($1)
         ON CONFLICT (normalized_email) DO NOTHING
         RETURNING id, normalized_email AS email, display_name AS "displayName", timezone`,
        { bind: [email], type: QueryTypes.SELECT, transaction },
      );
      if (!user) throw new EmailTakenError();
      await UserPassword.create({ userId: user.id, passwordHash }, { transaction });
      return this.openSession(user, presentedToken, transaction);
    });
  }

  /**
   * Checks the password and issues a fresh session, revoking the presented one. A wrong password,
   * an unknown email and an account without a password read the same and take as long.
   */
  async signIn(
    email: string,
    password: string,
    presentedToken: string | undefined,
  ): Promise<{ user: SignedInUser; token: string }> {
    const [account] = await this.db.query<SignedInUser & { passwordHash: string | null }>(
      `SELECT u.id, u.normalized_email AS email, u.display_name AS "displayName", u.timezone,
              p.password_hash AS "passwordHash"
         FROM "user" u LEFT JOIN user_password p ON p.user_id = u.id
        WHERE u.normalized_email = $1`,
      { bind: [email], type: QueryTypes.SELECT },
    );
    if (account?.passwordHash) await this.countAttempt(account.id);
    let correct: boolean;
    try {
      correct = await verifyPassword(password, account?.passwordHash ?? null);
    } catch (error) {
      // Too busy to check it: that try told nobody anything, so it does not count.
      if (account) {
        await UserPassword.update(
          { failedAttempts: literal('failed_attempts - 1') },
          { where: { userId: account.id, failedAttempts: { [Op.gt]: 0 } } },
        );
      }
      throw error;
    }
    if (!account || !correct) throw new InvalidCredentialsError();

    const { passwordHash, ...user } = account;
    return this.db.transaction(async (transaction) => {
      // The user row is locked before the password row, the order `resetPassword` and a purge take
      // them in: the other way round, two at once deadlock and a reset loses its emailed code.
      const [active] = await this.db.query(
        `SELECT 1 FROM "user" u
          WHERE u.id = $1 AND u.deletion_requested_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM account_deletion d WHERE d.user_id = u.id)
            FOR KEY SHARE OF u`,
        { bind: [user.id], type: QueryTypes.SELECT, transaction },
      );
      if (!active) throw new AccountDeletedError();
      // Only while that password is still the account's: one replaced since it was read signs
      // nobody in. The row lock makes a password change that comes next revoke this session too.
      const [current] = await UserPassword.update(
        { failedAttempts: 0 },
        { where: { userId: user.id, passwordHash }, transaction },
      );
      if (current === 0) throw new InvalidCredentialsError();
      return this.openSession(user, presentedToken, transaction);
    });
  }

  private async openSession(
    user: SignedInUser,
    presentedToken: string | undefined,
    transaction: Transaction,
  ): Promise<{ user: SignedInUser; token: string }> {
    if (presentedToken) await this.sessions.revoke(presentedToken, transaction);
    const { token } = await this.sessions.create(user.id, transaction);
    return { user, token };
  }

  /**
   * Counts one try, atomically and BEFORE the password is checked, so guesses sent at once can't
   * exceed the limit. A window that has passed starts again at one.
   */
  private async countAttempt(userId: string): Promise<void> {
    const counted = await this.db.query(
      `UPDATE user_password
          SET failed_attempts = CASE WHEN attempts_since <= now() - ${WINDOW_SQL} THEN 1
                                     ELSE failed_attempts + 1 END,
              attempts_since = CASE WHEN failed_attempts = 0
                                      OR attempts_since <= now() - ${WINDOW_SQL} THEN now()
                                    ELSE attempts_since END
        WHERE user_id = $1
          AND (failed_attempts < $2 OR attempts_since <= now() - ${WINDOW_SQL})
        RETURNING user_id`,
      { bind: [userId, PASSWORD_MAX_ATTEMPTS], type: QueryTypes.SELECT },
    );
    if (counted.length > 0) return;
    const [wait] = await this.db.query<{ seconds: number }>(
      `SELECT ceil(extract(epoch FROM attempts_since + ${WINDOW_SQL} - now()))::int AS seconds
         FROM user_password WHERE user_id = $1`,
      { bind: [userId], type: QueryTypes.SELECT },
    );
    throw new RateLimitedError(Math.max(1, wait?.seconds ?? 1));
  }
}
