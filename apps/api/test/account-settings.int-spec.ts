import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuthChallenge } from '../src/database/models/auth-challenge.model';
import { UserPassword } from '../src/database/models/user-password.model';
import { User } from '../src/database/models/user.model';
import { DevOtpProvider } from '../src/modules/identity/otp/dev-otp.provider';
import { OTP_PROVIDER } from '../src/modules/identity/otp/otp-provider';
import { PASSWORD_MAX_ATTEMPTS } from '../src/modules/identity/password-auth.service';
import { createTestApp } from './app';
import { envelope, NOT_FOUND, UNAUTHENTICATED } from './support/envelopes';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PASSWORD = 'correct horse battery';
const NEW_PASSWORD = 'a brand new password';
const FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0';
const INVALID_CREDENTIALS = envelope({
  code: 'INVALID_CREDENTIALS',
  message: 'The email or password is not correct',
});
const EMAIL_TAKEN = envelope({
  code: 'EMAIL_TAKEN',
  message: 'An account with this email already exists',
});
const OTP_EXPIRED = envelope({
  code: 'OTP_EXPIRED',
  message: 'The code has expired or was already used',
});

interface Account {
  id: string;
  email: string;
  cookie: string;
}
interface Security {
  devices: { id: string; current: boolean }[];
}

describe('account settings', () => {
  let app: INestApplication<Server>;
  let provider: DevOtpProvider;
  const emails: string[] = [];
  const http = (): ReturnType<typeof request> => request(app.getHttpServer());

  function newEmail(): string {
    const email = `${randomUUID()}@example.test`;
    emails.push(email);
    return email;
  }
  function cookieOf(res: Response): string {
    const token = /^ba_session=([^;]+)/.exec(String(res.headers['set-cookie']))?.[1];
    if (!token) throw new Error('response did not set a session cookie');
    return `ba_session=${token}`;
  }
  const call = async (
    method: 'get' | 'post' | 'put' | 'delete',
    path: string,
    cookie: string,
    body?: object,
  ): Promise<Response> => {
    const sent = http()[method](path).set('Cookie', cookie);
    return body ? sent.send(body) : sent;
  };
  const signIn = async (email: string, password: string, userAgent = FIREFOX): Promise<Response> =>
    http().post('/v1/auth/password/sign-in').set('User-Agent', userAgent).send({ email, password });

  async function account(): Promise<Account> {
    const email = newEmail();
    const res = await http()
      .post('/v1/auth/password/sign-up')
      .send({ email, password: PASSWORD })
      .expect(201);
    return { id: (res.body as { id: string }).id, email, cookie: cookieOf(res) };
  }
  const meStatus = async (cookie: string): Promise<number> =>
    (await call('get', '/v1/me', cookie)).status;
  const devices = async (cookie: string): Promise<Security['devices']> =>
    ((await call('get', '/v1/me/security', cookie)).body as Security).devices;
  /** Has a code sent to `email`, as anyone can. */
  async function codeFor(email: string): Promise<{ challengeId: string; code: string }> {
    const res = await http().post('/v1/auth/otp/start').send({ email }).expect(202);
    return {
      challengeId: (res.body as { challengeId: string }).challengeId,
      code: codeSent(email),
    };
  }
  function codeSent(email: string): string {
    const code = provider.latestCodeFor(email);
    if (!code) throw new Error('no code sent');
    return code;
  }

  beforeAll(async () => {
    app = await createTestApp();
    const otp = app.get<unknown>(OTP_PROVIDER);
    if (!(otp instanceof DevOtpProvider)) throw new Error('needs OTP_PROVIDER=dev');
    provider = otp;
  });

  afterAll(async () => {
    await AuthChallenge.destroy({ where: { normalizedEmail: emails } });
    await User.destroy({ where: { normalizedEmail: emails } });
    await app.close();
  });

  it("changes only the signed-in user's password, and signs out only their other devices", async () => {
    const alice = await account();
    const bob = await account();
    const elsewhere = cookieOf(await signIn(alice.email, PASSWORD));

    const changed = await call('put', '/v1/me/password', alice.cookie, {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
    });
    expect(changed.status).toBe(204);
    expect(await meStatus(alice.cookie)).toBe(200);
    expect((await call('get', '/v1/me', elsewhere)).body).toStrictEqual(UNAUTHENTICATED);
    expect((await signIn(alice.email, PASSWORD)).body).toStrictEqual(INVALID_CREDENTIALS);
    expect((await signIn(alice.email, NEW_PASSWORD)).status).toBe(200);

    expect(await meStatus(bob.cookie)).toBe(200);
    expect((await signIn(bob.email, PASSWORD)).status).toBe(200);
  });

  it('changes nothing without the current password, and limits the tries at it', async () => {
    const { id, email, cookie } = await account();
    const elsewhere = cookieOf(await signIn(email, PASSWORD));
    const guess = { currentPassword: 'a wrong guess', newPassword: NEW_PASSWORD };
    const wrong = await call('put', '/v1/me/password', cookie, guess);
    expect(wrong.status).toBe(422);
    expect(wrong.body).toStrictEqual(INVALID_CREDENTIALS);
    expect(await meStatus(elsewhere)).toBe(200);

    await UserPassword.update(
      { failedAttempts: PASSWORD_MAX_ATTEMPTS, attemptsSince: new Date() },
      { where: { userId: id } },
    );
    const right = { currentPassword: PASSWORD, newPassword: NEW_PASSWORD };
    expect((await call('put', '/v1/me/password', cookie, right)).status).toBe(429);
    await UserPassword.update({ failedAttempts: 0 }, { where: { userId: id } });
    expect((await signIn(email, PASSWORD)).status).toBe(200);
  });

  it('moves only the signed-in user to the email the code went to', async () => {
    const alice = await account();
    const bob = await account();
    const email = newEmail();
    const started = await call('post', '/v1/me/email/start', alice.cookie, {
      email: ` ${email.toUpperCase()} `,
      password: PASSWORD,
    });
    expect(started.status).toBe(202);
    expect(started.body).toStrictEqual({
      challengeId: expect.stringMatching(UUID),
      expiresAt: expect.any(String),
      resendAvailableAt: expect.any(String),
    });
    // Nothing changes until the code comes back.
    expect((await signIn(alice.email, PASSWORD)).status).toBe(200);

    const { challengeId } = started.body as { challengeId: string };
    const answer = { challengeId, code: codeSent(email), password: PASSWORD };
    const moved = await call('put', '/v1/me/email', alice.cookie, answer);
    expect(moved.status).toBe(200);
    expect(moved.body).toStrictEqual({ id: alice.id, email, displayName: null, timezone: null });
    expect((await signIn(email, PASSWORD)).status).toBe(200);
    expect((await signIn(alice.email, PASSWORD)).body).toStrictEqual(INVALID_CREDENTIALS);
    // Entering the code proved the new address.
    expect((await call('get', '/v1/me/security', alice.cookie)).body).toMatchObject({
      emailConfirmed: true,
    });

    expect((await call('get', '/v1/me', bob.cookie)).body).toStrictEqual({
      id: bob.id,
      email: bob.email,
      displayName: null,
      timezone: null,
    });
  });

  it("never changes the email without the account's password, whoever has the code", async () => {
    const victim = await account();
    const mine = newEmail();
    const start = { email: mine, password: 'a wrong guess' };
    const refused = await call('post', '/v1/me/email/start', victim.cookie, start);
    expect(refused.status).toBe(422);
    expect(refused.body).toStrictEqual(INVALID_CREDENTIALS);
    expect(provider.latestCodeFor(mine)).toBeUndefined();

    // The public route sends a code to anyone's own address.
    const stolen = { ...(await codeFor(mine)), password: 'a wrong guess' };
    const res = await call('put', '/v1/me/email', victim.cookie, stolen);
    expect(res.status).toBe(422);
    expect(res.body).toStrictEqual(INVALID_CREDENTIALS);
    expect((await signIn(victim.email, PASSWORD)).status).toBe(200);
  });

  it('does not count the right password as a try when the code is wrong', async () => {
    const { id, cookie } = await account();
    const email = newEmail();
    const start = { email, password: PASSWORD };
    const started = await call('post', '/v1/me/email/start', cookie, start);
    const { challengeId } = started.body as { challengeId: string };
    const wrong = await call('put', '/v1/me/email', cookie, {
      challengeId,
      code: '1111',
      password: PASSWORD,
    });
    expect(wrong.status).toBe(422);
    expect(wrong.body).toStrictEqual(
      envelope({ code: 'OTP_INVALID', message: 'The code is not correct' }),
    );
    expect((await UserPassword.findByPk(id))?.failedAttempts).toBe(0);
  });

  it('refuses an email that has an account, also one made while the code was on its way', async () => {
    const alice = await account();
    const bob = await account();
    const taken = await call('post', '/v1/me/email/start', alice.cookie, {
      email: bob.email,
      password: PASSWORD,
    });
    expect(taken.status).toBe(422);
    expect(taken.body).toStrictEqual(EMAIL_TAKEN);

    const email = newEmail();
    const started = await call('post', '/v1/me/email/start', alice.cookie, {
      email,
      password: PASSWORD,
    });
    const { challengeId } = started.body as { challengeId: string };
    await User.create({ normalizedEmail: email });
    const late = await call('put', '/v1/me/email', alice.cookie, {
      challengeId,
      code: codeSent(email),
      password: PASSWORD,
    });
    expect(late.status).toBe(422);
    expect(late.body).toStrictEqual(EMAIL_TAKEN);
    expect((await signIn(alice.email, PASSWORD)).status).toBe(200);
  });

  it("confirms only the signed-in user's own email", async () => {
    const alice = await account();
    const bob = await account();
    const confirmed = async ({ cookie }: Account): Promise<boolean> =>
      ((await call('get', '/v1/me/security', cookie)).body as { emailConfirmed: boolean })
        .emailConfirmed;
    expect(await confirmed(alice)).toBe(false);

    const answer = await codeFor(alice.email);
    // A code for someone else's email proves nothing about one's own.
    const wrong = await call('post', '/v1/me/email/confirm', bob.cookie, answer);
    expect(wrong.status).toBe(422);
    expect(wrong.body).toStrictEqual(OTP_EXPIRED);

    expect((await call('post', '/v1/me/email/confirm', alice.cookie, answer)).status).toBe(204);
    expect(await confirmed(alice)).toBe(true);
    expect(await confirmed(bob)).toBe(false);
    const again = await call('post', '/v1/me/email/confirm', alice.cookie, answer);
    expect(again.body).toStrictEqual(OTP_EXPIRED);
  });

  it("lists and signs out only the signed-in user's own devices", async () => {
    const alice = await account();
    const bob = await account();
    const second = cookieOf(await signIn(alice.email, PASSWORD));
    const third = cookieOf(await signIn(alice.email, PASSWORD));

    const listed = await call('get', '/v1/me/security', second);
    expect(listed.headers['cache-control']).toBe('no-store');
    const device = (label: string | null, current: boolean): object => ({
      id: expect.stringMatching(UUID),
      label,
      signedInAt: expect.any(String),
      lastSeenAt: expect.any(String),
      current,
    });
    expect(listed.body).toStrictEqual({
      emailConfirmed: false,
      hasPassword: true,
      twoStep: { available: true, enabled: false, recoveryCodesLeft: 0 },
      google: { available: false, connected: false },
      devices: [
        device('Firefox on Windows', false),
        device('Firefox on Windows', true),
        device(null, false),
      ],
    });

    const thirdId = (await devices(third)).find(({ current }) => current)?.id ?? 'none';
    for (const id of [thirdId, randomUUID(), 'not-an-id']) {
      const res = await call('delete', `/v1/me/devices/${id}`, bob.cookie);
      expect(res.status).toBe(404);
      expect(res.body).toStrictEqual(NOT_FOUND);
    }
    expect(await meStatus(third)).toBe(200);

    expect((await call('delete', `/v1/me/devices/${thirdId}`, second)).status).toBe(204);
    expect(await meStatus(third)).toBe(401);
    expect(await meStatus(alice.cookie)).toBe(200);

    expect((await call('delete', '/v1/me/devices', second)).status).toBe(204);
    expect(await meStatus(alice.cookie)).toBe(401);
    expect(await devices(second)).toHaveLength(1);
    expect(await meStatus(bob.cookie)).toBe(200);
  });

  it('says when an account never chose a password, and refuses to change one it lacks', async () => {
    const email = newEmail();
    await User.create({ normalizedEmail: email });
    // It signs in by choosing one; then the password goes, as an account from before would be.
    const reset = await http()
      .post('/v1/auth/password/reset')
      .send({ ...(await codeFor(email)), password: PASSWORD })
      .expect(200);
    const { id } = reset.body as { id: string };
    await UserPassword.destroy({ where: { userId: id } });
    const cookie = cookieOf(reset);
    expect((await call('get', '/v1/me/security', cookie)).body).toMatchObject({
      hasPassword: false,
      twoStep: { available: true, enabled: false, recoveryCodesLeft: 0 },
      google: { available: false, connected: false },
    });
    const res = await call('put', '/v1/me/password', cookie, {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
    });
    expect(res.status).toBe(422);
    expect(res.body).toStrictEqual(INVALID_CREDENTIALS);
  });
});
