import { Module } from '@nestjs/common';
import { ENV } from '../../../config/config.module';
import type { Env } from '../../../config/env';
import { EMAIL_SENDER, type EmailSender } from './email-sender';
import { NotificationEmailDispatcher } from './notification-email.dispatcher';
import { NotificationEmailService } from './notification-email.service';
import { ResendEmailSender } from './resend-email.sender';

/** Emails about the account. Its own module because the worker sends what the API queues. */
@Module({
  providers: [
    NotificationEmailService,
    NotificationEmailDispatcher,
    {
      provide: EMAIL_SENDER,
      inject: [ENV],
      useFactory: (env: Env): EmailSender | null => {
        if (env.EMAIL_PROVIDER === 'disabled') return null;
        // env validation guarantees both for `resend`.
        if (!env.RESEND_API_KEY || !env.EMAIL_FROM) throw new Error('Resend is not configured');
        return new ResendEmailSender({
          apiKey: env.RESEND_API_KEY,
          from: env.EMAIL_FROM,
          replyTo: env.SUPPORT_EMAIL,
        });
      },
    },
  ],
  exports: [NotificationEmailService, NotificationEmailDispatcher],
})
export class NotificationEmailModule {}
