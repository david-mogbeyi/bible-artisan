import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { SecretBox } from '../two-step/secret-box';

/** What a trip to Google has to remember until the browser comes back. */
const flowSchema = z.object({
  state: z.string(),
  nonce: z.string(),
  /** The page to open afterwards. */
  next: z.string(),
  /** Set when a signed-in user is connecting Google: only their account may be changed. */
  userId: z.uuid().nullable(),
  expiresAt: z.number(),
});
export type GoogleFlow = z.infer<typeof flowSchema>;

export const GOOGLE_FLOW_COOKIE = 'ba_google';
export const GOOGLE_FLOW_TTL_SECONDS = 600;
const PURPOSE = 'google-flow';

/**
 * Keeps a flow in the browser that started it, in a cookie only this server can read or write. A
 * callback without it is refused, so nobody can finish a sign-in in someone else's browser.
 */
export class GoogleFlowCookie {
  private readonly box: SecretBox;

  constructor(clientSecret: string) {
    this.box = new SecretBox(createHash('sha256').update(`${PURPOSE}:${clientSecret}`).digest());
  }

  start(
    next: string,
    userId: string | null,
    now = Date.now(),
  ): { flow: GoogleFlow; value: string } {
    const flow = {
      state: randomBytes(32).toString('base64url'),
      nonce: randomBytes(32).toString('base64url'),
      next,
      userId,
      expiresAt: now + GOOGLE_FLOW_TTL_SECONDS * 1000,
    };
    return { flow, value: this.box.seal(Buffer.from(JSON.stringify(flow)), PURPOSE) };
  }

  /** The flow in a `Cookie` header, when it is ours, current and the one `state` belongs to. */
  read(
    cookieHeader: string | string[] | undefined,
    state: unknown,
    now = Date.now(),
  ): GoogleFlow | null {
    const header = typeof cookieHeader === 'string' ? cookieHeader : '';
    const value = new RegExp(`(?:^|;\\s*)${GOOGLE_FLOW_COOKIE}=([\\w.-]+)`).exec(header)?.[1];
    if (!value || typeof state !== 'string') return null;
    try {
      const flow = flowSchema.parse(JSON.parse(this.box.open(value, PURPOSE).toString()));
      const [ours, theirs] = [Buffer.from(flow.state), Buffer.from(state)];
      const matches = ours.length === theirs.length && timingSafeEqual(ours, theirs);
      return matches && flow.expiresAt > now ? flow : null;
    } catch {
      return null;
    }
  }
}

/** `next` when it is a page of the web app; anything else is home. */
export function pageOf(webUrl: string, next: unknown): string {
  if (typeof next !== 'string' || !next.startsWith('/') || next.length > 1000) return '/';
  try {
    const url = new URL(next, webUrl);
    const home = new URL(webUrl);
    return url.origin === home.origin ? `${url.pathname}${url.search}` : '/';
  } catch {
    return '/';
  }
}
