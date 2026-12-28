import { Inject, Injectable } from '@nestjs/common';
import { Op, QueryTypes, type Transaction, UniqueConstraintError } from 'sequelize';
import type { GoogleProblem } from '@bible-artisan/contracts';
import { DATABASE } from '../../../database/database.module';
import type { Database } from '../../../database/database';
import { User } from '../../../database/models/user.model';
import { NotificationEmailService } from '../email/notification-email.service';
import type { SignInClient } from '../password-auth.service';
import { type ResolvedSession, SessionService } from '../session.service';
import { TwoStepService } from '../two-step/two-step.service';
import type { GoogleIdentity } from './google-client';

/** Of `u`: its deletion was confirmed, or it matches the record a deleted account leaves. */
const DELETED_SQL = `(u.deletion_requested_at IS NOT NULL
  OR EXISTS (SELECT 1 FROM account_deletion d WHERE d.user_id = u.id))`;

/** Google said who it is, but this app can't go on. Shown to the user as `problem`. */
export class GoogleRefusal extends Error {
  constructor(readonly problem: GoogleProblem) {
    super(problem);
    this.name = 'GoogleRefusal';
  }
}

/**
 * Signing in with a Google account, and connecting one (ADR 0001, "Google sign-in" addendum).
 * Accounts are found by Google's id alone. One that has the same email is never signed in to or
 * connected on that ground: whoever opened it may not own the email, and the other way round.
 */
@Injectable()
export class GoogleAuthService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly sessions: SessionService,
    private readonly twoStep: TwoStepService,
    private readonly emails: NotificationEmailService,
  ) {}

  /** Signs in to the account connected to this Google account, or makes one. */
  async signIn(identity: GoogleIdentity, client: SignInClient): Promise<{ token: string }> {
    return this.db.transaction(async (transaction) => {
      let known = await this.accountOf(identity.subject, transaction);
      if (!known) {
        const created = await this.create(identity, transaction);
        // Null when something was in the way: another first visit at the same moment, perhaps.
        if (created) return this.openSession(created, client, transaction);
        known = await this.accountOf(identity.subject, transaction);
      }
      if (!known) throw new GoogleRefusal(await this.whyTaken(identity.email, transaction));
      if (known.deleted) throw new GoogleRefusal('deleted');
      // Google does not say whether it asked for a second step, so ours can't be left out.
      if (await this.twoStep.isOn(known.id, transaction)) throw new GoogleRefusal('two-step');
      if (!(await this.sessions.knowsDevice(known.id, client.deviceLabel, transaction))) {
        await this.emails.notify(known.id, 'new_sign_in', transaction, client.deviceLabel);
      }
      return this.openSession(known.id, client, transaction);
    });
  }

  /**
   * Connects a Google account to the signed-in user's, who gave their password before. The session
   * is checked again under the lock that `AuthService.resetPassword` takes first: one that is ended
   * while the browser was on its way back must not leave a way in behind.
   */
  async connect(
    { userId, sessionId }: ResolvedSession,
    { subject }: GoogleIdentity,
  ): Promise<void> {
    try {
      await this.db.transaction(async (transaction) => {
        const user = await User.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE });
        const live = await this.sessions.isLive(sessionId, transaction);
        if (!user || user.deletionRequestedAt || user.googleSubject || !live) {
          throw new GoogleRefusal('failed');
        }
        if (await this.twoStep.isOn(userId, transaction)) throw new GoogleRefusal('two-step');
        await user.update({ googleSubject: subject }, { transaction });
        await this.emails.notify(userId, 'google_connected', transaction);
      });
    } catch (error) {
      if (error instanceof UniqueConstraintError) throw new GoogleRefusal('taken');
      throw error;
    }
  }

  /** Also signs every other device out: one of them may have got in with that Google account. */
  async disconnect(userId: string, sessionId: string): Promise<void> {
    await this.db.transaction(async (transaction) => {
      await this.forget(userId, transaction);
      await this.sessions.revokeOthers(userId, sessionId, transaction);
    });
  }

  /** Takes the Google account off, if there is one, and tells the user. */
  async forget(userId: string, transaction: Transaction): Promise<void> {
    const [removed] = await User.update(
      { googleSubject: null },
      { where: { id: userId, googleSubject: { [Op.ne]: null } }, transaction },
    );
    if (removed > 0) await this.emails.notify(userId, 'google_disconnected', transaction);
  }

  private async accountOf(
    subject: string,
    transaction: Transaction,
  ): Promise<{ id: string; deleted: boolean } | undefined> {
    const [account] = await this.db.query<{ id: string; deleted: boolean }>(
      `SELECT u.id, ${DELETED_SQL} AS deleted FROM "user" u
        WHERE u.google_subject = $1 FOR KEY SHARE OF u`,
      { bind: [subject], type: QueryTypes.SELECT, transaction },
    );
    return account;
  }

  /** The new account's id, or null when the email or the Google account has one already. */
  private async create(
    { subject, email, emailVerified }: GoogleIdentity,
    transaction: Transaction,
  ): Promise<string | null> {
    if (!emailVerified) throw new GoogleRefusal('unverified');
    const [created] = await this.db.query<{ id: string }>(
      `INSERT INTO "user" (normalized_email, auth_subject, google_subject) VALUES ($1, $2, $3)
       ON CONFLICT DO NOTHING RETURNING id`,
      {
        // Google proved the email, which is what `auth_subject` records.
        bind: [email, `google:${subject}:${email}`, subject],
        type: QueryTypes.SELECT,
        transaction,
      },
    );
    return created?.id ?? null;
  }

  private async whyTaken(email: string, transaction: Transaction): Promise<GoogleProblem> {
    const [owner] = await this.db.query<{ deleted: boolean }>(
      `SELECT ${DELETED_SQL} AS deleted FROM "user" u WHERE u.normalized_email = $1`,
      { bind: [email], type: QueryTypes.SELECT, transaction },
    );
    return owner?.deleted ? 'deleted' : 'existing';
  }

  private async openSession(
    userId: string,
    client: SignInClient,
    transaction: Transaction,
  ): Promise<{ token: string }> {
    if (client.presentedToken) await this.sessions.revoke(client.presentedToken, transaction);
    return this.sessions.create(userId, transaction, new Date(), client.deviceLabel);
  }
}
