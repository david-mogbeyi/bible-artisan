import {
  type AccountSecurityResponse,
  accountSecurityResponseSchema,
  type ChangeEmailRequest,
  type ChangePasswordRequest,
  type ConfirmEmailRequest,
  type ConnectGoogleRequest,
  type DisconnectGoogleRequest,
  type EnableTwoStepRequest,
  meResponseSchema,
  otpStartResponseSchema,
  type MeResponse,
  type OtpStartResponse,
  type RecoveryCodesResponse,
  recoveryCodesResponseSchema,
  type SignInOptionsResponse,
  signInOptionsResponseSchema,
  type StartEmailChangeRequest,
  type StartGoogleResponse,
  startGoogleResponseSchema,
  type StartTwoStepRequest,
  type StartTwoStepResponse,
  startTwoStepResponseSchema,
  type TwoStepProofRequest,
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

/** `code` is for an account with two-step sign-in, which refuses the first try without one. */
export function signIn(email: string, password: string, code?: string): Promise<MeResponse> {
  return apiFetch('/auth/password/sign-in', meResponseSchema, {
    method: 'POST',
    body: JSON.stringify({ email, password, code }),
  });
}

/**
 * Sets a new password with the code `startOtp` emailed, and signs in. Undefined when the password
 * is saved but two-step sign-in wants a code first: sign in with the new password then.
 */
export function resetPassword(
  challengeId: string,
  code: string,
  password: string,
): Promise<MeResponse | undefined> {
  return apiFetch('/auth/password/reset', meResponseSchema.optional(), {
    method: 'POST',
    body: JSON.stringify({ challengeId, code, password }),
  });
}

/** TanStack Query key for the ways to sign in besides a password (`GET /v1/auth/options`). */
export const SIGN_IN_OPTIONS_QUERY_KEY = ['sign-in-options'] as const;

export function fetchSignInOptions(): Promise<SignInOptionsResponse> {
  return apiFetch('/auth/options', signInOptionsResponseSchema);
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

/** A new secret for an authenticator app. Nothing changes until `enableTwoStep` gets its code. */
export function startTwoStep(body: StartTwoStepRequest): Promise<StartTwoStepResponse> {
  return apiFetch('/me/two-step/start', startTwoStepResponseSchema, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

/** Answers with the recovery codes, which can't be read again. */
export function enableTwoStep(body: EnableTwoStepRequest): Promise<RecoveryCodesResponse> {
  return apiFetch('/me/two-step', recoveryCodesResponseSchema, {
    method: 'PUT',
    body: JSON.stringify(body),
  });
}

export function renewRecoveryCodes(body: TwoStepProofRequest): Promise<RecoveryCodesResponse> {
  return apiFetch('/me/two-step/recovery-codes', recoveryCodesResponseSchema, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function disableTwoStep(body: TwoStepProofRequest): Promise<undefined> {
  return apiFetch('/me/two-step', z.undefined(), {
    method: 'DELETE',
    body: JSON.stringify(body),
  });
}

/** Answers with the page of Google's to open. Google sends the browser back to Settings. */
export function startGoogle(body: ConnectGoogleRequest): Promise<StartGoogleResponse> {
  return apiFetch('/me/google/start', startGoogleResponseSchema, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function disconnectGoogle(body: DisconnectGoogleRequest): Promise<undefined> {
  return apiFetch('/me/google', z.undefined(), { method: 'DELETE', body: JSON.stringify(body) });
}

/** Signs out one device, or every device but this one. */
export function signOutDevices(deviceId?: string): Promise<undefined> {
  return apiFetch(`/me/devices${deviceId ? `/${deviceId}` : ''}`, z.undefined(), {
    method: 'DELETE',
  });
}
