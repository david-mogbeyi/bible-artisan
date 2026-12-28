import { describe, expect, it, vi } from 'vitest';
import { GoogleSignInError, HttpGoogleClient } from './google-client';

const CONFIG = {
  clientId: 'client-1',
  clientSecret: 'secret-1',
  redirectUri: 'https://api.example.test/v1/auth/google/callback',
};
const CLAIMS = {
  iss: 'https://accounts.google.com',
  aud: 'client-1',
  exp: Math.floor(Date.now() / 1000) + 3600,
  nonce: 'nonce-1',
  sub: '1234567890',
  email: 'Reader@Example.test',
  email_verified: true,
};
const answer = (claims: object): Response => {
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return new Response(JSON.stringify({ id_token: `h.${payload}.s`, access_token: 'unused' }));
};
const clientAnswering = (response: Response) => {
  const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(response));
  return { client: new HttpGoogleClient(CONFIG, fetchFn), fetchFn };
};

describe('HttpGoogleClient', () => {
  it('sends the browser to Google with the state and nonce', () => {
    const url = new URL(new HttpGoogleClient(CONFIG).authorizationUrl('state-1', 'nonce-1'));
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(url.searchParams)).toStrictEqual({
      client_id: 'client-1',
      redirect_uri: CONFIG.redirectUri,
      response_type: 'code',
      scope: 'openid email',
      state: 'state-1',
      nonce: 'nonce-1',
      prompt: 'select_account',
    });
  });

  it('trades the code for who signed in', async () => {
    const { client, fetchFn } = clientAnswering(answer(CLAIMS));
    expect(await client.identify('code-1', 'nonce-1')).toStrictEqual({
      subject: '1234567890',
      email: 'reader@example.test',
      emailVerified: true,
    });
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe('https://oauth2.googleapis.com/token');
    expect(Object.fromEntries(init?.body as URLSearchParams)).toStrictEqual({
      code: 'code-1',
      client_id: 'client-1',
      client_secret: 'secret-1',
      redirect_uri: CONFIG.redirectUri,
      grant_type: 'authorization_code',
    });
  });

  it.each([
    [{ email_verified: 'true' }, true],
    [{ email_verified: 'false' }, false],
    [{ email_verified: undefined }, false],
    [{ iss: 'accounts.google.com' }, true],
  ])('reads %j', async (claims, emailVerified) => {
    const { client } = clientAnswering(answer({ ...CLAIMS, ...claims }));
    expect(await client.identify('code-1', 'nonce-1')).toMatchObject({ emailVerified });
  });

  it.each([
    ['another issuer', answer({ ...CLAIMS, iss: 'https://evil.example' })],
    ['another app', answer({ ...CLAIMS, aud: 'client-2' })],
    ['another sign-in', answer({ ...CLAIMS, nonce: 'nonce-2' })],
    ['no nonce', answer({ ...CLAIMS, nonce: undefined })],
    ['an expired token', answer({ ...CLAIMS, exp: Math.floor(Date.now() / 1000) - 1 })],
    ['no email', answer({ ...CLAIMS, email: undefined })],
    ['a refusal', new Response('{"error":"invalid_grant"}', { status: 400 })],
    ['something that is not a token', new Response('{"id_token":"x"}')],
  ])('refuses %s, without saying what it held', async (_, response) => {
    const error: unknown = await clientAnswering(response)
      .client.identify('code-1', 'nonce-1')
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GoogleSignInError);
    expect(String(error)).toBe('GoogleSignInError: Google sign-in did not complete');
  });
});
