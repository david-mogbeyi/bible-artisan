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
  const takenOver = `If you didn't, someone else may be in your account.${supportEmail ? ` Write to ${supportEmail}.` : ''}`;
  switch (kind) {
    case 'email_changed':
      return {
        subject: 'Your Bible Artisan email was changed',
        text: paragraphs(
          'Your Bible Artisan account now uses a different email address. You can no longer sign in with this one.',
          "If you changed it, there's nothing to do.",
          takenOver,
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
    case 'two_step_on':
      return {
        subject: 'Two-step sign-in is on',
        text: paragraphs(
          'Signing in to your Bible Artisan account now also takes a code from an authenticator app. Your other devices were signed out.',
          "If you turned it on, there's nothing to do. Keep your recovery codes somewhere safe.",
          takenOver,
        ),
      };
    case 'two_step_off':
      return {
        subject: 'Two-step sign-in is off',
        text: paragraphs(
          'Signing in to your Bible Artisan account no longer takes a code from an authenticator app.',
          "If you turned it off, there's nothing to do.",
          `If you didn't, change your password now at ${webUrl}/settings.${help}`,
        ),
      };
    case 'google_connected':
      return {
        subject: 'Google sign-in was connected',
        text: paragraphs(
          'A Google account can now sign in to your Bible Artisan account.',
          "If you connected it, there's nothing to do.",
          `If you didn't, choose a new password now with "Forgot password?" at ${webUrl}/sign-in. That disconnects it too.${help}`,
        ),
      };
    case 'google_disconnected':
      return {
        subject: 'Google sign-in was disconnected',
        text: paragraphs(
          'Your Google account can no longer sign in to your Bible Artisan account. Choosing a new password with an emailed code does this too.',
          `Sign in with your email and password. To use Google again, connect it at ${webUrl}/settings first.`,
          `If this wasn't you, choose a new password now with "Forgot password?" at ${webUrl}/sign-in.${help}`,
        ),
      };
    case 'new_sign_in':
      return {
        subject: 'New sign-in to Bible Artisan',
        text: paragraphs(
          `Your Bible Artisan account was signed in to on ${deviceLabel ?? 'a new device'}.`,
          "If that was you, there's nothing to do.",
          `If it wasn't, choose a new password with "Forgot password?" at ${webUrl}/sign-in. That signs out every other device and disconnects Google.`,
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
