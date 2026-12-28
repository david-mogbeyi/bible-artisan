import { z } from 'zod';

/**
 * Sign-in and current-user DTOs (PRD sections 24, 29; FR-AUTH-001/002; ADR 0001's "email and
 * password sign-in" addendum). Emails are trimmed and lower-cased here so the API and web agree on
 * the normalized form.
 */
const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email({ message: 'Enter a valid email address' }).max(254));

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

/** A password being chosen. Never trimmed: spaces are part of it. No rules beyond its length. */
export const newPasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, {
    message: `Use a password of at least ${PASSWORD_MIN_LENGTH} characters`,
  })
  .max(PASSWORD_MAX_LENGTH, {
    message: `Use a password of at most ${PASSWORD_MAX_LENGTH} characters`,
  });

export const passwordSignUpRequestSchema = z.object({
  email: emailSchema,
  password: newPasswordSchema,
});

export type PasswordSignUpRequest = z.infer<typeof passwordSignUpRequestSchema>;

/**
 * A code for two-step sign-in: six digits from an authenticator app, or a recovery code. Spaces,
 * hyphens and case don't matter.
 */
export const twoStepCodeSchema = z
  .string()
  .trim()
  .min(1, { message: 'Enter a code' })
  .max(40, { message: "That's too long for a code" });

/** Signing in only asks that something was typed: the length rule is for choosing a password. */
export const passwordSignInRequestSchema = z.object({
  email: emailSchema,
  password: z
    .string()
    .min(1, { message: 'Enter your password' })
    .max(PASSWORD_MAX_LENGTH, {
      message: `Use a password of at most ${PASSWORD_MAX_LENGTH} characters`,
    }),
  /** Needed once two-step sign-in is on: without it the right password is 422 TWO_STEP_REQUIRED. */
  code: twoStepCodeSchema.optional(),
});

export type PasswordSignInRequest = z.infer<typeof passwordSignInRequestSchema>;

export const otpStartRequestSchema = z.object({ email: emailSchema });

export type OtpStartRequest = z.infer<typeof otpStartRequestSchema>;

export const otpStartResponseSchema = z.object({
  challengeId: z.uuid(),
  expiresAt: z.iso.datetime(),
  resendAvailableAt: z.iso.datetime(),
});

export type OtpStartResponse = z.infer<typeof otpStartResponseSchema>;

/**
 * An emailed code: 4 digits, or the 6 that Stytch always sends (its API has no length setting; ADR
 * 0001). Which one is up to the provider, so nothing says a number of digits to the user.
 */
export const otpCodeSchema = z
  .string()
  .trim()
  .regex(/^(?:\d{4}|\d{6})$/, { message: 'Enter the code from the email' });

/** A new password, chosen with a code emailed by `POST /auth/otp/start`. */
export const passwordResetRequestSchema = z.object({
  challengeId: z.uuid(),
  code: otpCodeSchema,
  password: newPasswordSchema,
});

export type PasswordResetRequest = z.infer<typeof passwordResetRequestSchema>;

/** A password being checked, not chosen: only that something was typed. */
const typedPasswordSchema = passwordSignInRequestSchema.shape.password;

/** `PUT /me/password`. */
export const changePasswordRequestSchema = z.object({
  currentPassword: typedPasswordSchema,
  newPassword: newPasswordSchema,
});

export type ChangePasswordRequest = z.infer<typeof changePasswordRequestSchema>;

/** `POST /me/email/start`: a code for the new address. */
export const startEmailChangeRequestSchema = z.object({
  email: emailSchema,
  password: typedPasswordSchema,
});

export type StartEmailChangeRequest = z.infer<typeof startEmailChangeRequestSchema>;

/** `PUT /me/email`: the new address is the one the code was sent to. */
export const changeEmailRequestSchema = z.object({
  challengeId: z.uuid(),
  code: otpCodeSchema,
  password: typedPasswordSchema,
});

export type ChangeEmailRequest = z.infer<typeof changeEmailRequestSchema>;

/** `POST /me/email/confirm`: a code sent to the account's own email. */
export const confirmEmailRequestSchema = z.object({ challengeId: z.uuid(), code: otpCodeSchema });

export type ConfirmEmailRequest = z.infer<typeof confirmEmailRequestSchema>;

/** `POST /me/two-step/start`. */
export const startTwoStepRequestSchema = z.object({ password: typedPasswordSchema });

export type StartTwoStepRequest = z.infer<typeof startTwoStepRequestSchema>;

/** What to give an authenticator app: `uri` as a QR code, or `secret` (base32) typed by hand. */
export const startTwoStepResponseSchema = z.object({ secret: z.string(), uri: z.string() });

export type StartTwoStepResponse = z.infer<typeof startTwoStepResponseSchema>;

/** `PUT /me/two-step`: the first code from the app. */
export const enableTwoStepRequestSchema = z.object({ code: twoStepCodeSchema });

export type EnableTwoStepRequest = z.infer<typeof enableTwoStepRequestSchema>;

/** `DELETE /me/two-step` and `POST /me/two-step/recovery-codes`. */
export const twoStepProofRequestSchema = z.object({
  password: typedPasswordSchema,
  code: twoStepCodeSchema,
});

export type TwoStepProofRequest = z.infer<typeof twoStepProofRequestSchema>;

export const RECOVERY_CODE_COUNT = 10;

/** Single-use codes for signing in without the app. Only this answer ever holds them. */
export const recoveryCodesResponseSchema = z.object({
  recoveryCodes: z.array(z.string()).length(RECOVERY_CODE_COUNT),
});

export type RecoveryCodesResponse = z.infer<typeof recoveryCodesResponseSchema>;

export const twoStepStatusSchema = z.object({
  /** False where the server has no key to keep secrets with: it can't be turned on. */
  available: z.boolean(),
  enabled: z.boolean(),
  recoveryCodesLeft: z.number().int().nonnegative(),
});

export type TwoStepStatus = z.infer<typeof twoStepStatusSchema>;

/** `GET /auth/options`: ways to sign in besides an email and password. */
export const signInOptionsResponseSchema = z.object({ google: z.boolean() });

export type SignInOptionsResponse = z.infer<typeof signInOptionsResponseSchema>;

/**
 * Why Google sign-in ended without signing in or connecting. The API sends the browser back to
 * `/sign-in?problem=` or `/settings?google=` with one of these.
 */
export const GOOGLE_PROBLEMS = [
  /** The user went back. */
  'cancelled',
  /** Google, or the way back from it, did not work. */
  'failed',
  /** An account with that email exists, and this Google account is not connected to it. */
  'existing',
  /** Google has not verified the email. */
  'unverified',
  /** The account also needs a two-step code, which only the password form takes. */
  'two-step',
  'deleted',
  /** The Google account is connected to another account. */
  'taken',
] as const;

export type GoogleProblem = (typeof GOOGLE_PROBLEMS)[number];

/** `POST /me/google/start`. */
export const connectGoogleRequestSchema = z.object({ password: typedPasswordSchema });

export type ConnectGoogleRequest = z.infer<typeof connectGoogleRequestSchema>;

/** Where to send the browser. */
export const startGoogleResponseSchema = z.object({ url: z.url() });

export type StartGoogleResponse = z.infer<typeof startGoogleResponseSchema>;

/** `DELETE /me/google`. */
export const disconnectGoogleRequestSchema = z.object({ password: typedPasswordSchema });

export type DisconnectGoogleRequest = z.infer<typeof disconnectGoogleRequestSchema>;

/** One place the account is signed in. `label` is e.g. "Chrome on Mac"; null when unknown. */
export const signedInDeviceSchema = z.object({
  id: z.uuid(),
  label: z.string().nullable(),
  signedInAt: z.iso.datetime(),
  lastSeenAt: z.iso.datetime(),
  current: z.boolean(),
});

export type SignedInDevice = z.infer<typeof signedInDeviceSchema>;

/** `GET /me/security`. */
export const accountSecurityResponseSchema = z.object({
  /** A code sent to the account's email has been entered at least once. Signing up does not ask. */
  emailConfirmed: z.boolean(),
  /** False for an account that signed in with emailed codes and never chose a password. */
  hasPassword: z.boolean(),
  twoStep: twoStepStatusSchema,
  google: z.object({ available: z.boolean(), connected: z.boolean() }),
  devices: z.array(signedInDeviceSchema),
});

export type AccountSecurityResponse = z.infer<typeof accountSecurityResponseSchema>;

export const meResponseSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  displayName: z.string().nullable(),
  /** Null: the user chose none, and the browser's is used. */
  timezone: z.string().nullable(),
});

export type MeResponse = z.infer<typeof meResponseSchema>;

/** Error codes the sign-in flow distinguishes in the shared error envelope. */
export const AUTH_ERROR_CODES = {
  unauthenticated: 'UNAUTHENTICATED',
  invalidCredentials: 'INVALID_CREDENTIALS',
  emailTaken: 'EMAIL_TAKEN',
  otpInvalid: 'OTP_INVALID',
  otpExpired: 'OTP_EXPIRED',
  otpAttemptsExhausted: 'OTP_ATTEMPTS_EXHAUSTED',
  rateLimited: 'RATE_LIMITED',
  twoStepRequired: 'TWO_STEP_REQUIRED',
  twoStepInvalid: 'TWO_STEP_INVALID',
} as const;
