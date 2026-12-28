import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request, { type Response } from 'supertest';
import { QueryTypes } from 'sequelize';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Database } from '../src/database/database';
import { DATABASE } from '../src/database/database.module';
import { AuthChallenge } from '../src/database/models/auth-challenge.model';
import { AuthSession } from '../src/database/models/auth-session.model';
import { UserPassword } from '../src/database/models/user-password.model';
import { User } from '../src/database/models/user.model';
import { DevOtpProvider } from '../src/modules/identity/otp/dev-otp.provider';
import { OTP_PROVIDER, type OtpProvider } from '../src/modules/identity/otp/otp-provider';
import { PASSWORD_MAX_ATTEMPTS } from '../src/modules/identity/password-auth.service';
import {
  MAX_RUNNING_HASHES,
  MAX_WAITING_HASHES,
  verifyPassword,
} from '../src/modules/identity/password-hash';
import { createTestApp } from './app';
import { envelope, UNAUTHENTICATED } from './support/envelopes';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SESSION_COOKIE =
  /^ba_session=([A-Za-z0-9_-]{43}); Path=\/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax$/;
const PASSWORD = 'correct horse battery';
const INVALID_CREDENTIALS = envelope({
  code: 'INVALID_CREDENTIALS',
  message: 'The email or password is not correct',
});
const EMAIL_TAKEN = envelope({
  code: 'EMAIL_TAKEN',
  message: 'An account with this email already exists',
});
const RATE_LIMITED = envelope({
  code: 'RATE_LIMITED',
  message: 'Too many requests. Try again later',
  retryable: true,
});

function setCookie(res: Response): string | undefined {
  const header = res.headers['set-cookie'] as unknown;
  return Array.isArray(header) ? (header as string[])[0] : undefined;
}

/** The new session as a Cookie header, checking every attribute it was set with. */
function sessionCookie(res: Response): string {
  const token = SESSION_COOKIE.exec(setCookie(res) ?? '')?.[1];
  if (!token) throw new Error('response did not set a session cookie');
  return `ba_session=${token}`;
}

describe('email and password sign-in', () => {
  let app: INestApplication<Server>;
  let provider: DevOtpProvider;
  const emails: string[] = [];
  const http = (): ReturnType<typeof request> => request(app.getHttpServer());

  function newEmail(): string {
    const email = `${randomUUID()}@example.test`;
    emails.push(email);
    return email;
  }
  const post = (action: string, body: object, cookie = ''): Promise<Response> =>
    http()
      .post(`/v1/auth/password/${action}`)
      .set('Cookie', cookie)
      .send(body)
      .then((res) => res);
  /** Asks for an emailed code, as "Forgot password?" does. */
  async function emailedCode(email: string): Promise<{ challengeId: string; code: string }> {
    const res = await http().post('/v1/auth/otp/start').send({ email }).expect(202);
    const code = provider.latestCodeFor(email);
    if (!code) throw new Error('no code sent');
    return { challengeId: (res.body as { challengeId: string }).challengeId, code };
  }
  const meStatus = async (cookie: string): Promise<number> =>
    (await http().get('/v1/me').set('Cookie', cookie)).status;

  beforeAll(async () => {
    app = await createTestApp();
    const otp = app.get<OtpProvider>(OTP_PROVIDER);
    if (!(otp instanceof DevOtpProvider))
      throw new Error('integration tests need OTP_PROVIDER=dev');
    provider = otp;
  });

  afterAll(async () => {
    await AuthChallenge.destroy({ where: { normalizedEmail: emails } });
    await User.destroy({ where: { normalizedEmail: emails } });
    await app.close();
  });

  it('creates an account that is signed in, keeps only a hash, and signs in again later', async () => {
    const email = newEmail();
    const created = await post('sign-up', {
      email: ` ${email.toUpperCase()} `,
      password: PASSWORD,
    });
    expect(created.status).toBe(201);
    const me = { id: expect.stringMatching(UUID), email, displayName: null, timezone: 'UTC' };
    expect(created.body).toStrictEqual(me);
    expect(created.headers['cache-control']).toBe('no-store');
    expect(await meStatus(sessionCookie(created))).toBe(200);

    const { id } = created.body as { id: string };
    const stored = await UserPassword.findByPk(id, { rejectOnEmpty: true });
    expect(stored.passwordHash).toMatch(/^scrypt\$/);
    expect(stored.passwordHash).not.toContain(PASSWORD);

    const again = await post('sign-in', { email, password: PASSWORD }, sessionCookie(created));
    expect(again.status).toBe(200);
    expect(again.body).toStrictEqual({ ...me, id });
    expect(again.headers['cache-control']).toBe('no-store');
    // The session changes on sign-in: the one presented is over.
    expect(await meStatus(sessionCookie(again))).toBe(200);
    const old = await http().get('/v1/me').set('Cookie', sessionCookie(created)).expect(401);
    expect(old.body).toStrictEqual(UNAUTHENTICATED);
  });

  it('answers a wrong password, an unknown email and an account without a password alike', async () => {
    const email = newEmail();
    await post('sign-up', { email, password: PASSWORD });
    const withoutPassword = newEmail();
    await User.create({ normalizedEmail: withoutPassword });
    for (const body of [
      { email, password: `${PASSWORD}!` },
      { email: `${randomUUID()}@example.test`, password: PASSWORD },
      { email: withoutPassword, password: PASSWORD },
    ]) {
      const res = await post('sign-in', body);
      expect(res.status).toBe(422);
      expect(res.body).toStrictEqual(INVALID_CREDENTIALS);
      expect(setCookie(res)).toBeUndefined();
    }
  });

  it('never puts a password on an existing account through sign-up', async () => {
    const taken = newEmail();
    await post('sign-up', { email: taken, password: PASSWORD });
    const withoutPassword = newEmail();
    const user = await User.create({ normalizedEmail: withoutPassword });
    for (const email of [taken, withoutPassword]) {
      const res = await post('sign-up', { email, password: 'another password' });
      expect(res.status).toBe(422);
      expect(res.body).toStrictEqual(EMAIL_TAKEN);
      expect(setCookie(res)).toBeUndefined();
    }
    expect(await UserPassword.count({ where: { userId: user.id } })).toBe(0);
    expect((await post('sign-in', { email: taken, password: PASSWORD })).status).toBe(200);
  });

  it('creates one account when two sign-ups for one email race', async () => {
    const email = newEmail();
    const results = await Promise.all(
      ['first password', 'second password'].map((password) => post('sign-up', { email, password })),
    );
    expect(results.map((res) => res.status).sort()).toStrictEqual([201, 422]);
    const user = await User.findOne({ where: { normalizedEmail: email }, rejectOnEmpty: true });
    expect(await AuthSession.count({ where: { userId: user.id } })).toBe(1);
  });

  it('refuses even the right password after ten wrong ones, until the window has passed', async () => {
    const email = newEmail();
    const { id: userId } = (await post('sign-up', { email, password: PASSWORD })).body as {
      id: string;
    };
    // Sent at once: guesses in parallel are counted too.
    const guesses = await Promise.all(
      Array.from({ length: PASSWORD_MAX_ATTEMPTS + 2 }, () =>
        post('sign-in', { email, password: 'a wrong guess' }),
      ),
    );
    expect(guesses.map((res) => res.status).sort()).toStrictEqual([
      ...Array.from({ length: PASSWORD_MAX_ATTEMPTS }, () => 422),
      429,
      429,
    ]);
    const refused = await post('sign-in', { email, password: PASSWORD });
    expect(refused.status).toBe(429);
    expect(refused.body).toStrictEqual(RATE_LIMITED);
    const retryAfter = Number(refused.headers['retry-after']);
    expect(retryAfter).toBeGreaterThan(14 * 60);
    expect(retryAfter).toBeLessThanOrEqual(15 * 60);

    await UserPassword.update(
      { attemptsSince: new Date(Date.now() - 15 * 60_000 - 1000) },
      { where: { userId } },
    );
    expect((await post('sign-in', { email, password: PASSWORD })).status).toBe(200);
    // Signing in starts the count again.
    expect((await UserPassword.findByPk(userId))?.failedAttempts).toBe(0);
  });

  it('does not count a try it was too busy to check', async () => {
    const email = newEmail();
    const { id } = (await post('sign-up', { email, password: PASSWORD })).body as { id: string };
    const flood = Array.from({ length: MAX_RUNNING_HASHES + MAX_WAITING_HASHES }, () =>
      verifyPassword('anything', null),
    );
    const refused = await post('sign-in', { email, password: PASSWORD });
    await Promise.all(flood);
    expect(refused.status).toBe(503);
    expect(refused.body).toStrictEqual(
      envelope({
        code: 'DEPENDENCY_UNAVAILABLE',
        message: 'A required service is temporarily unavailable',
        retryable: true,
      }),
    );
    expect((await UserPassword.findByPk(id))?.failedAttempts).toBe(0);
    expect((await post('sign-in', { email, password: PASSWORD })).status).toBe(200);
  }, 30_000);

  it('sets a new password with an emailed code: the old one and every session stop working', async () => {
    const email = newEmail();
    const elsewhere = sessionCookie(await post('sign-up', { email, password: PASSWORD }));
    const { id } = await User.findOne({ where: { normalizedEmail: email }, rejectOnEmpty: true });
    await UserPassword.update({ failedAttempts: PASSWORD_MAX_ATTEMPTS }, { where: { userId: id } });

    const password = 'a brand new password';
    const reset = await post('reset', { ...(await emailedCode(email)), password });
    expect(reset.status).toBe(200);
    expect(reset.body).toStrictEqual({
      id: expect.stringMatching(UUID),
      email,
      displayName: null,
      timezone: 'UTC',
    });
    expect(await meStatus(sessionCookie(reset))).toBe(200);
    expect(await meStatus(elsewhere)).toBe(401);
    // Being locked out by wrong guesses ends with the password they were made at.
    expect((await post('sign-in', { email, password: PASSWORD })).body).toStrictEqual(
      INVALID_CREDENTIALS,
    );
    expect((await post('sign-in', { email, password })).status).toBe(200);
  });

  it('lets a reset win over a sign-in with the old password at the same moment', async () => {
    const email = newEmail();
    await post('sign-up', { email, password: PASSWORD });
    const { id } = await User.findOne({ where: { normalizedEmail: email }, rejectOnEmpty: true });
    const code = await emailedCode(email);
    const db = app.get<Database>(DATABASE);

    // Holding the user row makes the reset, then the sign-in, wait: let go, they run head-on.
    const { reset, signIn } = await db.transaction(async (transaction) => {
      const [holder] = await db.query<{ pid: number }>(
        `SELECT pg_backend_pid() AS pid FROM "user" WHERE id = $1 FOR UPDATE`,
        { bind: [id], type: QueryTypes.SELECT, transaction },
      );
      const waiting = (count: number): Promise<void> =>
        vi.waitFor(
          async () => {
            const blocked = await db.query(
              `WITH RECURSIVE blocked(pid) AS (
                 SELECT $1::int
                 UNION
                 SELECT a.pid FROM pg_stat_activity a JOIN blocked b
                     ON b.pid = ANY (pg_blocking_pids(a.pid))
               ) SELECT pid FROM blocked WHERE pid <> $1::int`,
              // Outside this transaction, which would go on seeing the first list of backends.
              { bind: [holder?.pid], type: QueryTypes.SELECT, transaction: null },
            );
            expect(blocked).toHaveLength(count);
          },
          { timeout: 5_000 },
        );
      const pendingReset = post('reset', { ...code, password: 'a brand new password' });
      await waiting(1);
      const pendingSignIn = post('sign-in', { email, password: PASSWORD });
      await waiting(2);
      return { reset: () => pendingReset, signIn: () => pendingSignIn };
    });

    expect((await reset()).status).toBe(200);
    expect((await signIn()).body).toStrictEqual(INVALID_CREDENTIALS);
  }, 20_000);

  it('gives an account that signed in with codes its first password, keeping the account', async () => {
    const email = newEmail();
    const user = await User.create({ normalizedEmail: email, displayName: 'Reader' });
    const reset = await post('reset', { ...(await emailedCode(email)), password: PASSWORD });
    const me = { id: user.id, email, displayName: 'Reader', timezone: 'UTC' };
    expect(reset.body).toStrictEqual(me);
    expect((await post('sign-in', { email, password: PASSWORD })).body).toStrictEqual(me);
  });

  it('changes nothing without the right code', async () => {
    const email = newEmail();
    const cookie = sessionCookie(await post('sign-up', { email, password: PASSWORD }));
    const { challengeId, code } = await emailedCode(email);
    const wrong = code === '0000' ? '1111' : '0000';
    const res = await post('reset', { challengeId, code: wrong, password: 'a stolen account' });
    expect(res.status).toBe(422);
    expect(res.body).toStrictEqual(
      envelope({ code: 'OTP_INVALID', message: 'The code is not correct' }),
    );
    expect(setCookie(res)).toBeUndefined();
    expect(await meStatus(cookie)).toBe(200);
    expect((await post('sign-in', { email, password: PASSWORD })).status).toBe(200);
  });

  it('refuses a deleted account, whichever way it comes back', async () => {
    const email = newEmail();
    const { id } = (await post('sign-up', { email, password: PASSWORD })).body as { id: string };
    await User.update({ deletionRequestedAt: new Date() }, { where: { id } });
    const deleted = envelope({
      code: 'ACCOUNT_DELETED',
      message: 'This account was deleted and can no longer sign in',
    });
    const signIn = await post('sign-in', { email, password: PASSWORD });
    expect(signIn.status).toBe(422);
    expect(signIn.body).toStrictEqual(deleted);
    const reset = await post('reset', { ...(await emailedCode(email)), password: PASSWORD });
    expect(reset.status).toBe(422);
    expect(reset.body).toStrictEqual(deleted);
    expect((await post('sign-up', { email, password: PASSWORD })).body).toStrictEqual(EMAIL_TAKEN);
    expect(await AuthSession.count({ where: { userId: id, revokedAt: null } })).toBe(1);
  });

  it('rejects bad input with 400 VALIDATION, never echoing the password', async () => {
    const invalid = (fieldErrors: Record<string, string[]>): object =>
      envelope({ code: 'VALIDATION', message: 'Invalid request', fieldErrors });
    const short = await post('sign-up', { email: 'nope', password: 'sh0rt' });
    expect(short.status).toBe(400);
    expect(short.body).toStrictEqual(
      invalid({
        email: ['Enter a valid email address'],
        password: ['Use a password of at least 8 characters'],
      }),
    );
    const empty = await post('sign-in', { email: newEmail(), password: '' });
    expect(empty.status).toBe(400);
    expect(empty.body).toStrictEqual(invalid({ password: ['Enter your password'] }));
  });

  it.each(['sign-up', 'sign-in'])('refuses a form-encoded %s with 415', async (action) => {
    const res = await http()
      .post(`/v1/auth/password/${action}`)
      .type('form')
      .send({ email: newEmail(), password: PASSWORD })
      .expect(415);
    expect(setCookie(res)).toBeUndefined();
  });
});
