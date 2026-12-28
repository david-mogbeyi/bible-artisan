import { describe, expect, it } from 'vitest';
import { base32, matchingStep, otpauthUri, stepAt, totp } from './totp';

/** RFC 6238 appendix B, SHA-1: the last six of its eight digits. */
const SECRET = Buffer.from('12345678901234567890');
const VECTORS = [
  [59, '287082'],
  [1111111109, '081804'],
  [1111111111, '050471'],
  [1234567890, '005924'],
  [2000000000, '279037'],
  [20000000000, '353130'],
] as const;

describe('totp', () => {
  it.each(VECTORS)('matches RFC 6238 at %i s', (seconds, code) => {
    expect(totp(SECRET, stepAt(new Date(seconds * 1000)))).toBe(code);
  });

  it('takes the code of the step before or after, and says which step it was', () => {
    const now = new Date(1111111111 * 1000);
    const step = stepAt(now);
    const taken = [-2, -1, 0, 1, 2].map((drift) =>
      matchingStep(SECRET, totp(SECRET, step + drift), now),
    );
    expect(taken).toStrictEqual([null, step - 1, step, step + 1, null]);
    expect(matchingStep(SECRET, '1', now)).toBeNull();
  });

  it('writes the secret and the key URI as authenticator apps read them', () => {
    // RFC 4648 §10.
    expect(
      ['f', 'fo', 'foo', 'foob', 'fooba', 'foobar'].map((s) => base32(Buffer.from(s))),
    ).toStrictEqual(['MY', 'MZXQ', 'MZXW6', 'MZXW6YQ', 'MZXW6YTB', 'MZXW6YTBOI']);
    expect(otpauthUri(SECRET, 'a+b@example.test')).toBe(
      'otpauth://totp/Bible%20Artisan:a%2Bb%40example.test?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Bible%20Artisan',
    );
  });
});
