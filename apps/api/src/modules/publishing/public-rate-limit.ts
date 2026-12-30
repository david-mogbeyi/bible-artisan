import { Injectable } from '@nestjs/common';
import { RateLimitedError } from '../../common/errors/domain-errors';

export const PUBLIC_REQUESTS_PER_WINDOW = 60;
export const PUBLIC_WINDOW_MS = 60_000;
/** Addresses counted at once, so a flood of them can't grow the memory. */
export const MAX_PUBLIC_ADDRESSES = 10_000;

/**
 * Requests per client address to the public route, in this process's memory: enough to stop one
 * client hammering it, without a write per request or new infrastructure. Addresses are never
 * stored or logged. Behind a proxy every reader has the proxy's address until the API is set to
 * trust it (ADR 0004).
 */
@Injectable()
export class PublicRateLimit {
  /** Oldest window first: a renewed one is put back at the end. */
  private readonly windows = new Map<string, { startedAt: number; count: number }>();

  /** Counts one request, or refuses it with a 429 and Retry-After. */
  count(address: string, now = Date.now()): void {
    const window = this.windows.get(address);
    if (!window || now - window.startedAt >= PUBLIC_WINDOW_MS) {
      this.windows.delete(address);
      if (this.windows.size >= MAX_PUBLIC_ADDRESSES) {
        const [oldest] = this.windows.keys();
        if (oldest !== undefined) this.windows.delete(oldest);
      }
      this.windows.set(address, { startedAt: now, count: 1 });
      return;
    }
    if (window.count >= PUBLIC_REQUESTS_PER_WINDOW) {
      throw new RateLimitedError(Math.ceil((window.startedAt + PUBLIC_WINDOW_MS - now) / 1000));
    }
    window.count += 1;
  }
}
