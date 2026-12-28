import { describe, expect, it } from 'vitest';
import {
  hashPassword,
  MAX_RUNNING_HASHES,
  MAX_WAITING_HASHES,
  verifyPassword,
} from './password-hash';

describe('password hashing', () => {
  it('accepts only the password the hash was made from', async () => {
    const stored = await hashPassword('correct horse battery');
    expect(await verifyPassword('correct horse battery', stored)).toBe(true);
    expect(await verifyPassword('correct horse batterY', stored)).toBe(false);
    expect(await verifyPassword('', stored)).toBe(false);
  });

  it('stores the cost and a fresh salt, never the password', async () => {
    const [first, second] = await Promise.all([
      hashPassword('correct horse battery'),
      hashPassword('correct horse battery'),
    ]);
    expect(first).toMatch(/^scrypt\$65536\$8\$2\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$/);
    expect(first).not.toBe(second);
  });

  it('treats the same letters typed in two Unicode forms as one password', async () => {
    const stored = await hashPassword('caf\u00e9 au lait');
    expect(await verifyPassword('cafe\u0301 au lait', stored)).toBe(true);
  });

  it('refuses every password when none is stored', async () => {
    expect(await verifyPassword('anything', null)).toBe(false);
  });

  it('still checks a hash stored at another cost', async () => {
    // hashPassword's format at N=1024, r=8, p=1.
    const { scryptSync } = await import('node:crypto');
    const salt = Buffer.from('0123456789abcdef');
    const hash = scryptSync('older password', salt, 32, { N: 1024, r: 8, p: 1 });
    const stored = `scrypt$1024$8$1$${salt.toString('base64url')}$${hash.toString('base64url')}`;
    expect(await verifyPassword('older password', stored)).toBe(true);
    expect(await verifyPassword('newer password', stored)).toBe(false);
  });

  it('refuses more than a short queue at once, except a caller told to wait, then recovers', async () => {
    const room = MAX_RUNNING_HASHES + MAX_WAITING_HASHES;
    const asked = Array.from({ length: room + 3 }, () => verifyPassword('anything', null));
    const patient = hashPassword('correct horse battery', Infinity);
    const results = await Promise.allSettled(asked);
    expect(results.map((result) => result.status)).toStrictEqual([
      ...Array.from({ length: room }, () => 'fulfilled'),
      ...Array.from({ length: 3 }, () => 'rejected'),
    ]);
    await expect(asked.at(-1)).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
    expect(await verifyPassword('correct horse battery', await patient)).toBe(true);
  }, 30_000);

  it('refuses a hash it does not know rather than guessing', async () => {
    await expect(verifyPassword('x', 'plain$x')).rejects.toThrow('Unknown password hash format');
  });
});
