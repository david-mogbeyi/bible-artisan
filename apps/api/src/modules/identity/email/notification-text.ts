import type { NotificationEmailKind } from '../../../database/models/notification-email.model';

export interface NotificationContext {
  deviceLabel: string | null;
  /** The web app's origin. */
  webUrl: string;
  supportEmail: string | undefined;
}

/**
 * What each email says. Never a study's title or any of its content: email is not private
 * (NFR-PRIV-001).
 */
export function notificationText(
  kind: NotificationEmailKind,
  { deviceLabel, webUrl, supportEmail }: NotificationContext,
): { subject: string; text: string } {
  const help = supportEmail ? ` If you can't, write to ${supportEmail}.` : '';
  switch (kind) {
    case 'email_changed':
      return {
        subject: 'Your Bible Artisan email was changed',
        text: paragraphs(
          'Your Bible Artisan account now uses a different email address. You can no longer sign in with this one.',
          "If you changed it, there's nothing to do.",
          supportEmail
            ? `If you didn't, someone else may be in your account. Write to ${supportEmail}.`
            : "If you didn't, someone else may be in your account.",
        ),
      };
    case 'password_changed':
      return {
        subject: 'Your Bible Artisan password was changed',
        text: paragraphs(
          'A new password was set for your Bible Artisan account, and your other devices were signed out.',
          "If that was you, there's nothing to do.",
          `If it wasn't, choose a new password now with "Forgot password?" at ${webUrl}/sign-in.${help}`,
        ),
      };
    case 'new_sign_in':
      return {
        subject: 'New sign-in to Bible Artisan',
        text: paragraphs(
          `Your Bible Artisan account was signed in to on ${deviceLabel ?? 'a new device'}.`,
          "If that was you, there's nothing to do.",
          `If it wasn't, change your password at ${webUrl}/settings. That signs out every other device.`,
          'You can turn these emails off in Settings.',
        ),
      };
    case 'study_reminder':
      return {
        subject: 'Pick up your Bible study',
        text: paragraphs(
          "It's been a week since you last worked on a study. It's as you left it.",
          `Continue: ${webUrl}`,
          `You asked for these reminders. You can turn them off at ${webUrl}/settings.`,
        ),
      };
  }
}

const paragraphs = (...lines: string[]): string => `${lines.join('\n\n')}\n`;
