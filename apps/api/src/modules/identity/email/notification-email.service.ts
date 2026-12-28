import { Inject, Injectable } from '@nestjs/common';
import { QueryTypes, type Transaction } from 'sequelize';
import { DATABASE } from '../../../database/database.module';
import type { Database } from '../../../database/database';
import type { NotificationEmailKind } from '../../../database/models/notification-email.model';
import { EMAIL_SENDER, type EmailSender } from './email-sender';

/** A reminder goes out at most this often. */
export const REMINDER_INTERVAL_DAYS = 7;

/**
 * Queues emails (`notification_email`); `NotificationEmailDispatcher` sends them. Nothing is queued
 * while no email service is set up, nor to an address nobody proved is theirs: signing up does not
 * ask, so a mistyped one belongs to a stranger.
 */
@Injectable()
export class NotificationEmailService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(EMAIL_SENDER) private readonly sender: EmailSender | null,
  ) {}

  /** Whether there is an email service, so whether choosing emails means anything. */
  get available(): boolean {
    return this.sender !== null;
  }

  /**
   * Tells the account's owner about a change, in that change's transaction. It goes to the address
   * the account has at that moment, so an email change queues it first.
   */
  async notify(
    userId: string,
    kind: Exclude<NotificationEmailKind, 'study_reminder'>,
    transaction: Transaction,
    deviceLabel: string | null = null,
  ): Promise<void> {
    if (!this.available) return;
    await this.db.query(
      `INSERT INTO notification_email (user_id, kind, recipient, device_label)
       SELECT id, $2, normalized_email, $3 FROM "user"
        WHERE id = $1 AND auth_subject IS NOT NULL AND ($2 <> 'new_sign_in' OR sign_in_emails)`,
      { bind: [userId, kind, deviceLabel], transaction },
    );
  }

  /** The users who asked for reminders and have had none for a week. */
  async remindable(): Promise<string[]> {
    if (!this.available) return [];
    const users = await this.db.query<{ id: string }>(
      `SELECT id FROM "user" WHERE ${REMINDABLE_SQL} ORDER BY id`,
      { type: QueryTypes.SELECT },
    );
    return users.map((user) => user.id);
  }

  /** Queues a reminder for each of them that is still `remindable`. Returns how many. */
  async remind(userIds: readonly string[]): Promise<number> {
    if (!this.available || userIds.length === 0) return 0;
    const queued = await this.db.query(
      `WITH due AS (
         UPDATE "user" SET last_reminder_at = now()
          WHERE id = ANY($1::uuid[]) AND ${REMINDABLE_SQL}
          RETURNING id, normalized_email
       )
       INSERT INTO notification_email (user_id, kind, recipient)
       SELECT id, 'study_reminder', normalized_email FROM due
       RETURNING id`,
      { bind: [userIds], type: QueryTypes.SELECT },
    );
    return queued.length;
  }
}

const REMINDABLE_SQL = `reminder_emails AND auth_subject IS NOT NULL
  AND deletion_requested_at IS NULL
  AND (last_reminder_at IS NULL
       OR last_reminder_at <= now() - interval '${REMINDER_INTERVAL_DAYS} days')`;
