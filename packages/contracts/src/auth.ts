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

/** Signing in only asks that something was typed: the length rule is for choosing a password. */
export const passwordSignInRequestSchema = z.object({
  email: emailSchema,
  password: z
    .string()
    .min(1, { message: 'Enter your password' })
    .max(PASSWORD_MAX_LENGTH, {
      message: `Use a password of at most ${PASSWORD_MAX_LENGTH} characters`,
    }),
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

export const otpVerifyRequestSchema = z.object({
  challengeId: z.uuid(),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, { message: 'Enter the 6-digit code' }),
});

export type OtpVerifyRequest = z.infer<typeof otpVerifyRequestSchema>;

/** A new password, chosen with a code emailed by `POST /auth/otp/start`. */
export const passwordResetRequestSchema = otpVerifyRequestSchema.extend({
  password: newPasswordSchema,
});

export type PasswordResetRequest = z.infer<typeof passwordResetRequestSchema>;

export const meResponseSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  displayName: z.string().nullable(),
  timezone: z.string(),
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
} as const;
