import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';
import { ENV } from '../src/config/config.module';
import { loadEnv } from '../src/config/env';
import { AuthChallenge } from '../src/database/models/auth-challenge.model';
import { UserRecoveryCode } from '../src/database/models/user-recovery-code.model';
import { UserTwoStep } from '../src/database/models/user-two-step.model';
import { UserPassword } from '../src/database/models/user-password.model';
import { User } from '../src/database/models/user.model';
import { TWO_STEP_MAX_ATTEMPTS } from '../src/modules/identity/two-step/two-step.service';
import { createTestApp } from './app';
import { codeAt, fromBase32 } from './support/authenticator';
import { envelope, UNAUTHENTICATED } from './support/envelopes';

const PASSWORD = 'correct horse battery';
const NEW_PASSWORD = 'a brand new password';
const RECOVERY_CODE = /^[a-z2-7]{4}-[a-z2-7]{4}-[a-z2-7]{4}$/;
const refusal = (code: string, message: string): object => envelope({ code, message });
const INVALID_CREDENTIALS = refusal('INVALID_CREDENTIALS', 'The email or password is not correct');
const REQUIRED = refusal('TWO_STEP_REQUIRED', 'Enter a code from your authenticator app');
const INVALID = refusal('TWO_STEP_INVALID', 'The code is not correct or was already used');
const NOT_STARTED = refusal('TWO_STEP_NOT_STARTED', 'Two-step sign-in is not set up');
const ALREADY_ON = refusal('TWO_STEP_ALREADY_ON', 'Two-step sign-in is already on');

interface Account {
  id: string;
  email: string;
  cookie: string;
}
interface Protected extends Account {
  secret: Buffer;
  recoveryCodes: string[];
}

describe('two-step sign-in', () => {
  let app: INestApplication<Server>;
  /** Closed last: the models belong to the app that was created last. */
  let keyless: INestApplication<Server> | undefined;
  const emails: string[] = [];
  const http = (): ReturnType<typeof request> => request(app.getHttpServer());

  const cookieOf = (res: Response): string =>
    /^ba_session=[^;]+/.exec(String(res.headers['set-cookie']))?.[0] ?? '';
  const call = async (
    method: 'get' | 'post' | 'put' | 'delete',
    path: string,
    cookie: string,
    body: object = {},
  ): Promise<Response> => http()[method](path).set('Cookie', cookie).send(body);
  const signIn = async (email: string, password: string, code?: string): Promise<Response> =>
    http().post('/v1/auth/password/sign-in').send({ email, password, code });
  const twoStep = async (cookie: string): Promise<unknown> =>
    ((await call('get', '/v1/me/security', cookie)).body as { twoStep: unknown }).twoStep;

  async function account({ confirmed = true } = {}): Promise<Account> {
    const email = `${randomUUID()}@example.test`;
    emails.push(email);
    const res = await http()
      .post('/v1/auth/password/sign-up')
      .send({ email, password: PASSWORD })
      .expect(201);
    const { id } = res.body as { id: string };
    if (confirmed) await User.update({ authSubject: `test-${id}` }, { where: { id } });
    return { id, email, cookie: cookieOf(res) };
  }
  async function setUp(owner: Account): Promise<Buffer> {
    const res = await call('post', '/v1/me/two-step/start', owner.cookie, { password: PASSWORD });
    expect(res.status).toBe(200);
    return fromBase32((res.body as { secret: string }).secret);
  }
  async function protectedAccount(): Promise<Protected> {
    const owner = await account();
    const secret = await setUp(owner);
    const res = await call('put', '/v1/me/two-step', owner.cookie, { code: codeAt(secret) });
    expect(res.status).toBe(200);
    const { recoveryCodes } = res.body as { recoveryCodes: string[] };
    return { ...owner, secret, recoveryCodes };
  }
  /** A code that is right now and has not been used, whatever the test used before. */
  async function freshCode(owner: Protected): Promise<string> {
    await UserTwoStep.update({ lastUsedStep: 0 }, { where: { userId: owner.id } });
    return codeAt(owner.secret);
  }
  const wrongCode = (secret: Buffer): string => {
    const right = [-2, -1, 0, 1, 2].map((drift) => codeAt(secret, drift));
    return ['000000', '111111', '222222', '333333', '444444', '555555'].find(
      (code) => !right.includes(code),
    ) as string;
  };

  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await AuthChallenge.destroy({ where: { normalizedEmail: emails } });
    await User.destroy({ where: { normalizedEmail: emails } });
    await app.close();
    await keyless?.close();
  });

  it('sets up, uses and turns off two-step sign-in for the signed-in user alone', async () => {
    const alice = await account();
    const bob = await account();
    const off = { available: true, enabled: false, recoveryCodesLeft: 0 };
    expect(await twoStep(alice.cookie)).toStrictEqual(off);

    const started = await call('post', '/v1/me/two-step/start', alice.cookie, {
      password: PASSWORD,
    });
    expect(started.headers['cache-control']).toBe('no-store');
    const { secret: typed } = started.body as { secret: string };
    expect(started.body).toStrictEqual({
      secret: expect.stringMatching(/^[A-Z2-7]{32}$/),
      uri: `otpauth://totp/Bible%20Artisan:${encodeURIComponent(alice.email)}?secret=${typed}&issuer=Bible%20Artisan`,
    });
    const secret = fromBase32(typed);
    const stored = await UserTwoStep.findByPk(alice.id, { rejectOnEmpty: true });
    expect(stored.secretSealed).not.toContain(typed);
    // Nothing is asked for until a code shows the app was set up.
    await signIn(alice.email, PASSWORD).then((res) => expect(res.status).toBe(200));
    const bad = await call('put', '/v1/me/two-step', alice.cookie, { code: wrongCode(secret) });
    expect([bad.status, bad.body]).toStrictEqual([422, INVALID]);
    // Alice's code sets nothing up for Bob.
    const bobs = await call('put', '/v1/me/two-step', bob.cookie, { code: codeAt(secret) });
    expect([bobs.status, bobs.body]).toStrictEqual([422, NOT_STARTED]);

    const on = await call('put', '/v1/me/two-step', alice.cookie, { code: codeAt(secret) });
    expect(on.headers['cache-control']).toBe('no-store');
    expect(on.body).toStrictEqual({
      recoveryCodes: Array<unknown>(10).fill(expect.stringMatching(RECOVERY_CODE)),
    });
    const { recoveryCodes } = on.body as { recoveryCodes: string[] };
    expect(await twoStep(alice.cookie)).toStrictEqual({
      available: true,
      enabled: true,
      recoveryCodesLeft: 10,
    });
    const again = await call('post', '/v1/me/two-step/start', alice.cookie, { password: PASSWORD });
    expect([again.status, again.body]).toStrictEqual([422, ALREADY_ON]);

    const refused = await signIn(alice.email, PASSWORD);
    expect([refused.status, refused.body, refused.headers['set-cookie']]).toStrictEqual([
      422,
      REQUIRED,
      undefined,
    ]);
    const entered = await signIn(alice.email, PASSWORD, codeAt(secret, 1));
    expect(entered.body).toStrictEqual({
      id: alice.id,
      email: alice.email,
      displayName: null,
      timezone: null,
    });

    // Bob is not asked, and can touch nothing of Alice's.
    expect((await signIn(bob.email, PASSWORD)).status).toBe(200);
    expect(await twoStep(bob.cookie)).toStrictEqual(off);
    const proof = { password: PASSWORD, code: recoveryCodes[0] };
    for (const res of [
      await call('delete', '/v1/me/two-step', bob.cookie, proof),
      await call('post', '/v1/me/two-step/recovery-codes', bob.cookie, proof),
    ]) {
      expect([res.status, res.body]).toStrictEqual([422, NOT_STARTED]);
    }
    expect(await twoStep(alice.cookie)).toMatchObject({ enabled: true, recoveryCodesLeft: 10 });

    expect((await call('delete', '/v1/me/two-step', alice.cookie, proof)).status).toBe(204);
    expect(await twoStep(alice.cookie)).toStrictEqual(off);
    expect((await signIn(alice.email, PASSWORD)).status).toBe(200);
  });

  it('needs a session, the password and, once on, a code', async () => {
    const alice = await protectedAccount();
    const calls = [
      ['post', '/v1/me/two-step/start', { password: 'wrong' }],
      ['delete', '/v1/me/two-step', { password: 'wrong', code: await freshCode(alice) }],
      ['post', '/v1/me/two-step/recovery-codes', { password: 'wrong', code: '123456' }],
    ] as const;
    for (const [method, path, body] of calls) {
      const wrong = await call(method, path, alice.cookie, body);
      expect([wrong.status, wrong.body]).toStrictEqual([422, INVALID_CREDENTIALS]);
      const nobody = await http()[method](path).send(body);
      expect([nobody.status, nobody.body]).toStrictEqual([401, UNAUTHENTICATED]);
    }
    const nobody = await http().put('/v1/me/two-step').send({ code: '123456' });
    expect([nobody.status, nobody.body]).toStrictEqual([401, UNAUTHENTICATED]);
    const proof = { password: PASSWORD, code: wrongCode(alice.secret) };
    for (const wrong of [
      await call('delete', '/v1/me/two-step', alice.cookie, proof),
      await call('post', '/v1/me/two-step/recovery-codes', alice.cookie, proof),
    ]) {
      expect([wrong.status, wrong.body]).toStrictEqual([422, INVALID]);
    }
    expect(await twoStep(alice.cookie)).toMatchObject({ enabled: true, recoveryCodesLeft: 10 });
  });

  it('is only for a confirmed email, so an emailed code always gives an account back', async () => {
    const stranger = await account({ confirmed: false });
    const res = await call('post', '/v1/me/two-step/start', stranger.cookie, {
      password: PASSWORD,
    });
    expect([res.status, res.body]).toStrictEqual([
      422,
      refusal('EMAIL_NOT_CONFIRMED', 'Confirm your email first'),
    ]);
    expect(await UserTwoStep.count({ where: { userId: stranger.id } })).toBe(0);
  });

  it('says that a code is needed only to someone with the right password', async () => {
    const alice = await protectedAccount();
    const res = await signIn(alice.email, 'wrong', await freshCode(alice));
    expect([res.status, res.body]).toStrictEqual([422, INVALID_CREDENTIALS]);
  });

  it('takes a code from the app only once, however many ask at the same time', async () => {
    const alice = await protectedAccount();
    // The code that turned it on is used already.
    expect((await signIn(alice.email, PASSWORD, codeAt(alice.secret, -1))).body).toStrictEqual(
      INVALID,
    );
    const code = await freshCode(alice);
    const spaced = `${code.slice(0, 3)} ${code.slice(3)}`;
    const both = await Promise.all([
      signIn(alice.email, PASSWORD, spaced),
      signIn(alice.email, PASSWORD, code),
    ]);
    expect(both.map((res) => res.status).sort()).toStrictEqual([200, 422]);
    expect((await signIn(alice.email, PASSWORD, code)).body).toStrictEqual(INVALID);
  });

  it('takes each recovery code once, and none of the old ones after replacing them', async () => {
    const alice = await protectedAccount();
    const [first = '', second = ''] = alice.recoveryCodes;
    const both = await Promise.all([
      signIn(alice.email, PASSWORD, first),
      signIn(alice.email, PASSWORD, first.replaceAll('-', ' ').toUpperCase()),
    ]);
    expect(both.map((res) => res.status).sort()).toStrictEqual([200, 422]);
    expect(await twoStep(alice.cookie)).toMatchObject({ recoveryCodesLeft: 9 });

    const renewed = await call('post', '/v1/me/two-step/recovery-codes', alice.cookie, {
      password: PASSWORD,
      code: await freshCode(alice),
    });
    const { recoveryCodes } = renewed.body as { recoveryCodes: string[] };
    expect(renewed.body).toStrictEqual({
      recoveryCodes: Array<unknown>(10).fill(expect.stringMatching(RECOVERY_CODE)),
    });
    expect((await signIn(alice.email, PASSWORD, second)).body).toStrictEqual(INVALID);
    expect((await signIn(alice.email, PASSWORD, recoveryCodes[0])).status).toBe(200);
    const hashes = await UserRecoveryCode.findAll({ where: { userId: alice.id } });
    expect(JSON.stringify(hashes)).not.toContain(recoveryCodes[1]);
  });

  it('stops guessing after a few codes, and the right password does not clear the count', async () => {
    const alice = await protectedAccount();
    const wrong = wrongCode(alice.secret);
    const guess = async (): Promise<number> => (await signIn(alice.email, PASSWORD, wrong)).status;
    expect(await Promise.all([guess(), guess(), guess()])).toStrictEqual([422, 422, 422]);
    // Each of these gets the password right, and would clear a count they shared.
    await signIn(alice.email, PASSWORD);
    await call('put', '/v1/me/password', alice.cookie, {
      currentPassword: PASSWORD,
      newPassword: PASSWORD,
    });
    for (let tries = 3; tries < TWO_STEP_MAX_ATTEMPTS; tries += 1) expect(await guess()).toBe(422);
    const limited = await signIn(alice.email, PASSWORD, await freshCode(alice));
    expect(limited.status).toBe(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(60);
    // A recovery code is no way round it, nor is turning it off from a signed-in device.
    const recovery = { password: PASSWORD, code: alice.recoveryCodes[0] };
    expect((await signIn(alice.email, PASSWORD, recovery.code)).status).toBe(429);
    expect((await call('delete', '/v1/me/two-step', alice.cookie, recovery)).status).toBe(429);

    await UserTwoStep.update(
      { attemptsSince: new Date(Date.now() - 16 * 60 * 1000) },
      { where: { userId: alice.id } },
    );
    expect((await signIn(alice.email, PASSWORD, await freshCode(alice))).status).toBe(200);
  });

  it('limits the tries at turning it on too', async () => {
    const alice = await account();
    const secret = await setUp(alice);
    const enable = (code: string) => call('put', '/v1/me/two-step', alice.cookie, { code });
    for (let tries = 0; tries < TWO_STEP_MAX_ATTEMPTS; tries += 1) {
      expect((await enable(wrongCode(secret))).status).toBe(422);
    }
    expect((await enable(codeAt(secret))).status).toBe(429);
  });

  it('signs out every other device when it is turned on, one that is signing in then included', async () => {
    const alice = await account();
    const elsewhere = cookieOf(await signIn(alice.email, PASSWORD));
    const secret = await setUp(alice);
    const [on, ...signIns] = await Promise.all([
      call('put', '/v1/me/two-step', alice.cookie, { code: codeAt(secret) }),
      ...Array.from({ length: 4 }, () => signIn(alice.email, PASSWORD)),
    ]);
    expect(on.status).toBe(200);
    expect((await call('get', '/v1/me', alice.cookie)).status).toBe(200);
    for (const cookie of [elsewhere, ...signIns.map(cookieOf).filter(Boolean)]) {
      expect((await call('get', '/v1/me', cookie)).body).toStrictEqual(UNAUTHENTICATED);
    }
  });

  it('does not let an emailed code skip the second step', async () => {
    const alice = await protectedAccount();
    const reset = async (cookie: string, password: string): Promise<Response> => {
      await AuthChallenge.destroy({ where: { normalizedEmail: alice.email } });
      const started = await http().post('/v1/auth/otp/start').send({ email: alice.email });
      const { challengeId } = started.body as { challengeId: string };
      return call('post', '/v1/auth/password/reset', cookie, {
        challengeId,
        code: '0000',
        password,
      });
    };
    // On a device of the account that is signed in, it stays signed in.
    const inside = await reset(alice.cookie, NEW_PASSWORD);
    expect([inside.status, cookieOf(inside)]).toStrictEqual([
      200,
      expect.stringContaining('ba_session='),
    ]);
    // Another account's session, or none, is not that.
    const bob = await account();
    for (const cookie of [bob.cookie, '']) {
      const outside = await reset(cookie, PASSWORD);
      expect([outside.status, outside.headers['set-cookie']]).toStrictEqual([204, undefined]);
    }
    const ended = await call('get', '/v1/me', cookieOf(inside));
    expect(ended.body).toStrictEqual(UNAUTHENTICATED);
    expect((await signIn(alice.email, PASSWORD)).body).toStrictEqual(REQUIRED);
    expect((await signIn(alice.email, PASSWORD, await freshCode(alice))).status).toBe(200);
  });

  it('is not offered without a key, but recovery codes still work', async () => {
    const alice = await protectedAccount();
    const env = {
      ...loadEnv(),
      NODE_ENV: 'production' as const,
      OTP_PROVIDER: 'stytch' as const,
      STYTCH_PROJECT_ID: 'unused',
      STYTCH_SECRET: 'unused',
      CURSOR_SECRET: Buffer.alloc(32),
      CORS_ALLOWED_ORIGINS: ['https://app.example.test'],
      TWO_STEP_KEY: undefined,
    };
    const server = await createTestApp(AppModule, {
      override: (builder) => builder.overrideProvider(ENV).useValue(env),
    });
    keyless = server;
    const enter = async (code: string | undefined): Promise<number> =>
      (
        await request(server.getHttpServer())
          .post('/v1/auth/password/sign-in')
          .send({ email: alice.email, password: PASSWORD, code })
      ).status;
    // Tries that could not be checked don't count against the recovery code.
    for (let tries = 0; tries <= TWO_STEP_MAX_ATTEMPTS; tries += 1) {
      await UserPassword.update({ failedAttempts: 0 }, { where: { userId: alice.id } });
      expect(await enter(await freshCode(alice))).toBe(503);
    }
    expect(await enter(undefined)).toBe(422);
    expect(await enter(alice.recoveryCodes[0])).toBe(200);
  });
});
