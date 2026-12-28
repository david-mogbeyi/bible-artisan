import { Inject, Injectable, Logger } from '@nestjs/common';
import { QueryTypes } from 'sequelize';
import { ENV } from '../../../config/config.module';
import type { Env } from '../../../config/env';
import { DATABASE } from '../../../database/database.module';
import type { Database } from '../../../database/database';
import {
  NotificationEmail,
  type NotificationEmailKind,
} from '../../../database/models/notification-email.model';
import { EMAIL_SENDER, EmailNotSentError, type EmailSender } from './email-sender';
import { notificationText } from './notification-text';

export const EMAIL_DISPATCH_INTERVAL_MS = 15_000;
const BATCH_SIZE = 20;
/** An email that could not be sent for this long is dropped: late, it would only confuse. */
const KEEP_TRYING = "interval '23 hours'";

/**
 * Takes the emails that are due and puts each off, one minute doubling to about an hour, before it
 * is sent. So a crash or a refusal leaves it for a later try, and two workers never take the same.
 */
const CLAIM_SQL = `UPDATE notification_email
    SET attempt_count = attempt_count + 1,
        next_attempt_at = now() + interval '1 minute' * power(2, least(attempt_count, 6))
  WHERE id IN (SELECT id FROM notification_email
                WHERE next_attempt_at <= now()
                ORDER BY next_attempt_at
                LIMIT ${BATCH_SIZE}
                  FOR UPDATE SKIP LOCKED)
  RETURNING id, kind, recipient, device_label AS "deviceLabel"`;

interface ClaimedEmail {
  id: string;
  kind: NotificationEmailKind;
  recipient: string;
  deviceLabel: string | null;
}

/** Sends the queued emails, in the worker. Logs counts and statuses only (NFR-PRIV-001). */
@Injectable()
export class NotificationEmailDispatcher {
  private readonly logger = new Logger('NotificationEmail');

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(EMAIL_SENDER) private readonly sender: EmailSender | null,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** One pass. Returns how many were sent. */
  async dispatch(): Promise<number> {
    const expired = await this.db.query(
      `DELETE FROM notification_email WHERE created_at <= now() - ${KEEP_TRYING} RETURNING id`,
      { type: QueryTypes.SELECT },
    );
    if (expired.length > 0) this.logger.error('emails_given_up', { emails: expired.length });
    if (!this.sender) return 0;

    const claimed = await this.db.query<ClaimedEmail>(CLAIM_SQL, { type: QueryTypes.SELECT });
    let sent = 0;
    for (const { id, kind, recipient, deviceLabel } of claimed) {
      const content = notificationText(kind, {
        deviceLabel,
        webUrl: this.env.WEB_APP_URL,
        supportEmail: this.env.SUPPORT_EMAIL,
      });
      try {
        await this.sender.send({ to: recipient, ...content }, id);
      } catch (error) {
        this.logger.warn('email_not_sent', {
          emailId: id,
          kind,
          status: error instanceof EmailNotSentError ? error.status : null,
        });
        continue;
      }
      await NotificationEmail.destroy({ where: { id } });
      sent += 1;
    }
    if (sent > 0) this.logger.log('emails_sent', { emails: sent });
    return sent;
  }
}
