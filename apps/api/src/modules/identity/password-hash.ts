import { randomBytes, scrypt, type ScryptOptions, timingSafeEqual } from 'node:crypto';
import { DependencyUnavailableError } from '../../common/errors/domain-errors';

/** scrypt cost (OWASP password storage guidance): about 64 MB for each hash. */
const COST = { N: 2 ** 16, r: 8, p: 2 };
const SALT_BYTES = 16;
const HASH_BYTES = 32;

/**
 * Anyone can ask for a hash, and each keeps one of Node's four pool threads (which DNS lookups
 * need too) and 64 MB for a good tenth of a second. So only a few run at once, a few more wait
 * their turn, and the rest are refused with a 503 that can be retried.
 */
export const MAX_RUNNING_HASHES = 2;
export const MAX_WAITING_HASHES = 20;
let running = 0;
const waiting: (() => void)[] = [];

async function inTurn<T>(work: () => Promise<T>, maxWaiting: number): Promise<T> {
  if (running < MAX_RUNNING_HASHES) running += 1;
  else if (waiting.length >= maxWaiting) throw new DependencyUnavailableError();
  // The one that finishes hands over its place, so `running` stays as it is.
  else await new Promise<void>((resolve) => waiting.push(resolve));
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running -= 1;
  }
}

/**
 * A salted scrypt hash of `password`, as `scrypt$N$r$p$salt$hash` (base64url). The cost travels
 * with the hash, so it can be raised later without breaking the passwords already stored.
 * `maxWaiting` lets a caller that must not be turned away wait in a longer queue.
 */
export async function hashPassword(
  password: string,
  maxWaiting = MAX_WAITING_HASHES,
): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const hash = await derive(password, salt, HASH_BYTES, COST, maxWaiting);
  return [
    'scrypt',
    COST.N,
    COST.r,
    COST.p,
    salt.toString('base64url'),
    hash.toString('base64url'),
  ].join('$');
}

/**
 * Whether `password` is the one `stored` was made from, compared in constant time. With no stored
 * hash it does the same work and answers false, so an email without a password takes as long.
 */
export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  if (stored === null) {
    await derive(password, Buffer.alloc(SALT_BYTES), HASH_BYTES, COST);
    return false;
  }
  const [scheme, N, r, p, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !hash) throw new Error('Unknown password hash format');
  const expected = Buffer.from(hash, 'base64url');
  const actual = await derive(password, Buffer.from(salt, 'base64url'), expected.length, {
    N: Number(N),
    r: Number(r),
    p: Number(p),
  });
  return timingSafeEqual(actual, expected);
}

function derive(
  password: string,
  salt: Buffer,
  length: number,
  cost: { N: number; r: number; p: number },
  maxWaiting = MAX_WAITING_HASHES,
): Promise<Buffer> {
  // Node refuses to use more than `maxmem`; scrypt itself needs 128 * N * r bytes and a little.
  const options: ScryptOptions = { ...cost, maxmem: 2 * 128 * cost.N * cost.r };
  // NFKC: one password typed on two keyboards (é as one character or two) is one password.
  const typed = password.normalize('NFKC');
  return inTurn(
    () =>
      new Promise((resolve, reject) => {
        scrypt(typed, salt, length, options, (error, key) => {
          if (error) reject(error);
          else resolve(key);
        });
      }),
    maxWaiting,
  );
}
