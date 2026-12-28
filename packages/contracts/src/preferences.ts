import { z } from 'zod';
import { expectedRevisionSchema } from './mutation';

/** How large Scripture is shown, smallest first. */
export const READING_SIZES = ['small', 'standard', 'large', 'extra_large'] as const;
export type ReadingSize = (typeof READING_SIZES)[number];

export const MAX_DISPLAY_NAME_LENGTH = 80;

/** Whether this runtime can show times in `timeZone` (an IANA name such as "Africa/Lagos"). */
export function isTimeZone(timeZone: string): boolean {
  // An offset such as "+01:00" is accepted by newer runtimes only, and has no daylight saving.
  if (!/^[A-Za-z]/.test(timeZone)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone });
    return true;
  } catch {
    return false;
  }
}

const choices = {
  /** Null or empty: none, and the email stands in for it. */
  displayName: z
    .string()
    .trim()
    .max(MAX_DISPLAY_NAME_LENGTH, {
      message: `Use a name of at most ${MAX_DISPLAY_NAME_LENGTH} characters`,
    })
    .regex(/^[^\p{Cc}]*$/u, { message: 'Use a name on one line' })
    .nullable(),
  /** Null: whatever time zone the browser is in. */
  timezone: z
    .string()
    .max(64)
    .refine(isTimeZone, { message: 'Choose a time zone from the list' })
    .nullable(),
  readingSize: z.enum(READING_SIZES),
  /** The translation the reader opens with. Null: the first one available. */
  defaultEditionId: z.uuid().nullable(),
  /** Email me when someone signs in on a new device. */
  signInEmails: z.boolean(),
  /** Email me once a week while I work on no study. */
  reminderEmails: z.boolean(),
};

/** `GET /me/preferences`, and what a `PUT` answers with. */
export const preferencesResponseSchema = z.object({
  displayName: z.string().nullable(),
  timezone: z.string().nullable(),
  readingSize: z.enum(READING_SIZES),
  defaultEditionId: z.uuid().nullable(),
  signInEmails: z.boolean(),
  reminderEmails: z.boolean(),
  /** False while the app has no email service: neither choice does anything then. */
  emailsAvailable: z.boolean(),
  revision: z.number().int().positive(),
});
export type PreferencesResponse = z.infer<typeof preferencesResponseSchema>;

/** `PUT /me/preferences`: all of them, as the user left them. */
export const updatePreferencesRequestSchema = z.strictObject({
  expectedRevision: expectedRevisionSchema,
  ...choices,
});
export type UpdatePreferencesRequest = z.infer<typeof updatePreferencesRequestSchema>;
