import { describe, expect, it } from 'vitest';
import {
  otpStartRequestSchema,
  passwordResetRequestSchema,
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

describe('passwordResetRequestSchema', () => {
  const challengeId = '6f1c2b9e-8a4d-4e3f-9b21-7c5d0e8a1f42';
  const password = 'correct horse battery';

  it.each(['0123', '012345'])('accepts the code %s (trimmed) with a new password', (code) => {
    expect(
      passwordResetRequestSchema.parse({ challengeId, code: ` ${code} `, password }),
    ).toStrictEqual({ challengeId, code, password });
  });

  it.each([['123'], ['12345'], ['1234567'], ['12a4']])('rejects code %j', (code) => {
    expect(passwordResetRequestSchema.safeParse({ challengeId, code, password }).success).toBe(
      false,
    );
  });

  it('holds the new password to the rule for choosing one', () => {
    const short = { challengeId, code: '0123', password: 'short' };
    expect(passwordResetRequestSchema.safeParse(short).success).toBe(false);
  });
});
