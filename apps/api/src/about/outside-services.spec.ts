import { describe, expect, it } from 'vitest';
import { outsideServices } from './outside-services';

const NONE = {
  OTP_PROVIDER: 'dev',
  EMAIL_PROVIDER: 'disabled',
  GOOGLE_CLIENT_ID: undefined,
  AI_PROVIDER: 'disabled',
  AI_PROVIDER_TERMS_APPROVED: false,
} as const;

describe('outsideServices', () => {
  it('names only what is set up, and AI only once its terms are approved', () => {
    expect(outsideServices(NONE)).toStrictEqual([]);
    expect(outsideServices({ ...NONE, AI_PROVIDER: 'anthropic' })).toStrictEqual([]);
    expect(
      outsideServices({
        OTP_PROVIDER: 'stytch',
        EMAIL_PROVIDER: 'resend',
        GOOGLE_CLIENT_ID: 'c',
        AI_PROVIDER: 'anthropic',
        AI_PROVIDER_TERMS_APPROVED: true,
      }),
    ).toStrictEqual(['stytch', 'resend', 'google', 'anthropic']);
  });
});
