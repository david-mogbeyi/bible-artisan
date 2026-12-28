import { Inject, Injectable } from '@nestjs/common';
import { QueryTypes } from 'sequelize';
import { DATABASE } from '../../../database/database.module';
import type { Database } from '../../../database/database';
import {
  NotificationEmailService,
  REMINDER_INTERVAL_DAYS,
} from '../../identity/email/notification-email.service';

export const REMINDER_CHECK_INTERVAL_MS = 60 * 60 * 1000;
/** After this long without any work, the reminders stop on their own. */
const REMIND_FOR_DAYS = 35;

/**
 * Weekly reminders for users who asked for them and have an active study, but have not worked on
 * any for a week. Runs in the worker.
 */
@Injectable()
export class StudyReminderService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly emails: NotificationEmailService,
  ) {}

  /** Queues the reminders that are due. Returns how many. */
  async remind(): Promise<number> {
    const candidates = await this.emails.remindable();
    if (candidates.length === 0) return 0;
    const idle = await this.db.query<{ ownerId: string }>(
      `SELECT owner_id AS "ownerId" FROM study
        WHERE owner_id = ANY($1::uuid[]) AND lifecycle = 'active'
        GROUP BY owner_id
       HAVING max(last_activity_at) <= now() - interval '${REMINDER_INTERVAL_DAYS} days'
          AND max(last_activity_at) > now() - interval '${REMIND_FOR_DAYS} days'`,
      { bind: [candidates], type: QueryTypes.SELECT },
    );
    return this.emails.remind(idle.map((study) => study.ownerId));
  }
}
