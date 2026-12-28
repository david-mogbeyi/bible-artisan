import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';
import { DATABASE } from '../src/database/database.module';
import type { Database } from '../src/database/database';
import { AccountDeletion } from '../src/database/models/account-deletion.model';
import { AuthChallenge } from '../src/database/models/auth-challenge.model';
import { AuthSession } from '../src/database/models/auth-session.model';
import { User } from '../src/database/models/user.model';
import {
  GOOGLE_CLIENT,
  type GoogleClient,
  type GoogleIdentity,
  GoogleSignInError,
} from '../src/modules/identity/google/google-client';
import {
  GoogleAuthService,
  GoogleRefusal,
} from '../src/modules/identity/google/google-auth.service';
import { SessionService } from '../src/modules/identity/session.service';
import { DevOtpProvider } from '../src/modules/identity/otp/dev-otp.provider';
import { OTP_PROVIDER } from '../src/modules/identity/otp/otp-provider';
import { createTestApp } from './app';
import { codeAt, fromBase32 } from './support/authenticator';
import { envelope, NOT_FOUND } from './support/envelopes';

const PASSWORD = 'correct horse battery';
const WEB = 'http://localhost:3000';
const INVALID_CREDENTIALS = envelope({
  code: 'INVALID_CREDENTIALS',
  message: 'The email or password is not correct',
});

/** Google with one user at a time, who is `now`. Checks the nonce, as the real client does. */
class FakeGoogle implements GoogleClient {
  now: GoogleIdentity = { subject: '', email: '', emailVerified: true };
  private readonly nonces = new Set<string>();

  authorizationUrl(state: string, nonce: string): string {
    this.nonces.add(nonce);
    return `https://google.test/auth?${new URLSearchParams({ state, nonce }).toString()}`;
  }
  identify(code: string, nonce: string): Promise<GoogleIdentity> {
    // A nonce that is not known is one this trip did not start with.
    if (code !== 'good' || !this.nonces.delete(nonce)) {
      return Promise.reject(new GoogleSignInError());
    }
    return Promise.resolve(this.now);
  }
}

interface Trip {
  state: string;
  cookie: string;
}

describe('Google sign-in', () => {
  const google = new FakeGoogle();
  let app: INestApplication<Server>;
  /** Closed last: the models belong to the app that was created last. */
  let without: INestApplication<Server> | undefined;
  const emails: string[] = [];
  const http = (): ReturnType<typeof request> => request(app.getHttpServer());

  const cookiesOf = (res: Response): string[] => [res.headers['set-cookie'] ?? []].flat();
  const sessionOf = (res: Response): string =>
    /ba_session=[^;]+/.exec(cookiesOf(res).join('\n'))?.[0] ?? '';
  const tripOf = (res: Response, url: string): Trip => ({
    state: new URL(url).searchParams.get('state') ?? '',
    cookie: /ba_google=[^;]+/.exec(cookiesOf(res).join('\n'))?.[0] ?? '',
  });
  const newEmail = (): string => {
    const email = `${randomUUID()}@example.test`;
    emails.push(email);
    return email;
  };
  const someone = (more: Partial<GoogleIdentity> = {}): GoogleIdentity => ({
    subject: randomUUID(),
    email: newEmail(),
    emailVerified: true,
    ...more,
  });

  async function start(next = '/'): Promise<Trip> {
    const res = await http().get('/v1/auth/google/start').query({ next }).expect(302);
    return tripOf(res, res.headers.location ?? '');
  }
  const comeBack = async (trip: Trip, session = '', query: object = {}): Promise<Response> =>
    http()
      .get('/v1/auth/google/callback')
      .query({ state: trip.state, code: 'good', ...query })
      .set('Cookie', [trip.cookie, session].filter(Boolean).join('; '));
  /** The whole trip as `identity`: where it ended, and the session it opened, if any. */
  async function visit(identity: GoogleIdentity): Promise<{ page: string; session: string }> {
    google.now = identity;
    const res = await comeBack(await start());
    expect(res.status).toBe(302);
    return { page: res.headers.location ?? '', session: sessionOf(res) };
  }
  const refusedWith = (problem: string): object => ({
    page: `${WEB}/sign-in?problem=${problem}&next=%2F`,
    session: '',
  });

  async function account({ confirmed = true } = {}): Promise<{
    id: string;
    email: string;
    session: string;
  }> {
    const email = newEmail();
    const res = await http()
      .post('/v1/auth/password/sign-up')
      .send({ email, password: PASSWORD })
      .expect(201);
    const { id } = res.body as { id: string };
    if (confirmed) await User.update({ authSubject: `test-${id}` }, { where: { id } });
    return { id, email, session: sessionOf(res) };
  }
  const startConnecting = async (session: string, password = PASSWORD): Promise<Response> =>
    http().post('/v1/me/google/start').set('Cookie', session).send({ password });
  /** Connects `identity` as the user of `session`: where the browser ended. */
  async function connect(
    session: string,
    identity: GoogleIdentity,
    returningAs = session,
  ): Promise<string> {
    const started = await startConnecting(session);
    expect(started.status).toBe(200);
    google.now = identity;
    const trip = tripOf(started, (started.body as { url: string }).url);
    return (await comeBack(trip, returningAs)).headers.location ?? '';
  }
  const connected = async (session: string): Promise<unknown> =>
    ((await http().get('/v1/me/security').set('Cookie', session)).body as { google: unknown })
      .google;
  const idOf = async (session: string): Promise<unknown> =>
    ((await http().get('/v1/me').set('Cookie', session)).body as { id?: string }).id;

  /** Chooses a new password with an emailed code, in the browser of `session`. */
  async function reset(email: string, session: string): Promise<Response> {
    await AuthChallenge.destroy({ where: { normalizedEmail: email } });
    const started = await http().post('/v1/auth/otp/start').send({ email }).expect(202);
    const { challengeId } = started.body as { challengeId: string };
    const code = app.get<DevOtpProvider>(OTP_PROVIDER).latestCodeFor(email);
    return http()
      .post('/v1/auth/password/reset')
      .set('Cookie', session)
      .send({ challengeId, code, password: 'a brand new password' })
      .expect(200);
  }

  beforeAll(async () => {
    app = await createTestApp(AppModule, {
      override: (builder) => builder.overrideProvider(GOOGLE_CLIENT).useValue(google),
    });
  });
  beforeEach(() => {
    google.now = someone();
  });
  afterAll(async () => {
    await AuthChallenge.destroy({ where: { normalizedEmail: emails } });
    await User.destroy({ where: { normalizedEmail: emails } });
    await app.close();
    await without?.close();
  });

  it('says that Google sign-in is offered', async () => {
    const res = await http().get('/v1/auth/options').expect(200);
    expect(res.body).toStrictEqual({ google: true });
  });

  it('makes an account the first time and signs in to the same one after that, whatever its email is by then', async () => {
    const reader = someone();
    google.now = reader;
    const trip = await start('/studies/42?tab=thread');
    const first = await comeBack(trip);
    expect(first.headers.location).toBe(`${WEB}/studies/42?tab=thread`);
    expect(first.headers['cache-control']).toBe('no-store');
    expect(cookiesOf(first)[0]).toBe(
      'ba_google=; Path=/v1/auth/google; Max-Age=0; HttpOnly; Secure; SameSite=Lax',
    );
    const me = await http().get('/v1/me').set('Cookie', sessionOf(first)).expect(200);
    expect(me.body).toStrictEqual({
      id: expect.any(String),
      email: reader.email,
      displayName: null,
      timezone: null,
    });
    const security = await http().get('/v1/me/security').set('Cookie', sessionOf(first));
    expect(security.body).toMatchObject({
      emailConfirmed: true,
      hasPassword: false,
      google: { available: true, connected: true },
    });

    const again = await visit({ ...reader, email: newEmail(), emailVerified: false });
    expect(again.page).toBe(`${WEB}/`);
    expect(await idOf(again.session)).toBe((me.body as { id: string }).id);
  });

  it('ties a trip to the browser with a cookie only the server can read', async () => {
    const res = await http().get('/v1/auth/google/start').expect(302);
    expect(cookiesOf(res)).toStrictEqual([
      expect.stringMatching(
        /^ba_google=v1\.[\w.-]+; Path=\/v1\/auth\/google; Max-Age=600; HttpOnly; Secure; SameSite=Lax$/,
      ),
    ]);
  });

  it('ends the session that was there before', async () => {
    const alice = await account();
    google.now = someone();
    const res = await comeBack(await start(), alice.session);
    expect(await idOf(alice.session)).toBeUndefined();
    expect(await idOf(sessionOf(res))).not.toBe(alice.id);
  });

  it('makes one account of two first visits at once', async () => {
    google.now = someone();
    const trips = [await start(), await start()];
    const sessions = (await Promise.all(trips.map((trip) => comeBack(trip)))).map(sessionOf);
    const [first, second] = await Promise.all(sessions.map(idOf));
    expect(first).toEqual(expect.any(String));
    expect(second).toBe(first);
  });

  it('never signs in to, or connects, an account that only has the same email', async () => {
    for (const confirmed of [true, false]) {
      const alice = await account({ confirmed });
      const visitor = someone({ email: alice.email });
      expect(await visit(visitor)).toStrictEqual(refusedWith('existing'));
      expect(await visit(visitor)).toStrictEqual(refusedWith('existing'));
      expect(await connected(alice.session)).toStrictEqual({ available: true, connected: false });
    }
  });

  it('makes no account for an email Google has not verified', async () => {
    const visitor = someone({ emailVerified: false });
    expect(await visit(visitor)).toStrictEqual(refusedWith('unverified'));
    expect(await User.count({ where: { normalizedEmail: visitor.email } })).toBe(0);
  });

  it('refuses a trip that this browser did not start, was changed, or was turned back', async () => {
    const mine = await start();
    const theirs = await start();
    const answers = [
      await comeBack({ ...theirs, cookie: '' }),
      await comeBack({ ...theirs, cookie: mine.cookie }),
      await comeBack({ ...mine, state: '' }),
      await comeBack(mine, '', { code: 'bad' }),
      await comeBack(mine, '', { code: ['good', 'good'] }),
    ];
    for (const res of answers) {
      expect([res.status, res.headers.location, sessionOf(res)]).toStrictEqual([
        302,
        `${WEB}/sign-in?problem=failed&next=%2F`,
        '',
      ]);
    }
    const cancelled = await http()
      .get('/v1/auth/google/callback')
      .query({ state: mine.state, error: 'access_denied' })
      .set('Cookie', mine.cookie);
    expect(cancelled.headers.location).toBe(`${WEB}/sign-in?problem=cancelled&next=%2F`);
    expect(await User.count({ where: { normalizedEmail: google.now.email } })).toBe(0);
  });

  it('only ever ends on a page of the web app', async () => {
    for (const next of ['https://evil.example/', '//evil.example/', '/\\evil.example']) {
      google.now = someone();
      const res = await comeBack(await start(next));
      expect(res.headers.location).toBe(`${WEB}/`);
    }
  });

  it('connects and disconnects Google for the signed-in user alone', async () => {
    const alice = await account();
    const bob = await account();
    const mine = someone();
    const wrong = await startConnecting(alice.session, 'wrong password');
    expect([wrong.status, wrong.body]).toStrictEqual([422, INVALID_CREDENTIALS]);

    // Bob came back to a trip that Alice started: neither account changes.
    expect(await connect(alice.session, mine, bob.session)).toBe(`${WEB}/settings?google=failed`);
    expect(await connect(alice.session, mine, '')).toBe(`${WEB}/settings?google=failed`);
    const none = { available: true, connected: false };
    expect([await connected(alice.session), await connected(bob.session)]).toStrictEqual([
      none,
      none,
    ]);

    expect(await connect(alice.session, mine)).toBe(`${WEB}/settings?google=connected`);
    expect(await connect(bob.session, mine)).toBe(`${WEB}/settings?google=taken`);
    expect(await connect(alice.session, someone())).toBe(`${WEB}/settings?google=failed`);
    expect([await connected(alice.session), await connected(bob.session)]).toStrictEqual([
      { available: true, connected: true },
      none,
    ]);
    expect(await idOf((await visit(mine)).session)).toBe(alice.id);

    const disconnect = async (session: string, password: string): Promise<Response> =>
      http().delete('/v1/me/google').set('Cookie', session).send({ password });
    const refused = await disconnect(alice.session, 'wrong password');
    expect([refused.status, refused.body]).toStrictEqual([422, INVALID_CREDENTIALS]);
    expect((await disconnect(bob.session, PASSWORD)).status).toBe(204);
    expect(await connected(alice.session)).toStrictEqual({ available: true, connected: true });
    const elsewhere = (await visit(mine)).session;
    expect((await disconnect(alice.session, PASSWORD)).status).toBe(204);
    expect([await idOf(alice.session), await idOf(elsewhere)]).toStrictEqual([alice.id, undefined]);
    expect(await connected(alice.session)).toStrictEqual(none);
    // Not Alice's any more, so it is a stranger again.
    expect(await idOf((await visit(mine)).session)).not.toBe(alice.id);
  });

  it('gives a Google account that two users connect at once to one of them', async () => {
    const users = [await account(), await account()];
    const mine = someone();
    google.now = mine;
    const trips = [];
    for (const { session } of users) {
      const started = await startConnecting(session);
      trips.push({ session, trip: tripOf(started, (started.body as { url: string }).url) });
    }
    const pages = await Promise.all(
      trips.map(async ({ trip, session }) => (await comeBack(trip, session)).headers.location),
    );
    expect(pages.sort()).toStrictEqual([
      `${WEB}/settings?google=connected`,
      `${WEB}/settings?google=taken`,
    ]);
  });

  it('does not let Google skip two-step sign-in', async () => {
    const alice = await account();
    const mine = someone();
    await connect(alice.session, mine);
    const started = await http()
      .post('/v1/me/two-step/start')
      .set('Cookie', alice.session)
      .send({ password: PASSWORD });
    const code = codeAt(fromBase32((started.body as { secret: string }).secret));
    await http().put('/v1/me/two-step').set('Cookie', alice.session).send({ code }).expect(200);
    expect(await visit(mine)).toStrictEqual(refusedWith('two-step'));
  });

  it('is not connected while two-step sign-in is on', async () => {
    const alice = await account();
    const started = await http()
      .post('/v1/me/two-step/start')
      .set('Cookie', alice.session)
      .send({ password: PASSWORD });
    const code = codeAt(fromBase32((started.body as { secret: string }).secret));
    await http().put('/v1/me/two-step').set('Cookie', alice.session).send({ code }).expect(200);
    expect(await connect(alice.session, someone())).toBe(`${WEB}/settings?google=two-step`);
    expect(await connected(alice.session)).toStrictEqual({ available: true, connected: false });
  });

  it('goes back to Settings when a signed-in user took too long, leaving another trip alone', async () => {
    const alice = await account();
    const lost = await comeBack({ ...(await start()), cookie: '' }, alice.session);
    expect(lost.headers.location).toBe(`${WEB}/settings?google=failed`);
    expect(cookiesOf(lost)).toStrictEqual([]);
  });

  it('does not connect for a session that ended while the browser was on its way', async () => {
    const alice = await account();
    const { id: sessionId } = await AuthSession.findOne({
      where: { userId: alice.id },
      rejectOnEmpty: true,
    });
    let connecting: Promise<unknown> = Promise.resolve();
    // As a password reset does: the account's row first, then its sessions.
    await app.get<Database>(DATABASE).transaction(async (transaction) => {
      await User.findByPk(alice.id, { transaction, lock: transaction.LOCK.UPDATE });
      connecting = app
        .get(GoogleAuthService)
        .connect({ userId: alice.id, sessionId }, someone())
        .catch((error: unknown) => error);
      await new Promise((resolve) => setTimeout(resolve, 200));
      await app.get(SessionService).revokeAll(alice.id, transaction);
    });
    expect(await connecting).toEqual(new GoogleRefusal('failed'));
    expect((await User.findByPk(alice.id))?.googleSubject).toBeNull();
  });

  it('refuses an account that is being deleted', async () => {
    const alice = await account();
    const mine = someone();
    await connect(alice.session, mine);
    await User.update({ deletionRequestedAt: new Date() }, { where: { id: alice.id } });
    expect(await visit(mine)).toStrictEqual(refusedWith('deleted'));
    expect(await visit(someone({ email: alice.email }))).toStrictEqual(refusedWith('deleted'));
    // As when a backup brings a deleted account back: only the record of the deletion tells.
    await User.update({ deletionRequestedAt: null }, { where: { id: alice.id } });
    await AccountDeletion.create({ userId: alice.id, requestedAt: new Date() });
    expect(await visit(mine)).toStrictEqual(refusedWith('deleted'));
    await AccountDeletion.destroy({ where: { userId: alice.id } });
  });

  it('disconnects Google when a new password replaces an old one, wherever it is chosen', async () => {
    const off = { available: true, connected: false };
    // On the owner's own signed-in device too: the stranger knew the old password.
    for (const signedIn of [true, false]) {
      const alice = await account({ confirmed: false });
      const stranger = someone();
      await connect(alice.session, stranger);
      const res = await reset(alice.email, signedIn ? alice.session : '');
      expect(await connected(sessionOf(res))).toStrictEqual(off);
      expect(await idOf((await visit(stranger)).session)).not.toBe(alice.id);
    }
  });

  it('ends a session that Google was opening while a new password was chosen', async () => {
    const alice = await account();
    const stranger = someone();
    await connect(alice.session, stranger);
    const sessions = app.get(SessionService);
    let resetting: ReturnType<typeof reset> | undefined;
    // As `GoogleAuthService.signIn` does: the account's row first, then a session for it.
    const { token } = await app.get<Database>(DATABASE).transaction(async (transaction) => {
      await User.findOne({
        where: { googleSubject: stranger.subject },
        transaction,
        lock: transaction.LOCK.KEY_SHARE,
      });
      resetting = reset(alice.email, '');
      await new Promise((resolve) => setTimeout(resolve, 1000));
      return sessions.create(alice.id, transaction, new Date(), 'a new device');
    });
    await resetting;
    expect(await sessions.resolve(token)).toBeNull();
  });

  it('keeps Google when its own user chooses a first password, and only when signed in', async () => {
    for (const signedIn of [true, false]) {
      const reader = someone();
      const { session } = await visit(reader);
      const res = await reset(reader.email, signedIn ? session : '');
      expect(await connected(sessionOf(res))).toStrictEqual({
        available: true,
        connected: signedIn,
      });
    }
  });

  it('is a 404, and not offered, when it is not set up', async () => {
    without = await createTestApp(AppModule, {
      override: (builder) => builder.overrideProvider(GOOGLE_CLIENT).useValue(null),
    });
    const alone = request(without.getHttpServer());
    const signedUp = await alone
      .post('/v1/auth/password/sign-up')
      .send({ email: newEmail(), password: PASSWORD });
    expect((await alone.get('/v1/auth/options')).body).toStrictEqual({ google: false });
    for (const res of [
      await alone.get('/v1/auth/google/start'),
      await alone.get('/v1/auth/google/callback'),
      await alone
        .post('/v1/me/google/start')
        .set('Cookie', sessionOf(signedUp))
        .send({ password: PASSWORD }),
    ]) {
      expect([res.status, res.body]).toStrictEqual([404, NOT_FOUND]);
    }
  });
});
