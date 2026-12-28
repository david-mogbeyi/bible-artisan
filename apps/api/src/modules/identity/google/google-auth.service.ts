import { Inject, Injectable } from '@nestjs/common';
import { QueryTypes, UniqueConstraintError } from 'sequelize';
import type { GoogleProblem } from '@bible-artisan/contracts';
import { DATABASE } from '../../../database/database.module';
import type { Database } from '../../../database/database';
import { User } from '../../../database/models/user.model';
import { NotificationEmailService } from '../email/notification-email.service';
import type { SignInClient } from '../password-auth.service';
import { SessionService } from '../session.service';
import { TwoStepService } from '../two-step/two-step.service';
import type { GoogleIdentity } from './google-client';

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
      const [known] = await this.db.query<{ id: string; deleted: boolean }>(
        `SELECT u.id, u.deletion_requested_at IS NOT NULL
                  OR EXISTS (SELECT 1 FROM account_deletion d WHERE d.user_id = u.id) AS deleted
           FROM "user" u WHERE u.google_subject = $1
            FOR KEY SHARE OF u`,
        { bind: [identity.subject], type: QueryTypes.SELECT, transaction },
      );
      if (known?.deleted) throw new GoogleRefusal('deleted');
      // Google does not say whether it asked for a second step, so ours can't be left out.
      if (known && (await this.twoStep.isOn(known.id, transaction))) {
        throw new GoogleRefusal('two-step');
      }
      let userId = known?.id;
      if (!userId) {
        if (!identity.emailVerified) throw new GoogleRefusal('unverified');
        const [created] = await this.db.query<{ id: string }>(
          `INSERT INTO "user" (normalized_email, auth_subject, google_subject) VALUES ($1, $2, $3)
           ON CONFLICT DO NOTHING RETURNING id`,
          {
            // Google proved the email, which is what `auth_subject` records.
            bind: [
              identity.email,
              `google:${identity.subject}:${identity.email}`,
              identity.subject,
            ],
            type: QueryTypes.SELECT,
            transaction,
          },
        );
        if (!created) throw new GoogleRefusal('existing');
        userId = created.id;
      } else if (!(await this.sessions.knowsDevice(userId, client.deviceLabel, transaction))) {
        await this.emails.notify(userId, 'new_sign_in', transaction, client.deviceLabel);
      }
      if (client.presentedToken) await this.sessions.revoke(client.presentedToken, transaction);
      return this.sessions.create(userId, transaction, new Date(), client.deviceLabel);
    });
  }

  /** Connects a Google account to the signed-in user's, who gave their password before. */
  async connect(userId: string, { subject }: GoogleIdentity): Promise<void> {
    try {
      await this.db.transaction(async (transaction) => {
        const [connected] = await User.update(
          { googleSubject: subject },
          { where: { id: userId, googleSubject: null, deletionRequestedAt: null }, transaction },
        );
        if (connected === 0) throw new GoogleRefusal('failed');
        await this.emails.notify(userId, 'google_connected', transaction);
      });
    } catch (error) {
      if (error instanceof UniqueConstraintError) throw new GoogleRefusal('taken');
      throw error;
    }
  }

  async disconnect(userId: string): Promise<void> {
    await User.update({ googleSubject: null }, { where: { id: userId } });
  }
}
