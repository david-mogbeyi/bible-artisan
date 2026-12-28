import { describe, expect, it } from 'vitest';
import {
  otpStartRequestSchema,
  otpVerifyRequestSchema,
  passwordSignInRequestSchema,
  passwordSignUpRequestSchema,
} from './auth';

describe('password requests', () => {
  const email = 'reader@example.test';

  it('normalize the email but keep the password exactly as typed', () => {
    const typed = { email: ' Reader@Example.TEST ', password: '  Two words  ' };
    const parsed = { email, password: '  Two words  ' };
    expect(passwordSignUpRequestSchema.parse(typed)).toStrictEqual(parsed);
    expect(passwordSignInRequestSchema.parse(typed)).toStrictEqual(parsed);
  });

  it.each([
    [7, false],
    [8, true],
    [128, true],
    [129, false],
  ])('choosing a password of %i characters: allowed is %s', (length, allowed) => {
    const password = 'x'.repeat(length);
    expect(passwordSignUpRequestSchema.safeParse({ email, password }).success).toBe(allowed);
  });

  it('signing in needs a password typed, and applies no rule for choosing one', () => {
    expect(passwordSignInRequestSchema.safeParse({ email, password: '' }).success).toBe(false);
    expect(passwordSignInRequestSchema.safeParse({ email, password: 'short' }).success).toBe(true);
  });
});

describe('otpStartRequestSchema', () => {
  it('trims and lower-cases the email', () => {
    expect(otpStartRequestSchema.parse({ email: '  Reader@Example.TEST ' })).toStrictEqual({
      email: 'reader@example.test',
    });
  });

  it.each([['not-an-email'], [''], [`${'a'.repeat(250)}@example.test`]])('rejects %j', (email) => {
    expect(otpStartRequestSchema.safeParse({ email }).success).toBe(false);
  });
});

describe('otpVerifyRequestSchema', () => {
  const challengeId = '6f1c2b9e-8a4d-4e3f-9b21-7c5d0e8a1f42';

  it('accepts a 6-digit code (trimmed)', () => {
    expect(otpVerifyRequestSchema.parse({ challengeId, code: ' 012345 ' })).toStrictEqual({
      challengeId,
      code: '012345',
    });
  });

  it.each([['12345'], ['1234567'], ['12a456']])('rejects code %j', (code) => {
    expect(otpVerifyRequestSchema.safeParse({ challengeId, code }).success).toBe(false);
  });
});
