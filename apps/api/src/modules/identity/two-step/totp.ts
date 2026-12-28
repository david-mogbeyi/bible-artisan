import { createHmac, timingSafeEqual } from 'node:crypto';

/** What every authenticator app assumes: SHA-1, 6 digits, 30 seconds (RFC 6238). */
const STEP_SECONDS = 30;
const DIGITS = 6;
/** Steps either side of now that are taken, for a phone whose clock is a little off (RFC 6238 §5.2). */
const DRIFT_STEPS = 1;

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** RFC 4648 base32 without padding, as authenticator apps expect. */
export function base32(bytes: Buffer): string {
  let bits = '';
  for (const byte of bytes) bits += byte.toString(2).padStart(8, '0');
  return (bits.match(/.{1,5}/g) ?? [])
    .map((five) => BASE32[Number.parseInt(five.padEnd(5, '0'), 2)])
    .join('');
}

/** The code for one 30-second step (RFC 4226 §5.3). */
export function totp(secret: Buffer, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', secret).update(counter).digest();
  const offset = (mac.at(-1) ?? 0) & 0xf;
  const number = mac.readUInt32BE(offset) & 0x7fffffff;
  return String(number % 10 ** DIGITS).padStart(DIGITS, '0');
}

export const stepAt = (now: Date): number => Math.floor(now.getTime() / 1000 / STEP_SECONDS);

/** The step `code` is right for, around `now`; null when it is wrong. */
export function matchingStep(secret: Buffer, code: string, now: Date): number | null {
  const typed = Buffer.from(code);
  const current = stepAt(now);
  let match: number | null = null;
  // Every step is compared, so the time taken says nothing about which one matched.
  for (let step = current - DRIFT_STEPS; step <= current + DRIFT_STEPS; step += 1) {
    const expected = Buffer.from(totp(secret, step));
    if (typed.length === expected.length && timingSafeEqual(typed, expected)) match = step;
  }
  return match;
}

/** What the QR code holds (the `otpauth` key URI every authenticator app reads). */
export function otpauthUri(secret: Buffer, email: string): string {
  const issuer = encodeURIComponent('Bible Artisan');
  return `otpauth://totp/${issuer}:${encodeURIComponent(email)}?secret=${base32(secret)}&issuer=${issuer}`;
}
