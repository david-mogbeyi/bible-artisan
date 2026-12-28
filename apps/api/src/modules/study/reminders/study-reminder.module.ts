import { Module } from '@nestjs/common';
import { NotificationEmailModule } from '../../identity/email/notification-email.module';
import { StudyReminderService } from './study-reminder.service';

/** Study reminders, for the worker. */
@Module({
  imports: [NotificationEmailModule],
  providers: [StudyReminderService],
  exports: [StudyReminderService],
})
export class StudyReminderModule {}
