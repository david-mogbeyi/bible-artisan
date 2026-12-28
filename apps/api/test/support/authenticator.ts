import { stepAt, totp } from '../../src/modules/identity/two-step/totp';

/** The secret as an authenticator app reads it from the setup key. */
export function fromBase32(text: string): Buffer {
  const bits = [...text]
    .map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'))
    .join('');
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)));
}

/** The code the app shows now, or `drift` steps of 30 seconds from now. */
export const codeAt = (secret: Buffer, drift = 0): string =>
  totp(secret, stepAt(new Date()) + drift);
