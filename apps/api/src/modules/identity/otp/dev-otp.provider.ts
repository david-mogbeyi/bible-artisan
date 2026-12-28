import { createHash } from 'node:crypto';
import { OTP_TTL_MINUTES, type OtpProvider, type OtpVerifyResult } from './otp-provider';

/** The code every email gets outside production, so nothing has to be looked up. */
export const DEV_OTP_CODE = '0000';

interface ActiveCode {
  email: string;
  expiresAt: number;
  used: boolean;
}

/**
 * Stand-in for the managed provider outside production (selected by `OTP_PROVIDER=dev`, refused in
 * production by env validation and again here). Sends no email: the code is always DEV_OTP_CODE.
 * Otherwise it mirrors the provider semantics the app relies on: one active code per email,
 * ten-minute expiry, single use. Which codes are active lives in memory only.
 */
export class DevOtpProvider implements OtpProvider {
  private readonly active = new Map<string, ActiveCode>();

  constructor(nodeEnv: string) {
    if (nodeEnv === 'production') {
      throw new Error('DevOtpProvider cannot run in production');
    }
  }

  send(email: string): Promise<{ providerRef: string }> {
    const providerRef = `dev-email-${digest(email)}`;
    const expiresAt = Date.now() + OTP_TTL_MINUTES * 60_000;
    this.active.set(providerRef, { email, expiresAt, used: false });
    return Promise.resolve({ providerRef });
  }

  verify(providerRef: string, code: string): Promise<OtpVerifyResult> {
    const entry = this.active.get(providerRef);
    if (!entry || entry.used || entry.expiresAt <= Date.now()) {
      return Promise.resolve({ status: 'expired' });
    }
    if (code !== DEV_OTP_CODE) return Promise.resolve({ status: 'invalid' });
    entry.used = true;
    return Promise.resolve({ status: 'ok', subject: `dev|${digest(entry.email)}` });
  }

  /** Test helper: the code sent to `email`, if one was. */
  latestCodeFor(email: string): string | undefined {
    return this.active.has(`dev-email-${digest(email)}`) ? DEV_OTP_CODE : undefined;
  }
}

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 32);
}
