import { z } from 'zod';

export interface GoogleConfig {
  clientId: string;
  clientSecret: string;
  /** This API's callback, registered with Google exactly as written here. */
  redirectUri: string;
}

/** Who Google says it is. `subject` never changes; the email can. */
export interface GoogleIdentity {
  subject: string;
  email: string;
  emailVerified: boolean;
}

export interface GoogleClient {
  /** Where to send the browser. */
  authorizationUrl(state: string, nonce: string): string;
  /** Trades the code Google sent back for who signed in. Throws `GoogleSignInError`. */
  identify(code: string, nonce: string): Promise<GoogleIdentity>;
}

/** Null in the container when Google sign-in is not set up. */
export const GOOGLE_CLIENT = Symbol('GOOGLE_CLIENT');

/** Google refused the code, or what it answered can't be trusted. Fixed text only. */
export class GoogleSignInError extends Error {
  constructor() {
    super('Google sign-in did not complete');
    this.name = 'GoogleSignInError';
  }
}

const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REQUEST_TIMEOUT_MS = 10_000;

const tokenResponseSchema = z.object({ id_token: z.string() });
const claimsSchema = z.object({
  iss: z.enum(['https://accounts.google.com', 'accounts.google.com']),
  aud: z.string(),
  exp: z.number(),
  nonce: z.string(),
  sub: z.string().min(1).max(255),
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  // Sent as a boolean or as text.
  email_verified: z.union([z.boolean(), z.enum(['true', 'false'])]).optional(),
});

/**
 * Google's OpenID Connect server flow
 * (https://developers.google.com/identity/openid-connect/openid-connect, checked 2026-12-28).
 *
 * The ID token comes straight from Google over TLS, in answer to a request with our secret, so its
 * signature is not checked again (OpenID Connect Core §3.1.3.7, rule 6). Its claims are.
 */
export class HttpGoogleClient implements GoogleClient {
  constructor(
    private readonly config: GoogleConfig,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  authorizationUrl(state: string, nonce: string): string {
    const query = new URLSearchParams({
      client_id: this.config.clientId,
      redirect_uri: this.config.redirectUri,
      response_type: 'code',
      scope: 'openid email',
      state,
      nonce,
      // On a shared computer, never quietly the last account used.
      prompt: 'select_account',
    });
    return `${AUTHORIZE_URL}?${query.toString()}`;
  }

  async identify(code: string, nonce: string): Promise<GoogleIdentity> {
    try {
      const response = await this.fetchFn(TOKEN_URL, {
        method: 'POST',
        body: new URLSearchParams({
          code,
          client_id: this.config.clientId,
          client_secret: this.config.clientSecret,
          redirect_uri: this.config.redirectUri,
          grant_type: 'authorization_code',
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) throw new GoogleSignInError();
      const { id_token: idToken } = tokenResponseSchema.parse(await response.json());
      const payload = Buffer.from(idToken.split('.')[1] ?? '', 'base64url').toString('utf8');
      const claims = claimsSchema.parse(JSON.parse(payload));
      if (
        claims.aud !== this.config.clientId ||
        claims.nonce !== nonce ||
        claims.exp * 1000 <= Date.now()
      ) {
        throw new GoogleSignInError();
      }
      return {
        subject: claims.sub,
        email: claims.email,
        emailVerified: claims.email_verified === true || claims.email_verified === 'true',
      };
    } catch {
      // Whatever went wrong can hold the code or the email, which must not reach logs.
      throw new GoogleSignInError();
    }
  }
}
