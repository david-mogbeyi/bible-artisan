import type { Server } from 'node:http';
import { randomInt, randomUUID } from 'node:crypto';
import { inspect } from 'node:util';
import { type INestApplication, Module } from '@nestjs/common';
import {
  CORRELATION_ID_HEADER,
  type PublicationMutationResponse,
  type PublicationPreview,
  STUDY_START_REQUIRED,
} from '@bible-artisan/contracts';
import request, { type Response, type Test } from 'supertest';
import { Op } from 'sequelize';
import { afterAll, beforeAll, describe, expect, it, type MockInstance, vi } from 'vitest';
import { DATABASE } from '../src/database/database.module';
import type { Database } from '../src/database/database';
import { AuthChallenge } from '../src/database/models/auth-challenge.model';
import { BibleBook } from '../src/database/models/bible-book.model';
import { BibleEdition } from '../src/database/models/bible-edition.model';
import { BibleVerse } from '../src/database/models/bible-verse.model';
import { Study } from '../src/database/models/study.model';
import { OperationalRequestMetric } from '../src/database/models/operational-request-metric.model';
import { User } from '../src/database/models/user.model';
import { DevOtpProvider } from '../src/modules/identity/otp/dev-otp.provider';
import { GOOGLE_CLIENT, HttpGoogleClient } from '../src/modules/identity/google/google-client';
import { OTP_PROVIDER, type OtpProvider } from '../src/modules/identity/otp/otp-provider';
import { SessionService } from '../src/modules/identity/session.service';
import type {
  AiOperationalStats,
  AiOperationsService,
} from '../src/modules/ai/ai-operations.service';
import { createAppLogger } from '../src/modules/observability/logger';
import { OperationalAlertsService } from '../src/modules/observability/operational-alerts.service';
import { RequestMetricsFlusher } from '../src/modules/observability/request-metrics-flusher.service';
import { createTestApp } from './app';
import { codeAt, fromBase32 } from './support/authenticator';
import { envelope, NOT_FOUND, UNAUTHENTICATED } from './support/envelopes';
import { MutationProbeModule } from './support/mutation-probe';
import { OwnerIsolationProbeModule } from './support/owner-isolation-probe';

/** The real AppModule plus the test-only private study routes (path params, mutations). */
@Module({ imports: [OwnerIsolationProbeModule, MutationProbeModule] })
class LogProbeModule {}

/** Every key an access line or error line may carry: the logger's own plus the allowlist. */
const LOGGER_KEYS = ['level', 'pid', 'timestamp', 'message', 'context'];
const ACCESS_KEYS = new Set([
  ...LOGGER_KEYS,
  'method',
  'route',
  'status',
  'durationMs',
  'correlationId',
  'aborted',
]);
const ERROR_KEYS = new Set([...LOGGER_KEYS, 'code', 'status', 'correlationId', 'errorType']);

type LogEntry = Record<string, unknown>;

interface ExpectedError {
  errorType: string;
  /** The whole error envelope the client gets, minus its correlation ID (the request's). */
  body: Record<string, unknown>;
}

/**
 * NFR-PRIV-001 (BIB-13). Boots the app with the PRODUCTION logger (JSON, every level enabled) and
 * captures everything the process writes (stdout, stderr, and console.* in case anything bypasses
 * the logger). Requests carry unique sentinel strings in every channel a client controls: path,
 * path params, query string, headers (custom, User-Agent, Referer, Origin, a non-UUID
 * x-correlation-id, a non-UUID Idempotency-Key), cookies, and JSON or raw bodies. Real secrets
 * the flow produces (OTP code, session token, email, study ID, a valid Idempotency-Key) are
 * tracked the same way. No sentinel may appear anywhere in the output, on success or error
 * paths, for matched routes, unmatched routes, and requests refused before routing. Each request
 * must also produce exactly one access line with exactly the expected allowlisted fields, so the
 * test cannot pass by logging nothing.
 */
describe('content-redacted operational logs', () => {
  let app: INestApplication<Server>;
  let otp: DevOtpProvider;
  let cookie: string;
  let studyId: string;
  const userIds: string[] = [];
  const otpEmails: string[] = [];
  const captured: string[] = [];
  const sentinels: string[] = [];
  /** The sentinels a client sent (as opposed to real secrets the flow returns to their owner). */
  const inputs: string[] = [];
  const spies: MockInstance[] = [];

  /** The real client, with an answer of Google's that it has to refuse. */
  let googleAnswer = '';
  const google = new HttpGoogleClient(
    { clientId: 'client', clientSecret: 'google-secret', redirectUri: 'https://api.example.test' },
    () => Promise.resolve(new globalThis.Response(googleAnswer)),
  );

  /** A unique private string; registered so the leak check looks for it. */
  const secret = (label: string): string => {
    const value = track(`SENTINEL-${label}-${randomUUID()}`);
    inputs.push(value);
    return value;
  };
  function track(value: string): string {
    sentinels.push(value);
    return value;
  }

  const http = (): ReturnType<typeof request> => request(app.getHttpServer());

  /** Adds private content to the query string and every header channel of a request. */
  function withPrivateChannels(req: Test, sessionCookie?: string): Test {
    return req
      .set('X-Private-Note', secret('header'))
      .set('User-Agent', secret('user-agent'))
      .set('Referer', `https://example.test/${secret('referer')}`)
      .set('x-correlation-id', secret('correlation'))
      .set('Cookie', `ba_session=${sessionCookie ?? secret('cookie')}; theme=${secret('cookie')}`);
  }

  /** A query string full of private search-like content. */
  const query = (): string =>
    `?q=${secret('query')}&ref=Romans+9%3A1&note=${encodeURIComponent(secret('query-note'))}`;

  /** The structured JSON lines the process wrote. Every captured line must be JSON. */
  function entries(): LogEntry[] {
    return captured
      .join('')
      .split('\n')
      .filter((line) => line.trim() !== '')
      .map((line) => JSON.parse(line) as LogEntry);
  }

  /** Sentinels found in the output. Digit-only secrets ignore the logger's numeric fields. */
  function leaks(): string[] {
    const output = captured
      .join('')
      .replace(/"(timestamp|pid|durationMs|status)":[\d.]+/g, '')
      .toLowerCase();
    return sentinels.filter((value) => output.includes(value.toLowerCase()));
  }

  /**
   * Sentinels a response body echoes. An error body may echo none at all; a success body may
   * return the owner's own data (their email, a study ID) but never anything the client sent.
   */
  function echoed(res: Response): string[] {
    const body = res.text.toLowerCase();
    return (res.status >= 400 ? sentinels : inputs).filter((value) =>
      body.includes(value.toLowerCase()),
    );
  }

  /** Waits for, then returns, the lines logged for one request (by its correlation ID). */
  async function linesFor(res: Response): Promise<{ access: LogEntry; errors: LogEntry[] }> {
    const correlationId = res.headers[CORRELATION_ID_HEADER.toLowerCase()] as string;
    expect(correlationId).toMatch(/^[0-9a-f-]{36}$/);
    return linesForId(correlationId);
  }

  function linesForId(
    correlationId: string,
    timeout = 1000,
  ): Promise<{ access: LogEntry; errors: LogEntry[] }> {
    return vi.waitFor(
      () => {
        const mine = entries().filter((entry) => entry.correlationId === correlationId);
        const access = mine.filter((entry) => entry.message === 'http_request');
        if (access.length !== 1) throw new Error(`expected 1 access line, got ${access.length}`);
        return { access: access[0] as LogEntry, errors: mine.filter((e) => e !== access[0]) };
      },
      { timeout },
    );
  }

  /** Asserts the request's whole log output: one access line, and an error line iff expected. */
  async function expectLogged(
    res: Response,
    access: { method: string; route: string; status: number },
    error?: ExpectedError,
  ): Promise<void> {
    expect(res.status).toBe(access.status);
    const correlationId = res.headers[CORRELATION_ID_HEADER.toLowerCase()];
    const lines = await linesFor(res);
    expect(lines.access).toStrictEqual({
      level: 'log',
      pid: expect.any(Number),
      timestamp: expect.any(Number),
      message: 'http_request',
      context: 'HttpRequest',
      ...access,
      durationMs: expect.any(Number),
      correlationId,
    });
    expect(lines.errors).toStrictEqual(
      error
        ? [
            {
              level: access.status >= 500 ? 'error' : 'warn',
              pid: expect.any(Number),
              timestamp: expect.any(Number),
              message: 'http_error',
              context: 'AllExceptionsFilter',
              code: error.body.code,
              status: access.status,
              correlationId,
              errorType: error.errorType,
            },
          ]
        : [],
    );
    if (error) expect(res.body).toStrictEqual({ ...error.body, correlationId });
    expect(echoed(res)).toStrictEqual([]);
    expect(leaks()).toStrictEqual([]);
  }

  beforeAll(async () => {
    const capture = (chunk: unknown): boolean => {
      captured.push(
        typeof chunk === 'string' ? chunk : Buffer.from(chunk as Uint8Array).toString(),
      );
      return true;
    };
    spies.push(
      vi.spyOn(process.stdout, 'write').mockImplementation(capture),
      vi.spyOn(process.stderr, 'write').mockImplementation(capture),
    );
    for (const method of ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const) {
      spies.push(
        vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
          captured.push(`${JSON.stringify({ console: args.map((a) => inspect(a)).join(' ') })}\n`);
        }),
      );
    }

    app = await createTestApp(LogProbeModule, {
      logger: createAppLogger({ NODE_ENV: 'production', LOG_LEVEL: 'verbose' }),
      override: (builder) => builder.overrideProvider(GOOGLE_CLIENT).useValue(google),
    });
    const provider = app.get<OtpProvider>(OTP_PROVIDER);
    if (!(provider instanceof DevOtpProvider)) throw new Error('tests need OTP_PROVIDER=dev');
    otp = provider;

    const user = await User.create({ normalizedEmail: track(`${randomUUID()}@example.test`) });
    userIds.push(user.id);
    const db = app.get<Database>(DATABASE);
    const { token } = await db.transaction((transaction) =>
      app.get(SessionService).create(user.id, transaction),
    );
    cookie = track(token);
    studyId = track((await Study.create({ ownerId: user.id, title: secret('study-title') })).id);
  });

  afterAll(async () => {
    const otpUsers = await User.findAll({ where: { normalizedEmail: otpEmails } });
    userIds.push(...otpUsers.map((user) => user.id));
    // Deleting a user cascades to their sessions, receipts, studies and every study row (BIB-19).
    await AuthChallenge.destroy({ where: { normalizedEmail: otpEmails } });
    await User.destroy({ where: { id: userIds } });
    await app.close();
    for (const spy of spies) spy.mockRestore();
  });

  it('logs a public success with only the route pattern', async () => {
    const res = await withPrivateChannels(http().get(`/v1/health${query()}`));
    await expectLogged(res, { method: 'GET', route: '/v1/health', status: 200 });
  });

  it('logs an unmatched route as "unmatched", never its path', async () => {
    const res = await withPrivateChannels(
      http().get(`/v1/${secret('path')}/romans-9-1/${secret('path')}${query()}`),
    );
    await expectLogged(
      res,
      { method: 'GET', route: 'unmatched', status: 404 },
      {
        errorType: 'NotFoundException',
        body: envelope({ code: 'NOT_FOUND', message: 'Not Found' }),
      },
    );
  });

  it('logs a private route without a valid session (401)', async () => {
    const res = await withPrivateChannels(http().get(`/v1/me${query()}`));
    await expectLogged(
      res,
      { method: 'GET', route: '/v1/me', status: 401 },
      { errorType: 'UnauthenticatedError', body: UNAUTHENTICATED },
    );
  });

  it('logs a signed-in read without the response body or session token', async () => {
    const res = await withPrivateChannels(http().get(`/v1/me${query()}`), cookie);
    await expectLogged(res, { method: 'GET', route: '/v1/me', status: 200 });
  });

  it('logs choosing a password with a code without the email, code, password, or new session token', async () => {
    const email = track(`sentinel-${randomUUID()}@example.test`);
    otpEmails.push(email);
    const started = await withPrivateChannels(http().post(`/v1/auth/otp/start${query()}`)).send({
      email,
    });
    await expectLogged(started, { method: 'POST', route: '/v1/auth/otp/start', status: 202 });

    const { challengeId } = started.body as { challengeId: string };
    // The code watched for has six digits: 0000 could turn up by chance in an ID or a time.
    const wrong = await withPrivateChannels(http().post('/v1/auth/password/reset')).send({
      challengeId: track(challengeId),
      code: track(String(randomInt(100_000, 1_000_000))),
      password: secret('new-password'),
    });
    await expectLogged(
      wrong,
      { method: 'POST', route: '/v1/auth/password/reset', status: 422 },
      {
        errorType: 'OtpError',
        body: envelope({ code: 'OTP_INVALID', message: 'The code is not correct' }),
      },
    );
    const code = otp.latestCodeFor(email);
    const verified = await withPrivateChannels(http().post('/v1/auth/password/reset')).send({
      challengeId: track(challengeId),
      code,
      password: secret('new-password'),
    });
    for (const header of [verified.headers['set-cookie'] ?? []].flat()) {
      track(/^ba_session=([^;]+)/.exec(header)?.[1] ?? 'no-session-cookie');
    }
    await expectLogged(verified, { method: 'POST', route: '/v1/auth/password/reset', status: 200 });
  });

  it('logs sign-up and sign-in without the email or password, right or wrong', async () => {
    const email = track(`sentinel-${randomUUID()}@example.test`);
    otpEmails.push(email);
    const password = secret('password');
    for (const [action, status, typed] of [
      ['sign-up', 201, password],
      ['sign-in', 200, password],
      ['sign-in', 422, secret('wrong-password')],
    ] as const) {
      const route = `/v1/auth/password/${action}`;
      const res = await withPrivateChannels(http().post(route)).send({ email, password: typed });
      for (const header of [res.headers['set-cookie'] ?? []].flat()) {
        track(/^ba_session=([^;]+)/.exec(header)?.[1] ?? 'no-session-cookie');
      }
      await expectLogged(
        res,
        { method: 'POST', route, status },
        ...(status === 422
          ? [
              {
                errorType: 'InvalidCredentialsError',
                body: envelope({
                  code: 'INVALID_CREDENTIALS',
                  message: 'The email or password is not correct',
                }),
              },
            ]
          : []),
      );
    }
  });

  it('logs account settings without the passwords, emails, codes or device ids', async () => {
    const wrong = {
      errorType: 'InvalidCredentialsError',
      body: envelope({
        code: 'INVALID_CREDENTIALS',
        message: 'The email or password is not correct',
      }),
    };
    const attempts = [
      ['put', '/v1/me/password', { currentPassword: secret('old'), newPassword: secret('new') }],
      [
        'post',
        '/v1/me/email/start',
        { email: track(`sentinel-${randomUUID()}@example.test`), password: secret('password') },
      ],
      [
        'put',
        '/v1/me/email',
        { challengeId: track(randomUUID()), code: '482913', password: secret('password') },
      ],
      ['post', '/v1/me/two-step/start', { password: secret('password') }],
      [
        'delete',
        '/v1/me/two-step',
        { password: secret('password'), code: track(`sentinel-${randomUUID().slice(0, 8)}`) },
      ],
      [
        'post',
        '/v1/me/two-step/recovery-codes',
        { password: secret('password'), code: track(`sentinel-${randomUUID().slice(0, 8)}`) },
      ],
    ] as const;
    for (const [method, route, body] of attempts) {
      const res = await withPrivateChannels(http()[method](`${route}${query()}`), cookie).send(
        body,
      );
      await expectLogged(res, { method: method.toUpperCase(), route, status: 422 }, wrong);
    }
    const device = await withPrivateChannels(
      http().delete(`/v1/me/devices/${track(randomUUID())}`),
      cookie,
    );
    await expectLogged(
      device,
      { method: 'DELETE', route: '/v1/me/devices/:deviceId', status: 404 },
      { errorType: 'NotFoundError', body: NOT_FOUND },
    );
  });

  it('logs two-step sign-in without the setup key, codes or recovery codes', async () => {
    const email = track(`sentinel-${randomUUID()}@example.test`);
    otpEmails.push(email);
    const password = secret('password');
    const signedUp = await http().post('/v1/auth/password/sign-up').send({ email, password });
    const session = track(
      /^ba_session=([^;]+)/.exec(String(signedUp.headers['set-cookie']))?.[1] ?? 'no-cookie',
    );
    await User.update({ authSubject: `test-${email}` }, { where: { normalizedEmail: email } });
    const send = (method: 'post' | 'put', route: string, body: object): Test =>
      withPrivateChannels(http()[method](route), session).send(body);

    const started = await send('post', '/v1/me/two-step/start', { password });
    const { secret: setupKey, uri } = started.body as { secret: string; uri: string };
    track(setupKey);
    track(uri);
    await expectLogged(started, { method: 'POST', route: '/v1/me/two-step/start', status: 200 });

    const refused = {
      errorType: 'TwoStepError',
      body: envelope({
        code: 'TWO_STEP_INVALID',
        message: 'The code is not correct or was already used',
      }),
    };
    const typed = track(`sentinel-${randomUUID().slice(0, 8)}`);
    const wrong = await send('put', '/v1/me/two-step', { code: typed });
    await expectLogged(wrong, { method: 'PUT', route: '/v1/me/two-step', status: 422 }, refused);
    const on = await send('put', '/v1/me/two-step', {
      code: track(codeAt(fromBase32(setupKey))),
    });
    const { recoveryCodes } = on.body as { recoveryCodes: string[] };
    recoveryCodes.forEach(track);
    await expectLogged(on, { method: 'PUT', route: '/v1/me/two-step', status: 200 });

    const route = '/v1/auth/password/sign-in';
    const wrongSignIn = await send('post', route, { email, password, code: typed });
    await expectLogged(wrongSignIn, { method: 'POST', route, status: 422 }, refused);
    const signedIn = await send('post', route, { email, password, code: recoveryCodes[0] });
    track(/^ba_session=([^;]+)/.exec(String(signedIn.headers['set-cookie']))?.[1] ?? 'no-cookie');
    await expectLogged(signedIn, { method: 'POST', route, status: 200 });
  });

  it('logs a Google sign-in that failed without the code, state, cookie or what Google said', async () => {
    const started = await withPrivateChannels(http().get(`/v1/auth/google/start${query()}`));
    await expectLogged(started, { method: 'GET', route: '/v1/auth/google/start', status: 302 });
    const state = track(new URL(started.headers.location ?? '').searchParams.get('state') ?? '');
    const flow = track(/ba_google=([^;]+)/.exec(String(started.headers['set-cookie']))?.[1] ?? '');

    const claims = { email: secret('google-email'), sub: secret('google-subject') };
    const token = `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`;
    googleAnswer = JSON.stringify({ id_token: track(token) });
    const back = await withPrivateChannels(
      http().get(`/v1/auth/google/callback?state=${state}&code=${secret('google-code')}`),
    ).set('Cookie', `ba_google=${flow}`);
    expect(back.headers.location).toMatch(/\/sign-in\?problem=failed/);
    const { access, errors } = await linesFor(back);
    expect(access).toMatchObject({ route: '/v1/auth/google/callback', status: 302 });
    expect(errors).toStrictEqual([
      {
        level: 'warn',
        pid: expect.any(Number),
        timestamp: expect.any(Number),
        message: 'google_sign_in_failed',
        context: 'GoogleSignIn',
        correlationId: access.correlationId,
        errorType: 'GoogleSignInError',
      },
    ]);
    expect(leaks()).toStrictEqual([]);
  });

  it('logs OTP validation failures without the submitted values', async () => {
    const badEmail = await withPrivateChannels(http().post('/v1/auth/otp/start')).send({
      email: secret('not-an-email'),
    });
    await expectLogged(
      badEmail,
      { method: 'POST', route: '/v1/auth/otp/start', status: 400 },
      {
        errorType: 'ValidationError',
        body: envelope({
          code: 'VALIDATION',
          message: 'Invalid request',
          fieldErrors: { email: ['Enter a valid email address'] },
        }),
      },
    );

    const badCode = await withPrivateChannels(http().post('/v1/auth/password/reset')).send({
      challengeId: secret('challenge'),
      code: secret('otp-code'),
      password: secret('new-password'),
    });
    await expectLogged(
      badCode,
      { method: 'POST', route: '/v1/auth/password/reset', status: 400 },
      {
        errorType: 'ValidationError',
        body: envelope({
          code: 'VALIDATION',
          message: 'Invalid request',
          fieldErrors: { challengeId: ['Invalid UUID'], code: ['Enter the code from the email'] },
        }),
      },
    );
  });

  it('logs Bible reference resolution without the input or the resolved reference', async () => {
    const edition = await BibleEdition.findOne({ where: { code: 'engwebp' }, rejectOnEmpty: true });
    // A letters-only private word: an unknown book name, so a `:` makes it a clear reference.
    const word = (label: string): string => {
      const value = `${label}${randomUUID()
        .replace(/-/g, '')
        .replace(/\d/g, (d) => 'ghijklmnop'[Number(d)] ?? 'q')}`;
      inputs.push(track(value));
      return value;
    };

    const keywords = await withPrivateChannels(http().post('/v1/bible/resolve'), cookie).send({
      input: `${secret('keywords')} faith`,
      editionId: edition.id,
    });
    expect(keywords.body).toStrictEqual({ outcome: 'not_reference' });
    await expectLogged(keywords, { method: 'POST', route: '/v1/bible/resolve', status: 200 });

    const unknown = await withPrivateChannels(http().post('/v1/bible/resolve'), cookie).send({
      input: `${word('zq')} 3:16`,
      editionId: edition.id,
    });
    await expectLogged(
      unknown,
      { method: 'POST', route: '/v1/bible/resolve', status: 422 },
      {
        errorType: 'ReferenceInvalidError',
        body: envelope({
          code: 'REFERENCE_UNKNOWN_BOOK',
          message: 'No book in this translation matches that name',
        }),
      },
    );

    const resolved = await withPrivateChannels(http().post('/v1/bible/resolve'), cookie).send({
      input: 'Romans 8:28',
      editionId: edition.id,
    });
    const { reference } = resolved.body as { reference: { id: string; label: string } };
    track(reference.id);
    track(reference.label);
    await expectLogged(resolved, { method: 'POST', route: '/v1/bible/resolve', status: 200 });
  });

  it('logs Bible search without the query, cursor, results or reference', async () => {
    const edition = await BibleEdition.findOne({ where: { code: 'engwebp' }, rejectOnEmpty: true });
    const route = { method: 'GET', route: '/v1/bible/search' };
    const searchFor = (params: Record<string, string>): Test =>
      withPrivateChannels(http().get('/v1/bible/search').query(params), cookie);

    // A private query that matches nothing: 200 with an empty page.
    const empty = await searchFor({ q: `${secret('search')} faith`, editionId: edition.id });
    expect(empty.body).toStrictEqual({ results: [], nextCursor: null, referenceSuggestion: null });
    await expectLogged(empty, { ...route, status: 200 });

    // A query with results: the returned verse text, labels and cursor are never logged either.
    const found = await searchFor({ q: 'faith', editionId: edition.id, limit: '2' });
    const page = found.body as {
      results: { text: string; reference: { label: string } }[];
      nextCursor: string;
    };
    expect(page.results).toHaveLength(2);
    for (const result of page.results) {
      track(result.text);
      track(result.reference.label);
    }
    track(page.nextCursor);
    await expectLogged(found, { ...route, status: 200 });
    const next = await searchFor({
      q: 'faith',
      editionId: edition.id,
      limit: '2',
      cursor: page.nextCursor,
    });
    await expectLogged(next, { ...route, status: 200 });

    const invalid = await searchFor({
      q: secret('search'),
      editionId: edition.id,
      cursor: secret('cursor'), // letters, digits and hyphens: passes the shape check
    });
    await expectLogged(
      invalid,
      { ...route, status: 400 },
      {
        errorType: 'ValidationError',
        body: envelope({
          code: 'VALIDATION',
          message: 'Invalid request',
          fieldErrors: { cursor: ['Invalid cursor'] },
        }),
      },
    );

    const unknown = await searchFor({ q: secret('search'), editionId: randomUUID() });
    await expectLogged(
      unknown,
      { ...route, status: 404 },
      { errorType: 'NotFoundError', body: NOT_FOUND },
    );

    // A book-only query: searched, with the book suggested. Neither the book name, the
    // suggestion's label and id, nor the results reach a log line.
    const book = await BibleBook.findOne({
      where: { editionId: edition.id, code: 'HAB' },
      rejectOnEmpty: true,
    });
    const bookOnly = await searchFor({ q: track(book.name), editionId: edition.id });
    const suggested = bookOnly.body as {
      results: { text: string; reference: { label: string } }[];
      referenceSuggestion: { outcome: string; reference: { id: string; label: string } };
    };
    expect(suggested.referenceSuggestion.outcome).toBe('resolved');
    track(suggested.referenceSuggestion.reference.label);
    track(suggested.referenceSuggestion.reference.id);
    for (const result of suggested.results) track(result.text);
    await expectLogged(bookOnly, { ...route, status: 200 });

    const reference = await searchFor({ q: track('Romans 8:28'), editionId: edition.id });
    await expectLogged(
      reference,
      { ...route, status: 422 },
      {
        errorType: 'SearchQueryIsReferenceError',
        body: envelope({
          code: 'SEARCH_QUERY_IS_REFERENCE',
          message: 'This is a Bible reference. Look it up as a reference instead',
        }),
      },
    );
  });

  it('logs Bible passages, structured references and translations without the reference, book, or text', async () => {
    const edition = await BibleEdition.findOne({ where: { code: 'engwebp' }, rejectOnEmpty: true });
    const route = { method: 'GET', route: '/v1/bible/passages' };
    const passageFor = (params: Record<string, string>): Test =>
      withPrivateChannels(http().get('/v1/bible/passages').query(params), cookie);
    /** Tracks returned Scripture; short strings are skipped so they cannot match by accident. */
    const trackText = (text: string): void => {
      if (text.length >= 20) track(text);
    };

    const translations = await withPrivateChannels(http().get('/v1/bible/translations'), cookie);
    expect(translations.status).toBe(200);
    await expectLogged(translations, {
      method: 'GET',
      route: '/v1/bible/translations',
      status: 200,
    });

    /** Resolves as the reader does; the id and label are tracked as private. */
    const resolveId = async (input: string): Promise<string> => {
      const resolved = await http()
        .post('/v1/bible/resolve')
        .set('Cookie', `ba_session=${cookie}`)
        .send({ input, editionId: edition.id })
        .expect(200);
      const { reference } = resolved.body as { reference: { id: string; label: string } };
      track(reference.id);
      track(reference.label);
      return reference.id;
    };

    // A chapter with a superscription: neither the reference, the verse text, the title, the book
    // name nor the neighbors reach a log line.
    const psalm = await passageFor({
      editionId: edition.id,
      referenceId: await resolveId('Psalms 3'),
    });
    const body = psalm.body as {
      book: { name: string };
      verses: { text: string }[];
      superscriptions: { text: string }[];
      previous: { referenceId: string };
      next: { referenceId: string };
    };
    track(body.book.name);
    track(body.previous.referenceId);
    track(body.next.referenceId);
    for (const verse of body.verses) trackText(verse.text);
    for (const superscription of body.superscriptions) trackText(superscription.text);
    await expectLogged(psalm, { ...route, status: 200 });

    // Without editionId: the reference fixes the edition.
    const verse = await passageFor({ referenceId: await resolveId('Romans 8:28') });
    for (const v of (verse.body as { verses: { text: string }[] }).verses) trackText(v.text);
    await expectLogged(verse, { ...route, status: 200 });

    // Structured navigation: the book code and numbers travel in the body, which is never logged.
    const referencesRoute = { method: 'POST', route: '/v1/bible/references' };
    const chosen = await withPrivateChannels(http().post('/v1/bible/references'), cookie).send({
      editionId: edition.id,
      bookCode: track('HAB'),
      chapter: 3,
      verse: 17,
    });
    const chosenReference = (chosen.body as { reference: { id: string; label: string } }).reference;
    track(chosenReference.id);
    track(chosenReference.label);
    await expectLogged(chosen, { ...referencesRoute, status: 200 });
    const missing = await withPrivateChannels(http().post('/v1/bible/references'), cookie).send({
      editionId: edition.id,
      bookCode: 'HAB',
      chapter: 4,
    });
    await expectLogged(
      missing,
      { ...referencesRoute, status: 422 },
      {
        errorType: 'ReferenceInvalidError',
        body: envelope({
          code: 'REFERENCE_CHAPTER_OUT_OF_RANGE',
          message: 'That chapter does not exist in this book',
        }),
      },
    );

    const unknown = await passageFor({ editionId: edition.id, referenceId: track(randomUUID()) });
    await expectLogged(
      unknown,
      { ...route, status: 404 },
      { errorType: 'NotFoundError', body: NOT_FOUND },
    );

    const invalid = await passageFor({ editionId: edition.id, referenceId: secret('reference') });
    await expectLogged(
      invalid,
      { ...route, status: 400 },
      {
        errorType: 'ValidationError',
        body: envelope({
          code: 'VALIDATION',
          message: 'Invalid request',
          fieldErrors: { referenceId: ['Invalid UUID'] },
        }),
      },
    );
  });

  it('logs Bible anchors without the quote, reference, offsets or checksums', async () => {
    const edition = await BibleEdition.findOne({ where: { code: 'engwebp' }, rejectOnEmpty: true });
    const verse = await BibleVerse.findOne({
      where: { editionId: edition.id, bookCode: 'ROM', chapter: 9, verse: 1 },
      rejectOnEmpty: true,
    });
    const quote = track(Array.from(verse.text).slice(0, 30).join(''));
    track(verse.textSha256);
    const captureRoute = { method: 'POST', route: '/v1/bible/anchors' };
    const resolveRoute = { method: 'POST', route: '/v1/bible/anchors/resolve' };
    const selection = {
      editionId: edition.id,
      bookCode: 'ROM',
      kind: 'phrase',
      segments: [{ chapter: 9, verse: 1, start: 0, end: 30 }],
      quote,
    };

    const captured = await withPrivateChannels(http().post('/v1/bible/anchors'), cookie).send(
      selection,
    );
    const { anchor, reference } = captured.body as {
      anchor: Record<string, unknown>;
      reference: { id: string; label: string };
    };
    track(reference.id);
    track(reference.label);
    await expectLogged(captured, { ...captureRoute, status: 200 });

    const mismatch = await withPrivateChannels(http().post('/v1/bible/anchors'), cookie).send({
      ...selection,
      quote: secret('anchor-quote'),
    });
    await expectLogged(
      mismatch,
      { ...captureRoute, status: 422 },
      {
        errorType: 'AnchorInvalidError',
        body: envelope({
          code: 'ANCHOR_QUOTE_MISMATCH',
          message: 'The selected text does not match this translation',
        }),
      },
    );

    const resolved = await withPrivateChannels(
      http().post('/v1/bible/anchors/resolve'),
      cookie,
    ).send({ anchor });
    expect((resolved.body as { outcome: string }).outcome).toBe('resolved');
    await expectLogged(resolved, { ...resolveRoute, status: 200 });

    // An unresolved anchor comes back as sent (its quote is the client's own), but is never logged.
    const unresolved = await withPrivateChannels(
      http().post('/v1/bible/anchors/resolve'),
      cookie,
    ).send({ anchor: { ...anchor, quote: track(`changed-quote-${randomUUID()}`) } });
    expect((unresolved.body as { reason: string }).reason).toBe('ANCHOR_QUOTE_MISMATCH');
    await expectLogged(unresolved, { ...resolveRoute, status: 200 });
  });

  it('logs a cross-site mutation refused before routing (403)', async () => {
    const res = await withPrivateChannels(http().post(`/v1/auth/logout${query()}`))
      .set('Origin', `https://${secret('origin').toLowerCase()}.example`)
      .send({ note: secret('body') });
    await expectLogged(
      res,
      { method: 'POST', route: 'unmatched', status: 403 },
      {
        errorType: 'ForbiddenException',
        body: envelope({ code: 'FORBIDDEN', message: 'Forbidden' }),
      },
    );
  });

  it('logs a non-JSON mutation refused before parsing (415)', async () => {
    const res = await withPrivateChannels(http().post(`/v1/auth/otp/start${query()}`))
      .set('Content-Type', 'text/plain')
      .send(secret('text-body'));
    await expectLogged(
      res,
      { method: 'POST', route: 'unmatched', status: 415 },
      {
        errorType: 'UnsupportedMediaTypeException',
        body: envelope({ code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Unsupported Media Type' }),
      },
    );
  });

  it('logs an oversized body refused by the parser (413)', async () => {
    const res = await withPrivateChannels(http().post(`/v1/auth/otp/start${query()}`)).send({
      email: `${secret('huge-body')}${'x'.repeat(200_000)}`,
    });
    await expectLogged(
      res,
      { method: 'POST', route: 'unmatched', status: 413 },
      {
        errorType: 'PayloadTooLargeError',
        body: envelope({ code: 'PAYLOAD_TOO_LARGE', message: 'Payload Too Large' }),
      },
    );
  });

  it('logs malformed JSON without echoing it (400)', async () => {
    const res = await withPrivateChannels(http().post(`/v1/auth/otp/start${query()}`))
      .set('Content-Type', 'application/json')
      .send(`{"email": "${secret('malformed-json')}`);
    await expectLogged(
      res,
      { method: 'POST', route: 'unmatched', status: 400 },
      {
        errorType: 'BadRequestException',
        body: envelope({ code: 'BAD_REQUEST', message: 'Bad Request' }),
      },
    );
  });

  it('logs exports, their downloads and account deletion without file content, link signatures, codes or ids (BIB-47, BIB-48)', async () => {
    const created = await withPrivateChannels(
      http().post(`/v1/studies/${studyId}/exports${query()}`),
      cookie,
    ).send({ format: 'markdown' });
    await expectLogged(created, {
      method: 'POST',
      route: '/v1/studies/:studyId/exports',
      status: 201,
    });
    const body = created.body as { id: string; downloadUrl: string };
    track(body.id);
    track(body.downloadUrl.split('signature=')[1] ?? 'missing-signature');

    // The file holds the owner's own study title, so only the logs are checked for it.
    const file = await withPrivateChannels(http().get(body.downloadUrl), cookie);
    expect(file.status).toBe(200);
    const lines = await linesFor(file);
    expect(lines.access).toMatchObject({
      message: 'http_request',
      method: 'GET',
      route: '/v1/exports/:exportId/download',
      status: 200,
    });
    expect(lines.errors).toStrictEqual([]);
    expect(leaks()).toStrictEqual([]);

    const refused = await withPrivateChannels(http().delete('/v1/me'), cookie).send({
      challengeId: track(randomUUID()),
      code: '482913',
    });
    await expectLogged(
      refused,
      { method: 'DELETE', route: '/v1/me', status: 422 },
      {
        errorType: 'OtpError',
        body: envelope({
          code: 'OTP_EXPIRED',
          message: 'The code has expired or was already used',
        }),
      },
    );
  });

  it('logs publishing and reading a study without its choices, its words or its link (ADR 0004)', async () => {
    const created = await withPrivateChannels(http().post('/v1/studies'), cookie).send({
      question: secret('published-question'),
    });
    const id = track((created.body as { studyId: string }).studyId);
    const path = `/v1/studies/${id}/publication`;
    const route = '/v1/studies/:studyId/publication';
    const send = (method: 'put' | 'post' | 'delete', body: object): Test =>
      withPrivateChannels(http()[method](`${path}${query()}`), cookie)
        .set('Idempotency-Key', track(randomUUID()))
        .send(body);
    const saved = await send('put', {
      expectedRevision: 1,
      title: secret('published-title'),
      authorName: secret('published-name'),
      introduction: secret('published-introduction'),
      closingWords: secret('published-closing'),
      privateNodeIds: [],
      journeyStepIds: [],
      lesson: [],
      setAside: [{ stepId: track(randomUUID()), why: secret('published-set-aside') }],
      includedNoteIds: [],
    });
    await expectLogged(saved, { method: 'PUT', route, status: 200 });
    const preview = await withPrivateChannels(http().get(`${path}/preview${query()}`), cookie);
    // The author is sent their own words, so only the log lines are checked for them.
    expect((await linesFor(preview)).access).toMatchObject({
      method: 'GET',
      route: `${route}/preview`,
      status: 200,
    });
    const { digest } = preview.body as PublicationPreview;
    const published = await send('post', { expectedRevision: 2, digest });
    await expectLogged(published, { method: 'POST', route, status: 200 });
    const publicId = track(
      (published.body as PublicationMutationResponse).published?.publicId ?? 'missing-link',
    );

    // A reader is sent the published words, so only the log lines are checked for them.
    const read = await withPrivateChannels(http().get(`/v1/public/studies/${publicId}${query()}`));
    expect((await linesFor(read)).access).toMatchObject({
      method: 'GET',
      route: '/v1/public/studies/:publicId',
      status: 200,
    });
    expect(leaks()).toStrictEqual([]);
    await expectLogged(await send('delete', { expectedRevision: 3 }), {
      method: 'DELETE',
      route,
      status: 200,
    });
    await expectLogged(
      await withPrivateChannels(http().get(`/v1/public/studies/${publicId}${query()}`)),
      { method: 'GET', route: '/v1/public/studies/:publicId', status: 404 },
      { errorType: 'NotFoundError', body: NOT_FOUND },
    );
  });

  it('logs a private path param by its pattern only (404)', async () => {
    const res = await withPrivateChannels(
      http().get(`/v1/__test/studies/${secret('param')}${query()}`),
      cookie,
    );
    await expectLogged(
      res,
      { method: 'GET', route: '/v1/__test/studies/:studyId', status: 404 },
      { errorType: 'NotFoundError', body: NOT_FOUND },
    );
  });

  it('logs study mutations (success, conflict, failure) without IDs, keys, or content', async () => {
    const path = `/v1/__test/studies/${studyId}/mutations`;
    const mutate = (body: Record<string, unknown>, key: string): Test =>
      withPrivateChannels(http().post(`${path}${query()}`), cookie)
        .set('Idempotency-Key', key)
        .send(body);
    const route = '/v1/__test/studies/:studyId/mutations';

    const ok = await mutate({ expectedRevision: 1, title: secret('title') }, track(randomUUID()));
    await expectLogged(ok, { method: 'POST', route, status: 200 });

    const stale = await mutate(
      { expectedRevision: 1, title: secret('title') },
      track(randomUUID()),
    );
    await expectLogged(
      stale,
      { method: 'POST', route, status: 409 },
      {
        errorType: 'RevisionConflictError',
        body: envelope({
          code: 'REVISION_CONFLICT',
          message: 'Revision conflict',
          currentRevision: 2,
        }),
      },
    );

    const failed = await mutate(
      { expectedRevision: 2, title: secret('title'), failAfterWrite: true },
      track(randomUUID()),
    );
    await expectLogged(
      failed,
      { method: 'POST', route, status: 500 },
      {
        errorType: 'ProbeFailure',
        body: envelope({ code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' }),
      },
    );

    const badKey = await mutate({ expectedRevision: 2, title: secret('title') }, secret('key'));
    await expectLogged(
      badKey,
      { method: 'POST', route, status: 400 },
      {
        errorType: 'ValidationError',
        body: envelope({
          code: 'VALIDATION',
          message: 'Invalid request',
          fieldErrors: { 'Idempotency-Key': ['Must be a UUID'] },
        }),
      },
    );
  });

  it('logs study creation and reads without the title, question, reference, ids, or keys', async () => {
    const edition = await BibleEdition.findOne({ where: { code: 'engwebp' }, rejectOnEmpty: true });
    const resolved = await http()
      .post('/v1/bible/resolve')
      .set('Cookie', `ba_session=${cookie}`)
      .send({ input: 'Rom 9:1', editionId: edition.id })
      .expect(200);
    const { reference } = resolved.body as { reference: { id: string; label: string } };
    track(reference.id);
    track(reference.label);
    const create = (body: Record<string, unknown>, key: string): Test =>
      withPrivateChannels(http().post(`/v1/studies${query()}`), cookie)
        .set('Idempotency-Key', key)
        .send(body);
    const route = { method: 'POST', route: '/v1/studies' };

    // Tracked rather than `secret`: the owner's own GET returns them, which is not an echo.
    const body = {
      title: track(`SENTINEL-study-title-${randomUUID()}`),
      question: track(`SENTINEL-question-${randomUUID()}`),
      startingReferenceId: reference.id,
    };
    const key = track(randomUUID());
    const created = await create(body, key);
    await expectLogged(created, { ...route, status: 201 });
    const created201 = created.body as Record<string, string | null>;
    for (const value of Object.values(created201)) {
      if (typeof value === 'string' && value.length > 1) track(value);
    }
    const replayed = await create(body, key);
    await expectLogged(replayed, { ...route, status: 201 });

    const missingStart = await create({ title: secret('title') }, track(randomUUID()));
    await expectLogged(
      missingStart,
      { ...route, status: 400 },
      {
        errorType: 'ValidationError',
        body: envelope({
          code: 'VALIDATION',
          message: 'Invalid request',
          fieldErrors: { _: [STUDY_START_REQUIRED] },
        }),
      },
    );
    const unknownReference = await create(
      { question: secret('question'), startingReferenceId: track(randomUUID()) },
      track(randomUUID()),
    );
    await expectLogged(
      unknownReference,
      { ...route, status: 422 },
      {
        errorType: 'ReferenceNotFoundError',
        body: envelope({
          code: 'REFERENCE_NOT_FOUND',
          message: 'That passage is not available in an active translation',
        }),
      },
    );

    const readRoute = { method: 'GET', route: '/v1/studies/:studyId' };
    const studyIdCreated = created201.studyId as string;
    const read = await withPrivateChannels(
      http().get(`/v1/studies/${studyIdCreated}${query()}`),
      cookie,
    );
    expect(read.status).toBe(200);
    await expectLogged(read, { ...readRoute, status: 200 });
    const absent = await withPrivateChannels(
      http().get(`/v1/studies/${track(randomUUID())}`),
      cookie,
    );
    await expectLogged(
      absent,
      { ...readRoute, status: 404 },
      { errorType: 'NotFoundError', body: NOT_FOUND },
    );
  });

  it('logs study edits without the title, description, question, tags, ids, or keys', async () => {
    const created = await withPrivateChannels(http().post('/v1/studies'), cookie)
      .send({ question: track(`SENTINEL-question-${randomUUID()}`) })
      .expect(201);
    const studyId = track((created.body as { studyId: string }).studyId);
    const route = { method: 'PATCH', route: '/v1/studies/:studyId' };
    const edit = (body: Record<string, unknown>, key: string, id = studyId): Test =>
      withPrivateChannels(http().patch(`/v1/studies/${id}${query()}`), cookie)
        .set('Idempotency-Key', key)
        .send(body);

    // Tracked rather than `secret`: the owner's own 200 returns them, which is not an echo.
    const body = {
      expectedRevision: 1,
      title: track(`SENTINEL-edit-title-${randomUUID()}`),
      description: track(`SENTINEL-description-${randomUUID()}`),
      mainQuestion: { text: track(`SENTINEL-new-question-${randomUUID()}`) },
      pinned: true,
      tags: { add: [track(`SENTINEL-tag-${randomUUID()}`)] },
    };
    const key = track(randomUUID());
    const edited = await edit(body, key);
    expect(edited.status).toBe(200);
    await expectLogged(edited, { ...route, status: 200 });
    const editedBody = edited.body as { tags: { id: string }[]; mainQuestion: { nodeId: string } };
    track(editedBody.mainQuestion.nodeId);
    for (const tag of editedBody.tags) track(tag.id);
    await expectLogged(await edit(body, key), { ...route, status: 200 });

    const stale = await edit({ ...body, title: secret('stale-title') }, track(randomUUID()));
    await expectLogged(
      stale,
      { ...route, status: 409 },
      {
        errorType: 'RevisionConflictError',
        body: envelope({
          code: 'REVISION_CONFLICT',
          message: 'Revision conflict',
          currentRevision: 2,
        }),
      },
    );
    const duplicated = secret('tag');
    const badTag = await edit(
      { expectedRevision: 2, tags: { add: [duplicated, duplicated.toUpperCase()] } },
      track(randomUUID()),
    );
    expect(badTag.status).toBe(400);
    await expectLogged(
      badTag,
      { ...route, status: 400 },
      { errorType: 'ValidationError', body: badTag.body as Record<string, unknown> },
    );
    const missing = await edit(
      { expectedRevision: 2, mainQuestion: { nodeId: track(randomUUID()) } },
      track(randomUUID()),
    );
    await expectLogged(
      missing,
      { ...route, status: 422 },
      {
        errorType: 'QuestionNotFoundError',
        body: envelope({
          code: 'QUESTION_NOT_FOUND',
          message: 'That question is not part of this study',
        }),
      },
    );
    const absent = await edit(
      { expectedRevision: 1, title: secret('absent') },
      track(randomUUID()),
      track(randomUUID()),
    );
    await expectLogged(
      absent,
      { ...route, status: 404 },
      { errorType: 'NotFoundError', body: NOT_FOUND },
    );
  });

  it('logs archive, trash and restore (BIB-22) without the title, question, ids, or keys', async () => {
    const created = await withPrivateChannels(http().post('/v1/studies'), cookie)
      .send({ title: track(`SENTINEL-lifecycle-title-${randomUUID()}`), blank: true })
      .expect(201);
    const studyId = track((created.body as { studyId: string }).studyId);
    const send = (method: 'post' | 'delete', path: string, revision: number, id = studyId): Test =>
      withPrivateChannels(http()[method](`/v1/studies/${id}${path}${query()}`), cookie)
        .set('Idempotency-Key', track(randomUUID()))
        .send({ expectedRevision: revision });

    const duplicated = await withPrivateChannels(
      http().post(`/v1/studies/${studyId}/duplicate${query()}`),
      cookie,
    ).send({});
    track((duplicated.body as { studyId: string }).studyId);
    await expectLogged(duplicated, {
      method: 'POST',
      route: '/v1/studies/:studyId/duplicate',
      status: 201,
    });
    const archived = await send('post', '/archive', 1);
    expect(archived.status).toBe(200);
    await expectLogged(archived, {
      method: 'POST',
      route: '/v1/studies/:studyId/archive',
      status: 200,
    });
    const edit = await withPrivateChannels(
      http().patch(`/v1/studies/${studyId}${query()}`),
      cookie,
    ).send({ expectedRevision: 2, title: secret('archived-edit') });
    await expectLogged(
      edit,
      { method: 'PATCH', route: '/v1/studies/:studyId', status: 422 },
      {
        errorType: 'StudyLifecycleError',
        body: envelope({
          code: 'STUDY_ARCHIVED',
          message: 'This study is archived. Unarchive it to make changes',
        }),
      },
    );
    const trashed = await send('delete', '', 2);
    await expectLogged(trashed, { method: 'DELETE', route: '/v1/studies/:studyId', status: 200 });
    const restored = await send('post', '/restore', 3);
    await expectLogged(restored, {
      method: 'POST',
      route: '/v1/studies/:studyId/restore',
      status: 200,
    });
    const unarchived = await send('post', '/unarchive', 4);
    await expectLogged(unarchived, {
      method: 'POST',
      route: '/v1/studies/:studyId/unarchive',
      status: 200,
    });
    const invalid = await send('post', '/unarchive', 5);
    await expectLogged(
      invalid,
      { method: 'POST', route: '/v1/studies/:studyId/unarchive', status: 422 },
      {
        errorType: 'StudyLifecycleError',
        body: envelope({
          code: 'LIFECYCLE_TRANSITION_INVALID',
          message: 'This study is not in a state that allows this change',
        }),
      },
    );
    const absent = await send('post', '/archive', 1, track(randomUUID()));
    await expectLogged(
      absent,
      { method: 'POST', route: '/v1/studies/:studyId/archive', status: 404 },
      { errorType: 'NotFoundError', body: NOT_FOUND },
    );
  });

  it('logs the study library without the search, tag ids, cursor, titles or tags', async () => {
    const route = { method: 'GET', route: '/v1/studies' };
    const listFor = (params: Record<string, string>): Test =>
      withPrivateChannels(http().get('/v1/studies').query(params), cookie);

    // Two studies of this user with private titles and a private tag (the owner's own 200 returns
    // them, so they are tracked for the log check rather than treated as echoed input).
    const title = track(`SENTINEL-library-title-${randomUUID()}`);
    const ids: string[] = [];
    for (const studyTitle of [title, track(`SENTINEL-library-other-${randomUUID()}`)]) {
      const created = await withPrivateChannels(http().post('/v1/studies'), cookie)
        .send({ title: studyTitle, blank: true })
        .expect(201);
      ids.push(track((created.body as { studyId: string }).studyId));
    }
    const tagged = await withPrivateChannels(http().patch(`/v1/studies/${ids[0]}`), cookie)
      .send({ expectedRevision: 1, tags: { add: [track(`SENTINEL-lt-${randomUUID()}`)] } })
      .expect(200);
    const tagIds = (tagged.body as { tags: { id: string }[] }).tags.map((tag) => track(tag.id));

    // A search that finds the study by its private title, through its private tag filter.
    const found = await listFor({ q: title, tag: tagIds[0] ?? '' });
    const foundBody = found.body as { items: { id: string }[] };
    expect(foundBody.items.map((item) => item.id)).toStrictEqual([ids[0]]);
    await expectLogged(found, { ...route, status: 200 });

    // A private search and a foreign tag id that match nothing.
    const none = await listFor({ q: secret('library-search'), tag: track(randomUUID()) });
    expect(none.body).toStrictEqual({ items: [], nextCursor: null });
    await expectLogged(none, { ...route, status: 200 });

    // Paging: the cursor is never logged either.
    const first = await listFor({ limit: '1' });
    const cursor = track((first.body as { nextCursor: string }).nextCursor);
    await expectLogged(first, { ...route, status: 200 });
    await expectLogged(await listFor({ limit: '1', cursor }), { ...route, status: 200 });

    const refused = await listFor({ q: secret('library-search'), cursor: secret('cursor') });
    await expectLogged(
      refused,
      { ...route, status: 400 },
      {
        errorType: 'ValidationError',
        body: envelope({
          code: 'VALIDATION',
          message: 'Invalid request',
          fieldErrors: { cursor: ['Invalid cursor'] },
        }),
      },
    );
  });

  it('logs notes (BIB-23) without note text, link targets, previews, labels, searches, ids, or keys', async () => {
    const created = await withPrivateChannels(http().post('/v1/studies'), cookie)
      .send({ question: track(`SENTINEL-note-question-${randomUUID()}`) })
      .expect(201);
    const studyBody = created.body as { studyId: string; questionNodeId: string };
    const noteStudyId = track(studyBody.studyId);
    const questionNodeId = track(studyBody.questionNodeId);
    // Note text and links the owner's own reads return: tracked for the log check only.
    const paragraph = (text: string, href?: string): unknown => ({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text,
              ...(href ? { marks: [{ type: 'link', attrs: { href } }] } : {}),
            },
          ],
        },
      ],
    });
    const word = track(`sentinelnoteword${randomUUID().replace(/-/g, '')}`);
    const content = paragraph(
      `${word} ${track(`SENTINEL-note-text-${randomUUID()}`)}`,
      `https://example.test/${track(`SENTINEL-note-link-${randomUUID()}`)}`,
    );
    const notesRoute = '/v1/studies/:studyId/notes';
    const noteRoute = '/v1/studies/:studyId/notes/:noteId';
    const send = (
      method: 'get' | 'post' | 'patch' | 'delete',
      path: string,
      body?: object,
    ): Test => {
      // The note list's query string is strict (`state` only), so it gets no decoy parameters.
      const search = method === 'get' && path === '' ? '' : query();
      const req = withPrivateChannels(
        http()[method](`/v1/studies/${noteStudyId}/notes${path}${search}`),
        cookie,
      ).set('Idempotency-Key', track(randomUUID()));
      return body ? req.send(body) : req;
    };

    const note = await send('post', '', {
      expectedRevision: 1,
      content,
      targetNodeId: questionNodeId,
    });
    await expectLogged(note, { method: 'POST', route: notesRoute, status: 201 });
    const noteId = track((note.body as { id: string }).id);

    const saved = await send('patch', `/${noteId}`, {
      expectedRevision: 1,
      content: paragraph(`${word} ${track(`SENTINEL-note-edit-${randomUUID()}`)}`),
      checkpoint: true,
    });
    await expectLogged(saved, { method: 'PATCH', route: noteRoute, status: 200 });
    const stale = await send('patch', `/${noteId}`, {
      expectedRevision: 1,
      content: paragraph(secret('note-stale')),
    });
    await expectLogged(
      stale,
      { method: 'PATCH', route: noteRoute, status: 409 },
      {
        errorType: 'RevisionConflictError',
        body: envelope({
          code: 'REVISION_CONFLICT',
          message: 'Revision conflict',
          currentRevision: 2,
        }),
      },
    );
    const hostile = await send('patch', `/${noteId}`, {
      expectedRevision: 2,
      content: paragraph('x', `javascript:alert('${secret('note-script')}')`),
    });
    await expectLogged(
      hostile,
      { method: 'PATCH', route: noteRoute, status: 400 },
      {
        errorType: 'ValidationError',
        body: envelope({
          code: 'VALIDATION',
          message: 'Invalid request',
          fieldErrors: {
            'content.content.0.content.0.marks.0.attrs.href': [
              'must be an http or https URL without credentials',
            ],
          },
        }),
      },
    );
    const tooLong = await send('patch', `/${noteId}`, {
      expectedRevision: 2,
      content: paragraph(`${secret('note-long')}${'a'.repeat(50_000)}`),
    });
    await expectLogged(
      tooLong,
      { method: 'PATCH', route: noteRoute, status: 413 },
      {
        errorType: 'NoteTooLongError',
        body: envelope({
          code: 'NOTE_TOO_LONG',
          message: 'A note can have at most 50,000 characters',
        }),
      },
    );
    const restoredLive = await send('post', `/${noteId}/restore`, { expectedRevision: 2 });
    await expectLogged(
      restoredLive,
      { method: 'POST', route: `${noteRoute}/restore`, status: 422 },
      {
        errorType: 'NoteRuleError',
        body: envelope({ code: 'NOTE_NOT_TRASHED', message: 'This note is not in the trash' }),
      },
    );

    // Reads return the owner's own text and labels; the logs still carry only patterns.
    await expectLogged(await send('get', ''), { method: 'GET', route: notesRoute, status: 200 });
    await expectLogged(await send('get', `/${noteId}`), {
      method: 'GET',
      route: noteRoute,
      status: 200,
    });
    const versions = await send('get', `/${noteId}/versions`);
    await expectLogged(versions, { method: 'GET', route: `${noteRoute}/versions`, status: 200 });
    const versionId = track((versions.body as { items: { id: string }[] }).items[0]?.id ?? '');
    await expectLogged(await send('get', `/${noteId}/versions/${versionId}`), {
      method: 'GET',
      route: `${noteRoute}/versions/:versionId`,
      status: 200,
    });
    // The library finds the study by the note's text; the search word is never logged.
    const found = await withPrivateChannels(http().get('/v1/studies').query({ q: word }), cookie);
    expect((found.body as { items: { matchedInNotes: boolean }[] }).items).toMatchObject([
      { matchedInNotes: true },
    ]);
    await expectLogged(found, { method: 'GET', route: '/v1/studies', status: 200 });

    const trashed = await send('delete', `/${noteId}`, { expectedRevision: 2 });
    await expectLogged(trashed, { method: 'DELETE', route: noteRoute, status: 200 });
    const restored = await send('post', `/${noteId}/restore`, { expectedRevision: 3 });
    await expectLogged(restored, { method: 'POST', route: `${noteRoute}/restore`, status: 200 });
    const absent = await send('get', `/${track(randomUUID())}`);
    await expectLogged(
      absent,
      { method: 'GET', route: noteRoute, status: 404 },
      { errorType: 'NotFoundError', body: NOT_FOUND },
    );
  });

  it('logs highlights and note Scripture targets and reference links (BIB-24) without quotes, labels, references, ids, or keys', async () => {
    const created = await withPrivateChannels(http().post('/v1/studies'), cookie)
      .send({ question: track(`SENTINEL-highlight-question-${randomUUID()}`) })
      .expect(201);
    const hlStudyId = track((created.body as { studyId: string }).studyId);
    const edition = await BibleEdition.findOne({ where: { code: 'engwebp' }, rejectOnEmpty: true });
    const verse = await BibleVerse.findOne({
      where: { editionId: edition.id, bookCode: 'ROM', chapter: 9, verse: 2 },
      rejectOnEmpty: true,
    });
    const quote = track(Array.from(verse.text).slice(0, 24).join(''));
    track(verse.textSha256);
    const captured = await withPrivateChannels(http().post('/v1/bible/anchors'), cookie).send({
      editionId: edition.id,
      bookCode: 'ROM',
      kind: 'phrase',
      segments: [{ chapter: 9, verse: 2, start: 0, end: 24 }],
      quote,
    });
    const { anchor, reference } = captured.body as {
      anchor: Record<string, unknown>;
      reference: { id: string; label: string };
    };
    track(reference.id);
    track(reference.label);
    const chapter = await withPrivateChannels(http().post('/v1/bible/references'), cookie).send({
      editionId: edition.id,
      bookCode: 'ROM',
      chapter: 9,
    });
    const chapterId = track((chapter.body as { reference: { id: string } }).reference.id);

    const listRoute = '/v1/studies/:studyId/annotations';
    const itemRoute = '/v1/studies/:studyId/annotations/:annotationId';
    const send = (method: 'get' | 'post' | 'patch' | 'delete', path: string, body?: object) => {
      // The list's query string is strict (`referenceId` only), so it gets no decoy parameters.
      const search = method === 'get' ? `?referenceId=${chapterId}` : query();
      const req = withPrivateChannels(
        http()[method](`/v1/studies/${hlStudyId}/annotations${path}${search}`),
        cookie,
      ).set('Idempotency-Key', track(randomUUID()));
      return body ? req.send(body) : req;
    };

    // Labels the owner's own list returns: tracked for the log check only.
    const highlight = await send('post', '', {
      expectedRevision: 1,
      anchor,
      colorToken: 'green',
      label: track(`SENTINEL-highlight-label-${randomUUID()}`),
    });
    await expectLogged(highlight, { method: 'POST', route: listRoute, status: 201 });
    const highlightId = track((highlight.body as { id: string }).id);

    const tampered = await send('post', '', {
      expectedRevision: 2,
      anchor: { ...anchor, quote: secret('highlight-quote') },
      colorToken: 'green',
    });
    await expectLogged(
      tampered,
      { method: 'POST', route: listRoute, status: 422 },
      {
        errorType: 'AnchorInvalidError',
        body: envelope({
          code: 'ANCHOR_QUOTE_MISMATCH',
          message: 'The selected text does not match this translation',
        }),
      },
    );
    const badLabel = await send('patch', `/${highlightId}`, {
      expectedRevision: 1,
      label: `${secret('highlight-long-label')}${'x'.repeat(80)}`,
    });
    await expectLogged(
      badLabel,
      { method: 'PATCH', route: itemRoute, status: 400 },
      {
        errorType: 'ValidationError',
        body: envelope({
          code: 'VALIDATION',
          message: 'Invalid request',
          fieldErrors: { label: ['A label can have at most 80 characters'] },
        }),
      },
    );
    const edited = await send('patch', `/${highlightId}`, {
      expectedRevision: 1,
      colorToken: 'pink',
      label: track(`SENTINEL-highlight-new-label-${randomUUID()}`),
    });
    await expectLogged(edited, { method: 'PATCH', route: itemRoute, status: 200 });
    const stale = await send('patch', `/${highlightId}`, {
      expectedRevision: 1,
      label: secret('highlight-stale-label'),
    });
    await expectLogged(
      stale,
      { method: 'PATCH', route: itemRoute, status: 409 },
      {
        errorType: 'RevisionConflictError',
        body: envelope({
          code: 'REVISION_CONFLICT',
          message: 'Revision conflict',
          currentRevision: 2,
        }),
      },
    );
    const listed = await send('get', '');
    expect((listed.body as { items: unknown[] }).items).toHaveLength(1);
    await expectLogged(listed, { method: 'GET', route: listRoute, status: 200 });
    await expectLogged(await send('delete', `/${highlightId}`, { expectedRevision: 2 }), {
      method: 'DELETE',
      route: itemRoute,
      status: 200,
    });
    await expectLogged(
      await send('delete', `/${track(randomUUID())}`, { expectedRevision: 1 }),
      { method: 'DELETE', route: itemRoute, status: 404 },
      { errorType: 'NotFoundError', body: NOT_FOUND },
    );

    // A note on the phrase, and reference links in note text.
    const notesRoute = '/v1/studies/:studyId/notes';
    const link = (label: string) => ({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'scriptureReference', attrs: { referenceId: reference.id, label } }],
        },
      ],
    });
    const postNote = (body: object) =>
      withPrivateChannels(http().post(`/v1/studies/${hlStudyId}/notes${query()}`), cookie)
        .set('Idempotency-Key', track(randomUUID()))
        .send(body);
    // Highlight edits and deletes change the highlight, not the study: its revision is still 2.
    const note = await postNote({
      expectedRevision: 2,
      targetAnchor: anchor,
      content: link(reference.label),
    });
    await expectLogged(note, { method: 'POST', route: notesRoute, status: 201 });
    track((note.body as { id: string }).id);
    const forged = await postNote({
      expectedRevision: 3,
      content: link(secret('reference-label')),
    });
    await expectLogged(
      forged,
      { method: 'POST', route: notesRoute, status: 422 },
      {
        errorType: 'NoteRuleError',
        body: envelope({
          code: 'NOTE_REFERENCE_INVALID',
          message: 'A Bible reference link in this note could not be verified',
        }),
      },
    );
    const badTarget = await postNote({
      expectedRevision: 3,
      targetAnchor: { ...anchor, quote: secret('note-target-quote') },
      content: link(reference.label),
    });
    await expectLogged(
      badTarget,
      { method: 'POST', route: notesRoute, status: 422 },
      {
        errorType: 'AnchorInvalidError',
        body: envelope({
          code: 'ANCHOR_QUOTE_MISMATCH',
          message: 'The selected text does not match this translation',
        }),
      },
    );
  });

  it('logs typed graph nodes (BIB-25) without node text, citations, excerpts, URLs, labels, passages, ids, or keys', async () => {
    const created = await withPrivateChannels(http().post('/v1/studies'), cookie)
      .send({ blank: true })
      .expect(201);
    const nodeStudyId = track((created.body as { studyId: string }).studyId);
    const listRoute = '/v1/studies/:studyId/nodes';
    const itemRoute = '/v1/studies/:studyId/nodes/:nodeId';
    const send = (method: 'get' | 'post' | 'patch', path: string, body?: object) => {
      const req = withPrivateChannels(
        http()[method](`/v1/studies/${nodeStudyId}/nodes${path}${query()}`),
        cookie,
      ).set('Idempotency-Key', track(randomUUID()));
      return body ? req.send(body) : req;
    };
    // Typed passage input goes to the resolver, never to a node route.
    const edition = await BibleEdition.findOne({ where: { code: 'engwebp' }, rejectOnEmpty: true });
    const passage = await withPrivateChannels(http().post('/v1/bible/resolve'), cookie).send({
      input: secret('passage-input'),
      editionId: edition.id,
    });
    await expectLogged(passage, { method: 'POST', route: '/v1/bible/resolve', status: 200 });

    // Text the owner's own reads return: tracked for the log check only.
    const thought = await send('post', '', {
      expectedRevision: 1,
      type: 'thought',
      text: track(`SENTINEL-node-thought-${randomUUID()}`),
    });
    await expectLogged(thought, { method: 'POST', route: listRoute, status: 201 });
    const thoughtId = track((thought.body as { id: string }).id);
    const source = await send('post', '', {
      expectedRevision: 2,
      type: 'source',
      source: {
        title: track(`SENTINEL-node-source-title-${randomUUID()}`),
        kind: 'web',
        url: track(`https://example.org/SENTINEL-node-url-${randomUUID()}`),
        excerpt: track(`SENTINEL-node-excerpt-${randomUUID()}`),
        excerptKind: 'quotation',
      },
    });
    await expectLogged(source, { method: 'POST', route: listRoute, status: 201 });
    track((source.body as { id: string }).id);

    const badUrl = await send('post', '', {
      expectedRevision: 3,
      type: 'source',
      source: { title: secret('node-bad-title'), kind: 'web', url: `javascript:${secret('url')}` },
    });
    await expectLogged(
      badUrl,
      { method: 'POST', route: listRoute, status: 400 },
      {
        errorType: 'ValidationError',
        body: envelope({
          code: 'VALIDATION',
          message: 'Invalid request',
          fieldErrors: { 'source.url': ['must be an http or https URL without credentials'] },
        }),
      },
    );
    const stale = await send('patch', `/${thoughtId}`, {
      expectedRevision: 7,
      text: secret('node-stale-text'),
    });
    await expectLogged(
      stale,
      { method: 'PATCH', route: itemRoute, status: 409 },
      {
        errorType: 'RevisionConflictError',
        body: envelope({
          code: 'REVISION_CONFLICT',
          message: 'Revision conflict',
          currentRevision: 1,
        }),
      },
    );
    const notEditable = await send('patch', `/${thoughtId}`, {
      expectedRevision: 1,
      observationKind: 'interpretation',
    });
    await expectLogged(
      notEditable,
      { method: 'PATCH', route: itemRoute, status: 422 },
      {
        errorType: 'NodeRuleError',
        body: envelope({
          code: 'NODE_NOT_EDITABLE',
          message: 'This node cannot be edited this way',
        }),
      },
    );
    const edited = await send('patch', `/${thoughtId}`, {
      expectedRevision: 1,
      text: track(`SENTINEL-node-new-text-${randomUUID()}`),
    });
    await expectLogged(edited, { method: 'PATCH', route: itemRoute, status: 200 });
    await expectLogged(await send('get', ''), { method: 'GET', route: listRoute, status: 200 });
    await expectLogged(await send('get', `/${thoughtId}`), {
      method: 'GET',
      route: itemRoute,
      status: 200,
    });
    await expectLogged(
      await send('get', `/${track(randomUUID())}`),
      { method: 'GET', route: itemRoute, status: 404 },
      { errorType: 'NotFoundError', body: NOT_FOUND },
    );
  });

  it('logs conclusion versions and status actions (BIB-30) without statements, reasons, labels, ids, or keys, on success and on refusals', async () => {
    const created = await withPrivateChannels(http().post('/v1/studies'), cookie)
      .send({ blank: true })
      .expect(201);
    const studyId = track((created.body as { studyId: string }).studyId);
    const listRoute = '/v1/studies/:studyId/nodes';
    const itemRoute = '/v1/studies/:studyId/nodes/:nodeId';
    const versionsRoute = '/v1/studies/:studyId/nodes/:nodeId/versions';
    const send = (method: 'get' | 'post' | 'patch', path: string, body?: object) => {
      const req = withPrivateChannels(
        http()[method](`/v1/studies/${studyId}${path}${query()}`),
        cookie,
      ).set('Idempotency-Key', track(randomUUID()));
      return body ? req.send(body) : req;
    };
    const conclusion = await send('post', '/nodes', {
      expectedRevision: 1,
      type: 'conclusion',
      text: track(`SENTINEL-conclusion-statement-${randomUUID()}`),
    });
    await expectLogged(conclusion, { method: 'POST', route: listRoute, status: 201 });
    const conclusionId = track((conclusion.body as { id: string }).id);
    const evidence = await send('post', '/nodes', {
      expectedRevision: 2,
      type: 'observation',
      text: track(`SENTINEL-conclusion-evidence-${randomUUID()}`),
      observationKind: 'textual_observation',
    });
    const evidenceId = track((evidence.body as { id: string }).id);
    const edge = await send('post', '/edges', {
      expectedRevision: 3,
      sourceNodeId: evidenceId,
      targetNodeId: conclusionId,
      type: 'supports',
    });
    track((edge.body as { id: string }).id);

    const supported = await send('patch', `/nodes/${conclusionId}`, {
      expectedRevision: 1,
      status: 'supported',
      changeReason: track(`SENTINEL-conclusion-reason-${randomUUID()}`),
    });
    await expectLogged(supported, { method: 'PATCH', route: itemRoute, status: 200 });
    const stale = await send('patch', `/nodes/${conclusionId}`, {
      expectedRevision: 1,
      status: 'challenged',
      changeReason: secret('conclusion-stale-reason'),
    });
    await expectLogged(
      stale,
      { method: 'PATCH', route: itemRoute, status: 409 },
      {
        errorType: 'RevisionConflictError',
        body: envelope({
          code: 'REVISION_CONFLICT',
          message: 'Revision conflict',
          currentRevision: 2,
        }),
      },
    );
    const noReason = await send('patch', `/nodes/${conclusionId}`, {
      expectedRevision: 2,
      text: secret('conclusion-unexplained-text'),
    });
    await expectLogged(
      noReason,
      { method: 'PATCH', route: itemRoute, status: 400 },
      {
        errorType: 'ValidationError',
        body: envelope({
          code: 'VALIDATION',
          message: 'Invalid request',
          fieldErrors: { changeReason: ['Say why you are making this change'] },
        }),
      },
    );
    const revised = await send('patch', `/nodes/${conclusionId}`, {
      expectedRevision: 2,
      text: track(`SENTINEL-conclusion-new-statement-${randomUUID()}`),
      changeReason: track(`SENTINEL-conclusion-reason-${randomUUID()}`),
    });
    await expectLogged(revised, { method: 'PATCH', route: itemRoute, status: 200 });
    const tentative = await send('patch', `/nodes/${conclusionId}`, {
      expectedRevision: 3,
      status: 'tentative',
      changeReason: track(`SENTINEL-conclusion-tentative-reason-${randomUUID()}`),
    });
    await expectLogged(tentative, { method: 'PATCH', route: itemRoute, status: 200 });
    const again = await send('patch', `/nodes/${conclusionId}`, {
      expectedRevision: 4,
      status: 'tentative',
      changeReason: secret('conclusion-again-reason'),
    });
    await expectLogged(
      again,
      { method: 'PATCH', route: itemRoute, status: 422 },
      {
        errorType: 'NodeRuleError',
        body: envelope({ code: 'NODE_UNCHANGED', message: 'The node already has these values' }),
      },
    );
    const lonely = await send('post', '/nodes', {
      expectedRevision: 4,
      type: 'conclusion',
      text: track(`SENTINEL-conclusion-lonely-${randomUUID()}`),
    });
    const lonelyId = track((lonely.body as { id: string }).id);
    const needsEvidence = await send('patch', `/nodes/${lonelyId}`, {
      expectedRevision: 1,
      status: 'supported',
      changeReason: secret('conclusion-evidence-reason'),
    });
    await expectLogged(
      needsEvidence,
      { method: 'PATCH', route: itemRoute, status: 422 },
      {
        errorType: 'NodeRuleError',
        body: envelope({
          code: 'CONCLUSION_EVIDENCE_REQUIRED',
          message:
            'Connect supporting evidence first: a relationship that supports this conclusion, or one this conclusion is inferred from.',
        }),
      },
    );
    await expectLogged(await send('get', `/nodes/${conclusionId}/versions`), {
      method: 'GET',
      route: versionsRoute,
      status: 200,
    });
    await expectLogged(
      await send('get', `/nodes/${track(randomUUID())}/versions`),
      { method: 'GET', route: versionsRoute, status: 404 },
      { errorType: 'NotFoundError', body: NOT_FOUND },
    );
  });

  it('logs typed relationships (BIB-27) without edge notes, ids, or keys, on success and on refusals', async () => {
    const created = await withPrivateChannels(http().post('/v1/studies'), cookie)
      .send({ blank: true })
      .expect(201);
    const edgeStudyId = track((created.body as { studyId: string }).studyId);
    const listRoute = '/v1/studies/:studyId/edges';
    const itemRoute = '/v1/studies/:studyId/edges/:edgeId';
    const send = (method: 'get' | 'post' | 'patch' | 'delete', path: string, body?: object) => {
      const req = withPrivateChannels(http()[method](`${path}${query()}`), cookie).set(
        'Idempotency-Key',
        track(randomUUID()),
      );
      return body ? req.send(body) : req;
    };
    const edges = `/v1/studies/${edgeStudyId}/edges`;
    const node = async (expectedRevision: number) => {
      const res = await send('post', `/v1/studies/${edgeStudyId}/nodes`, {
        expectedRevision,
        type: 'thought',
        text: track(`SENTINEL-edge-node-${randomUUID()}`),
      }).expect(201);
      return track((res.body as { id: string }).id);
    };
    const a = await node(1);
    const b = await node(2);

    // A note the owner's own reads return: tracked for the log check only.
    const connected = await send('post', edges, {
      expectedRevision: 3,
      sourceNodeId: a,
      targetNodeId: b,
      type: 'supports',
      note: track(`SENTINEL-edge-note-${randomUUID()}`),
    });
    await expectLogged(connected, { method: 'POST', route: listRoute, status: 201 });
    const edgeId = track((connected.body as { id: string }).id);
    const existing = await send('post', edges, {
      expectedRevision: 1,
      sourceNodeId: a,
      targetNodeId: b,
      type: 'supports',
      note: secret('edge-duplicate-note'),
    });
    await expectLogged(existing, { method: 'POST', route: listRoute, status: 200 });
    const selfEdge = await send('post', edges, {
      expectedRevision: 4,
      sourceNodeId: a,
      targetNodeId: a,
      type: 'supports',
      note: secret('edge-self-note'),
    });
    await expectLogged(
      selfEdge,
      { method: 'POST', route: listRoute, status: 400 },
      {
        errorType: 'ValidationError',
        body: envelope({
          code: 'VALIDATION',
          message: 'Invalid request',
          fieldErrors: { targetNodeId: ['Choose two different nodes'] },
        }),
      },
    );
    const notQuestion = await send('post', edges, {
      expectedRevision: 4,
      sourceNodeId: a,
      targetNodeId: b,
      type: 'answers',
      note: secret('edge-rule-note'),
    });
    await expectLogged(
      notQuestion,
      { method: 'POST', route: listRoute, status: 422 },
      {
        errorType: 'EdgeRuleError',
        body: envelope({
          code: 'EDGE_TARGET_NOT_QUESTION',
          message: 'This relationship must point to a question',
        }),
      },
    );
    const stale = await send('patch', `${edges}/${edgeId}`, {
      expectedRevision: 7,
      note: secret('edge-stale-note'),
    });
    await expectLogged(
      stale,
      { method: 'PATCH', route: itemRoute, status: 409 },
      {
        errorType: 'RevisionConflictError',
        body: envelope({
          code: 'REVISION_CONFLICT',
          message: 'Revision conflict',
          currentRevision: 1,
        }),
      },
    );
    const edited = await send('patch', `${edges}/${edgeId}`, {
      expectedRevision: 1,
      note: track(`SENTINEL-edge-new-note-${randomUUID()}`),
    });
    await expectLogged(edited, { method: 'PATCH', route: itemRoute, status: 200 });
    // The list takes only `nodeId` (strict), so no private query channel here: an opaque id only.
    const listed = await withPrivateChannels(http().get(`${edges}?nodeId=${a}`), cookie);
    await expectLogged(listed, { method: 'GET', route: listRoute, status: 200 });
    const unknownKey = await withPrivateChannels(
      http().get(`${edges}?nodeId=${a}&note=${encodeURIComponent(secret('edge-query-note'))}`),
      cookie,
    );
    await expectLogged(
      unknownKey,
      { method: 'GET', route: listRoute, status: 400 },
      {
        errorType: 'ValidationError',
        body: envelope({
          code: 'VALIDATION',
          message: 'Invalid request',
          fieldErrors: expect.any(Object) as Record<string, string[]>,
        }),
      },
    );
    const removed = await send('delete', `${edges}/${edgeId}`, { expectedRevision: 2 });
    await expectLogged(removed, { method: 'DELETE', route: itemRoute, status: 200 });
  });

  it('logs the graph snapshot and position saves (BIB-28) without coordinates, labels, ids or keys, on success and on refusals', async () => {
    const created = await withPrivateChannels(http().post('/v1/studies'), cookie)
      .send({ blank: true })
      .expect(201);
    const graphStudyId = track((created.body as { studyId: string }).studyId);
    const graphRoute = '/v1/studies/:studyId/graph';
    const positionsRoute = '/v1/studies/:studyId/positions';
    const send = (method: 'get' | 'post' | 'patch', path: string, body?: object) => {
      const req = withPrivateChannels(http()[method](`${path}${query()}`), cookie).set(
        'Idempotency-Key',
        track(randomUUID()),
      );
      return body ? req.send(body) : req;
    };
    const node = await send('post', `/v1/studies/${graphStudyId}/nodes`, {
      expectedRevision: 1,
      type: 'thought',
      text: track(`SENTINEL-graph-node-${randomUUID()}`),
    }).expect(201);
    const nodeId = track((node.body as { id: string }).id);
    const positions = `/v1/studies/${graphStudyId}/positions`;
    // Coordinates the owner's own reads return: tracked for the log check only.
    const x = 734519.25;
    const y = -412731.5;
    track(String(x));
    track(String(Math.abs(y)));

    const saved = await send('patch', positions, {
      expectedRevision: 1,
      positions: [{ nodeId, x, y }],
    });
    await expectLogged(saved, { method: 'PATCH', route: positionsRoute, status: 200 });
    const stale = await send('patch', positions, {
      expectedRevision: 1,
      positions: [{ nodeId, x, y }],
    });
    await expectLogged(
      stale,
      { method: 'PATCH', route: positionsRoute, status: 409 },
      {
        errorType: 'RevisionConflictError',
        body: envelope({
          code: 'REVISION_CONFLICT',
          message: 'Revision conflict',
          currentRevision: 2,
        }),
      },
    );
    const absent = await send('patch', positions, {
      expectedRevision: 2,
      positions: [{ nodeId: track(randomUUID()), x, y }],
    });
    await expectLogged(
      absent,
      { method: 'PATCH', route: positionsRoute, status: 404 },
      { errorType: 'NotFoundError', body: NOT_FOUND },
    );
    const invalid = await send('patch', positions, {
      expectedRevision: 2,
      positions: [{ nodeId, x, y, label: secret('position-label') }],
    });
    await expectLogged(
      invalid,
      { method: 'PATCH', route: positionsRoute, status: 400 },
      {
        errorType: 'ValidationError',
        body: envelope({
          code: 'VALIDATION',
          message: 'Invalid request',
          fieldErrors: expect.any(Object) as Record<string, string[]>,
        }),
      },
    );
    const read = await withPrivateChannels(
      http().get(`/v1/studies/${graphStudyId}/graph${query()}`),
      cookie,
    );
    await expectLogged(read, { method: 'GET', route: graphRoute, status: 200 });
    expect((read.body as { positions: unknown }).positions).toStrictEqual([{ nodeId, x, y }]);
  });

  it('logs a request the client aborted with no status, never a default 200', async () => {
    const correlationId = randomUUID();
    // The probe holds its transaction for 1 s; the client gives up after 200 ms.
    const aborted = await withPrivateChannels(
      http().post(`/v1/__test/studies/${studyId}/mutations${query()}`),
      cookie,
    )
      .set('x-correlation-id', correlationId)
      .set('Idempotency-Key', track(randomUUID()))
      .timeout(200)
      .send({ expectedRevision: 2, title: secret('title'), pauseMs: 1000 })
      .then(
        () => 'answered',
        (error: { code?: string; timeout?: number }) => error.timeout ?? error.code,
      );
    expect(aborted).toBe(200);

    const { access, errors } = await linesForId(correlationId, 3000);
    expect(access).toStrictEqual({
      level: 'log',
      pid: expect.any(Number),
      timestamp: expect.any(Number),
      message: 'http_request',
      context: 'HttpRequest',
      method: 'POST',
      route: '/v1/__test/studies/:studyId/mutations',
      status: null,
      durationMs: expect.any(Number),
      correlationId,
      aborted: true,
    });
    expect(errors).toStrictEqual([]);
    // The server still finishes the mutation; wait for its commit before cleanup runs.
    await vi.waitFor(async () => expect((await Study.findByPk(studyId))?.revision).toBe(3), {
      timeout: 3000,
    });
    expect(leaks()).toStrictEqual([]);
  });

  it('keeps the operational metrics and alert lines free of what the requests above carried (BIB-50)', async () => {
    // Every request above (sentinels in paths, queries, headers, cookies and bodies) was counted
    // into the process recorder; write it out as the API does every few seconds.
    await app.get(RequestMetricsFlusher).flush();
    const stored = await OperationalRequestMetric.findAll({
      where: { bucketStart: { [Op.gte]: new Date(Date.now() - 60 * 60 * 1000) } },
      raw: true,
    });
    expect(stored.map((row) => row.route)).toEqual(
      expect.arrayContaining(['/v1/studies/:studyId/exports', 'unmatched']),
    );
    const storedText = JSON.stringify(stored).toLowerCase();
    expect(sentinels.filter((value) => storedText.includes(value.toLowerCase()))).toStrictEqual([]);

    // The worker's evaluator over the same window, logging through this production logger. AI
    // figures are zeroed so every logged number stays short (digit-only secrets are tracked).
    const quietAi: AiOperationalStats = {
      queuedJobs: 0,
      runningJobs: 0,
      oldestEligibleJobSeconds: 0,
      finishedJobs: 0,
      succeededJobs: 0,
      invalidOutputJobs: 0,
      providerFailedJobs: 0,
      windowInputTokens: 0,
      windowOutputTokens: 0,
      windowCostMicros: 0,
      monthSpendMicros: 0,
      monthSpendCapMicros: 0,
    };
    const evaluator = new OperationalAlertsService(app.get<Database>(DATABASE), {
      stats: () => Promise.resolve(quietAi),
    } as unknown as AiOperationsService);
    const { metrics } = await evaluator.evaluate(new Date());
    expect(metrics.requests).toBeGreaterThanOrEqual(stored.length);
    const opsLines = entries().filter(
      (entry) => entry.message === 'ops_metrics' || entry.message === 'ops_alert',
    );
    expect(opsLines.length).toBeGreaterThanOrEqual(1);
    for (const entry of opsLines) {
      for (const [key, value] of Object.entries(entry)) {
        // Numbers, fixed names, and route patterns from the code only.
        if (key === 'route') expect(String(value)).toMatch(/^(\/v1\/[\w/:.-]*|unmatched)$/);
        else expect(typeof value === 'number' || /^[\w-]+$/.test(String(value))).toBe(true);
      }
    }
    expect(leaks()).toStrictEqual([]);
  });

  it('uses one correlation ID per request across header, envelope, and every log line', async () => {
    const supplied = randomUUID();
    const res = await http().get('/v1/me').set('x-correlation-id', supplied).expect(401);
    expect(res.headers[CORRELATION_ID_HEADER.toLowerCase()]).toBe(supplied);
    expect(res.body).toStrictEqual({ ...UNAUTHENTICATED, correlationId: supplied });
    const { access, errors } = await linesFor(res);
    expect([access, ...errors].map((entry) => entry.correlationId)).toStrictEqual([
      supplied,
      supplied,
    ]);
  });

  it('writes only structured lines whose keys are all allowlisted', () => {
    const all = entries();
    const requestLines = all.filter((entry) => entry.message === 'http_request');
    const errorLines = all.filter((entry) => entry.message === 'http_error');
    expect(requestLines.length).toBeGreaterThanOrEqual(17);
    expect(errorLines.length).toBeGreaterThanOrEqual(12);
    for (const entry of requestLines) {
      expect(Object.keys(entry).filter((key) => !ACCESS_KEYS.has(key))).toStrictEqual([]);
    }
    for (const entry of errorLines) {
      expect(Object.keys(entry).filter((key) => !ERROR_KEYS.has(key))).toStrictEqual([]);
    }
    expect(all.filter((entry) => 'console' in entry)).toStrictEqual([]);
    expect(leaks()).toStrictEqual([]);
  });
});
