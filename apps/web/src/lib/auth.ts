import {
  meResponseSchema,
  otpStartResponseSchema,
  type MeResponse,
  type OtpStartResponse,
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

/** Emails a code, to choose a new password or to confirm deleting the account. */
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
