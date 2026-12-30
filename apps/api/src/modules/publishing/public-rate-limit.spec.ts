import { describe, expect, it } from 'vitest';
import { RateLimitedError } from '../../common/errors/domain-errors';
import {
  MAX_PUBLIC_ADDRESSES,
  PUBLIC_REQUESTS_PER_WINDOW,
  PUBLIC_WINDOW_MS,
  PublicRateLimit,
} from './public-rate-limit';

const refused = (limit: PublicRateLimit, address: string, now: number): number | null => {
  try {
    limit.count(address, now);
    return null;
  } catch (error) {
    if (error instanceof RateLimitedError) return error.retryAfterSeconds;
    throw error;
  }
};

describe('PublicRateLimit', () => {
  it('refuses an address past its limit until its window ends, and no other address', () => {
    const limit = new PublicRateLimit();
    for (let n = 0; n < PUBLIC_REQUESTS_PER_WINDOW; n += 1) limit.count('a', 1000);
    expect(refused(limit, 'a', 1000 + 45_000)).toBe(15);
    expect(refused(limit, 'b', 1000 + 45_000)).toBeNull();
    expect(refused(limit, 'a', 1000 + PUBLIC_WINDOW_MS)).toBeNull();
  });

  it('forgets the oldest address when it is counting as many as it may', () => {
    const limit = new PublicRateLimit();
    for (let n = 0; n < PUBLIC_REQUESTS_PER_WINDOW; n += 1) limit.count('first', 0);
    expect(refused(limit, 'first', 1)).toBe(60);
    for (let n = 0; n < MAX_PUBLIC_ADDRESSES; n += 1) limit.count(`other ${n}`, 2);
    expect(refused(limit, 'first', 3)).toBeNull();
  });
});
