import {
  type AccountSecurityResponse,
  accountSecurityResponseSchema,
  type ChangeEmailRequest,
  type ChangePasswordRequest,
  type ConfirmEmailRequest,
  meResponseSchema,
  otpStartResponseSchema,
  type MeResponse,
  type OtpStartResponse,
  type StartEmailChangeRequest,
} from '@bible-artisan/contracts';
import { z } from 'zod';
import { apiFetch } from './api-client';

/** TanStack Query key for the signed-in user (`GET /v1/me`). */
export const ME_QUERY_KEY = ['me'] as const;

export function fetchMe(): Promise<MeResponse> {
  return apiFetch('/me', meResponseSchema);
}

export function createAccount(email: string, password: string): Promise<MeResponse> {
  return apiFetch('/auth/password/sign-up', meResponseSchema, {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
}

export function signIn(email: string, password: string): Promise<MeResponse> {
  return apiFetch('/auth/password/sign-in', meResponseSchema, {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
}

/** Sets a new password with the code `startOtp` emailed, and signs in. */
export function resetPassword(
  challengeId: string,
  code: string,
  password: string,
): Promise<MeResponse> {
  return apiFetch('/auth/password/reset', meResponseSchema, {
    method: 'POST',
    body: JSON.stringify({ challengeId, code, password }),
  });
}

/** Emails a code: to choose a new password, confirm the email or confirm deleting the account. */
export function startOtp(email: string): Promise<OtpStartResponse> {
  return apiFetch('/auth/otp/start', otpStartResponseSchema, {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
}

/** The page waits for the answer, so a server that never gives one counts as a failure. */
const SIGN_OUT_TIMEOUT_MS = 15_000;

export function signOut(): Promise<undefined> {
  return apiFetch('/auth/logout', z.undefined(), {
    method: 'POST',
    signal: AbortSignal.timeout(SIGN_OUT_TIMEOUT_MS),
  });
}

/** TanStack Query key for how the account signs in, and where (`GET /v1/me/security`). */
export const SECURITY_QUERY_KEY = ['me', 'security'] as const;

export function fetchSecurity(): Promise<AccountSecurityResponse> {
  return apiFetch('/me/security', accountSecurityResponseSchema);
}

/** Also signs out every other device. */
export function changePassword(body: ChangePasswordRequest): Promise<undefined> {
  return apiFetch('/me/password', z.undefined(), { method: 'PUT', body: JSON.stringify(body) });
}

/** Emails a code to the address to change to. */
export function startEmailChange(body: StartEmailChangeRequest): Promise<OtpStartResponse> {
  return apiFetch('/me/email/start', otpStartResponseSchema, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function changeEmail(body: ChangeEmailRequest): Promise<MeResponse> {
  return apiFetch('/me/email', meResponseSchema, { method: 'PUT', body: JSON.stringify(body) });
}

/** Confirms the account's own email with the code `startOtp` sent there. */
export function confirmEmail(body: ConfirmEmailRequest): Promise<undefined> {
  return apiFetch('/me/email/confirm', z.undefined(), {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

/** Signs out one device, or every device but this one. */
export function signOutDevices(deviceId?: string): Promise<undefined> {
  return apiFetch(`/me/devices${deviceId ? `/${deviceId}` : ''}`, z.undefined(), {
    method: 'DELETE',
  });
}
