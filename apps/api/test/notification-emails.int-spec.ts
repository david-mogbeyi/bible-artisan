import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { QueryTypes } from 'sequelize';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';
import type { Database } from '../src/database/database';
import { DATABASE } from '../src/database/database.module';
import { AuthChallenge } from '../src/database/models/auth-challenge.model';
import { AuthSession } from '../src/database/models/auth-session.model';
import { NotificationEmail } from '../src/database/models/notification-email.model';
import { Study } from '../src/database/models/study.model';
import { User } from '../src/database/models/user.model';
import {
  EMAIL_SENDER,
  type EmailMessage,
  EmailNotSentError,
  type EmailSender,
} from '../src/modules/identity/email/email-sender';
import { NotificationEmailDispatcher } from '../src/modules/identity/email/notification-email.dispatcher';
import { NotificationEmailService } from '../src/modules/identity/email/notification-email.service';
import { GoogleAuthService } from '../src/modules/identity/google/google-auth.service';
import { StudyReminderService } from '../src/modules/study/reminders/study-reminder.service';
import { createTestApp } from './app';
import { codeAt, fromBase32 } from './support/authenticator';

const PASSWORD = 'correct horse battery';
const CHROME =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0';

class RecordingSender implements EmailSender {
  sent: (EmailMessage & { key: string })[] = [];
  failing = false;
  async send(message: EmailMessage, key: string): Promise<void> {
    if (this.failing) throw new EmailNotSentError(503);
    this.sent.push({ ...message, key });
    return Promise.resolve();
  }
}

describe('notification emails', () => {
  const sender = new RecordingSender();
  let app: INestApplication<Server>;
  let db: Database;
  let dispatcher: NotificationEmailDispatcher;
  let reminders: StudyReminderService;
  const emails: string[] = [];

  const http = (): ReturnType<typeof request> => request(app.getHttpServer());
  const newEmail = (): string => {
    const email = `${randomUUID()}@example.test`;
    emails.push(email);
    return email;
  };
  const cookieOf = (res: Response): string =>
    /^ba_session=[^;]+/.exec(String(res.headers['set-cookie']))?.[0] ?? '';

  async function account({ confirmed = true } = {}): Promise<{
    id: string;
    email: string;
    cookie: string;
  }> {
    const email = newEmail();
    const res = await http()
      .post('/v1/auth/password/sign-up')
      .set('User-Agent', CHROME)
      .send({ email, password: PASSWORD })
      .expect(201);
    const { id } = res.body as { id: string };
    if (confirmed) await User.update({ authSubject: `test-${id}` }, { where: { id } });
    return { id, email, cookie: cookieOf(res) };
  }
  const signIn = (email: string, userAgent: string): Promise<Response> =>
    http()
      .post('/v1/auth/password/sign-in')
      .set('User-Agent', userAgent)
      .send({ email, password: PASSWORD })
      .expect(200)
      .then((res) => res);
  const queued = async (userId: string): Promise<string[]> =>
    (await NotificationEmail.findAll({ where: { userId }, order: [['createdAt', 'ASC']] })).map(
      (email) => email.kind,
    );
  /** What a pass sends to `email`. */
  async function delivered(email: string): Promise<{ subject: string; text: string }[]> {
    await dispatcher.dispatch();
    return sender.sent
      .filter((message) => message.to === email)
      .map(({ subject, text }) => ({ subject, text }));
  }

  beforeAll(async () => {
    app = await createTestApp(AppModule, {
      override: (builder) => builder.overrideProvider(EMAIL_SENDER).useValue(sender),
    });
    db = app.get<Database>(DATABASE);
    dispatcher = app.get(NotificationEmailDispatcher);
    reminders = new StudyReminderService(db, app.get(NotificationEmailService));
  });
  beforeEach(() => {
    sender.sent = [];
    sender.failing = false;
  });
  afterAll(async () => {
    await AuthChallenge.destroy({ where: { normalizedEmail: emails } });
    const users = await User.findAll({ where: { normalizedEmail: emails } });
    await Study.destroy({ where: { ownerId: users.map((user) => user.id) } });
    await User.destroy({ where: { normalizedEmail: emails } });
    await app.close();
  });

  it('tells of a sign-in on a new device once, and not of one on a known device', async () => {
    const alice = await account();
    await signIn(alice.email, CHROME);
    expect(await queued(alice.id)).toStrictEqual([]);
    await signIn(alice.email, FIREFOX);
    await signIn(alice.email, FIREFOX);
    expect(await queued(alice.id)).toStrictEqual(['new_sign_in']);

    const [message] = await delivered(alice.email);
    expect(message?.subject).toBe('New sign-in to Bible Artisan');
    expect(message?.text).toContain('was signed in to on Firefox on Windows.');
    // Sent, so no longer kept.
    expect(await queued(alice.id)).toStrictEqual([]);
  });

  it('sends nothing to an address nobody confirmed, nor sign-ins the user turned off', async () => {
    const unconfirmed = await account({ confirmed: false });
    await signIn(unconfirmed.email, FIREFOX);
    const quiet = await account();
    await User.update({ signInEmails: false }, { where: { id: quiet.id } });
    await signIn(quiet.email, FIREFOX);
    expect([await queued(unconfirmed.id), await queued(quiet.id)]).toStrictEqual([[], []]);
  });

  it('tells the address an account leaves, and only its own user', async () => {
    const alice = await account();
    const bob = await account();
    const email = newEmail();
    const started = await http()
      .post('/v1/me/email/start')
      .set('Cookie', alice.cookie)
      .send({ email, password: PASSWORD })
      .expect(202);
    const { challengeId } = started.body as { challengeId: string };
    await http()
      .put('/v1/me/email')
      .set('Cookie', alice.cookie)
      .send({ challengeId, code: '0000', password: PASSWORD })
      .expect(200);
    expect((await delivered(alice.email)).map((m) => m.subject)).toStrictEqual([
      'Your Bible Artisan email was changed',
    ]);
    expect([await delivered(email), await delivered(bob.email)]).toStrictEqual([[], []]);
  });

  it('tells of a new password, changed in Settings or with an emailed code', async () => {
    const alice = await account();
    await http()
      .put('/v1/me/password')
      .set('Cookie', alice.cookie)
      .send({ currentPassword: 'not the password', newPassword: 'a brand new password' })
      .expect(422);
    expect(await queued(alice.id)).toStrictEqual([]);
    await http()
      .put('/v1/me/password')
      .set('Cookie', alice.cookie)
      .send({ currentPassword: PASSWORD, newPassword: 'a brand new password' })
      .expect(204);
    const started = await http()
      .post('/v1/auth/otp/start')
      .send({ email: alice.email })
      .expect(202);
    const { challengeId } = started.body as { challengeId: string };
    await http()
      .post('/v1/auth/password/reset')
      .send({ challengeId, code: '0000', password: PASSWORD })
      .expect(200);
    expect(await queued(alice.id)).toStrictEqual(['password_changed', 'password_changed']);
  });

  it('tells of two-step sign-in turned on and off', async () => {
    const alice = await account();
    const send = async (method: 'post' | 'put' | 'delete', path: string, body: object) =>
      (await http()[method](path).set('Cookie', alice.cookie).send(body)).body as {
        secret: string;
        recoveryCodes: string[];
      };
    const { secret } = await send('post', '/v1/me/two-step/start', { password: PASSWORD });
    const code = codeAt(fromBase32(secret));
    const { recoveryCodes } = await send('put', '/v1/me/two-step', { code });
    await send('delete', '/v1/me/two-step', { password: PASSWORD, code: recoveryCodes[0] });
    const sent = await delivered(alice.email);
    expect(sent.map((m) => m.subject).sort()).toStrictEqual([
      'Two-step sign-in is off',
      'Two-step sign-in is on',
    ]);
    expect(JSON.stringify(sent)).not.toContain(recoveryCodes[1]);
  });

  it('tells of Google connected and disconnected, and of a new device that used it', async () => {
    const alice = await account();
    const google = app.get(GoogleAuthService);
    const identity = { subject: randomUUID(), email: newEmail(), emailVerified: true };
    const session = await AuthSession.findOne({
      where: { userId: alice.id },
      rejectOnEmpty: true,
    });
    await google.connect({ userId: alice.id, sessionId: session.id }, identity);
    await google.signIn(identity, { presentedToken: undefined, deviceLabel: 'Chrome on Mac' });
    await google.signIn(identity, { presentedToken: undefined, deviceLabel: 'Firefox on Windows' });
    await google.disconnect(alice.id, session.id);
    // Nothing is connected any more, so there is nothing to tell.
    await google.disconnect(alice.id, session.id);
    const sent = await delivered(alice.email);
    expect(sent.map((m) => m.subject).sort()).toStrictEqual([
      'Google sign-in was connected',
      'Google sign-in was disconnected',
      'New sign-in to Bible Artisan',
    ]);
    expect(JSON.stringify(sent)).not.toContain(identity.email);
  });

  it('keeps an email that was refused for a later try, under the same key, for a day', async () => {
    const alice = await account();
    await signIn(alice.email, FIREFOX);
    const find = () => NotificationEmail.findOne({ where: { userId: alice.id } });
    const { id } = (await find()) as NotificationEmail;
    sender.failing = true;
    await dispatcher.dispatch();
    const kept = await find();
    expect([kept?.id, kept?.attemptCount]).toStrictEqual([id, 1]);
    expect(kept?.nextAttemptAt.getTime()).toBeGreaterThan(Date.now() + 30_000);

    sender.failing = false;
    expect(await delivered(alice.email)).toStrictEqual([]); // not due yet
    await NotificationEmail.update({ nextAttemptAt: new Date(0) }, { where: { id } });
    await Promise.all([dispatcher.dispatch(), dispatcher.dispatch()]);
    expect(sender.sent.filter((m) => m.key === id)).toHaveLength(1);
    expect(await find()).toBeNull();

    // The model's own defaults, and the end of trying.
    const old = await NotificationEmail.create({
      userId: alice.id,
      kind: 'password_changed',
      recipient: alice.email,
      createdAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
    });
    expect([old.attemptCount, old.deviceLabel]).toStrictEqual([0, null]);
    expect((await delivered(alice.email)).map((m) => m.subject)).toStrictEqual([
      'New sign-in to Bible Artisan',
    ]);
    expect(await find()).toBeNull();
  });

  it('reminds weekly, only who asked, while their studies wait', async () => {
    const waiting = await account();
    const busy = await account();
    const silent = await account();
    const longGone = await account();
    const none = await account();
    const asked = [waiting, busy, longGone, none].map((user) => user.id);
    await User.update({ reminderEmails: true }, { where: { id: asked } });
    const ago = async (ownerId: string, days: number): Promise<void> => {
      const study = await Study.create({ ownerId, title: 'Placeholder title' });
      await db.query(
        `UPDATE study SET last_activity_at = now() - $2 * interval '1 day' WHERE id = $1`,
        { bind: [study.id, days], type: QueryTypes.UPDATE },
      );
    };
    await ago(waiting.id, 8);
    await ago(busy.id, 8);
    await ago(busy.id, 1);
    await ago(silent.id, 8);
    await ago(longGone.id, 60);

    await reminders.remind();
    await reminders.remind();
    const counts = await Promise.all(
      [waiting, busy, silent, longGone, none].map(async (user) => (await queued(user.id)).length),
    );
    expect(counts).toStrictEqual([1, 0, 0, 0, 0]);
    const [message] = await delivered(waiting.email);
    expect(message?.subject).toBe('Pick up your Bible study');
    expect(message?.text).not.toContain('Placeholder title');

    await User.update(
      { lastReminderAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000) },
      { where: { id: waiting.id } },
    );
    await reminders.remind();
    expect(await queued(waiting.id)).toStrictEqual(['study_reminder']);
  });
});

describe('without an email service', () => {
  it('queues nothing and says so in the preferences', async () => {
    const app = await createTestApp();
    const email = `${randomUUID()}@example.test`;
    try {
      const send = request(app.getHttpServer());
      const { body, headers } = await send
        .post('/v1/auth/password/sign-up')
        .send({ email, password: PASSWORD })
        .expect(201);
      const { id } = body as { id: string };
      await User.update({ authSubject: `test-${id}` }, { where: { id } });
      await request(app.getHttpServer())
        .post('/v1/auth/password/sign-in')
        .set('User-Agent', FIREFOX)
        .send({ email, password: PASSWORD })
        .expect(200);
      expect(await NotificationEmail.count({ where: { userId: id } })).toBe(0);
      const res = await request(app.getHttpServer())
        .get('/v1/me/preferences')
        .set('Cookie', /^ba_session=[^;]+/.exec(String(headers['set-cookie']))?.[0] ?? '');
      expect((res.body as { emailsAvailable: boolean }).emailsAvailable).toBe(false);
    } finally {
      await User.destroy({ where: { normalizedEmail: email } });
      await app.close();
    }
  });
});
