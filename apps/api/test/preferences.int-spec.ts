import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../src/database/database';
import { DATABASE } from '../src/database/database.module';
import { BibleEdition } from '../src/database/models/bible-edition.model';
import { MutationReceipt } from '../src/database/models/mutation-receipt.model';
import { User } from '../src/database/models/user.model';
import { SessionService } from '../src/modules/identity/session.service';
import { createTestApp } from './app';
import { envelope } from './support/envelopes';

const DEFAULTS = {
  displayName: null,
  timezone: null,
  readingSize: 'standard',
  defaultEditionId: null,
  signInEmails: true,
  reminderEmails: false,
  emailsAvailable: false,
  revision: 1,
};

describe('preferences', () => {
  let app: INestApplication<Server>;
  let editionId: string;
  const users: string[] = [];

  async function signedInUser(): Promise<string> {
    const user = await User.create({ normalizedEmail: `${randomUUID()}@example.test` });
    users.push(user.id);
    const { token } = await app
      .get<Database>(DATABASE)
      .transaction((transaction) => app.get(SessionService).create(user.id, transaction));
    return `ba_session=${token}`;
  }
  const read = async (cookie: string): Promise<Response> =>
    request(app.getHttpServer()).get('/v1/me/preferences').set('Cookie', cookie);
  const save = async (cookie: string, body: object, key = randomUUID()): Promise<Response> =>
    request(app.getHttpServer())
      .put('/v1/me/preferences')
      .set('Cookie', cookie)
      .set('Idempotency-Key', key)
      .send(body);
  const choices = () => ({
    displayName: 'Ada',
    timezone: 'Africa/Lagos',
    readingSize: 'large',
    defaultEditionId: editionId,
    signInEmails: false,
    reminderEmails: true,
  });

  beforeAll(async () => {
    app = await createTestApp();
    editionId = (await BibleEdition.findOne({ rejectOnEmpty: true })).id;
  });
  afterAll(async () => {
    await MutationReceipt.destroy({ where: { ownerId: users } });
    await User.destroy({ where: { id: users } });
    await app.close();
  });

  it('GET /v1/me/preferences and PUT /v1/me/preferences touch only the signed-in user', async () => {
    const alice = await signedInUser();
    const bob = await signedInUser();
    expect((await read(alice)).body).toStrictEqual(DEFAULTS);

    const key = randomUUID();
    const body = { expectedRevision: 1, ...choices() };
    const saved = await save(alice, body, key);
    expect(saved.status).toBe(200);
    expect(saved.body).toStrictEqual({ ...choices(), emailsAvailable: false, revision: 2 });
    // A retry after a lost answer gets that answer again.
    expect((await save(alice, body, key)).body).toStrictEqual(saved.body);
    expect((await read(alice)).body).toStrictEqual(saved.body);
    expect((await read(bob)).body).toStrictEqual(DEFAULTS);

    // An emptied name is no name.
    const cleared = await save(alice, { expectedRevision: 2, ...choices(), displayName: ' ' });
    expect(cleared.body).toStrictEqual({
      ...choices(),
      displayName: null,
      emailsAvailable: false,
      revision: 3,
    });
  });

  it('needs the current revision', async () => {
    const cookie = await signedInUser();
    expect((await save(cookie, choices())).status).toBe(428);
    const stale = await save(cookie, { expectedRevision: 7, ...choices() });
    expect(stale.status).toBe(409);
    expect(stale.body).toStrictEqual(
      envelope({ code: 'REVISION_CONFLICT', message: 'Revision conflict', currentRevision: 1 }),
    );
    expect((await read(cookie)).body).toStrictEqual(DEFAULTS);
  });

  it('refuses a translation that does not exist, saving nothing', async () => {
    const cookie = await signedInUser();
    const res = await save(cookie, {
      expectedRevision: 1,
      ...choices(),
      defaultEditionId: randomUUID(),
    });
    expect(res.status).toBe(400);
    expect(res.body).toStrictEqual(
      envelope({
        code: 'VALIDATION',
        message: 'Invalid request',
        fieldErrors: { defaultEditionId: ['That translation is not available'] },
      }),
    );
    expect((await read(cookie)).body).toStrictEqual(DEFAULTS);
  });
});
