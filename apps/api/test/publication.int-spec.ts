import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type {
  CaptureAnchorResponse,
  ConvertNodeResponse,
  CreateEdgeResponse,
  CreateNodeResponse,
  CreateNoteResponse,
  CreateStudyResponse,
  DuplicateStudyResponse,
  NoteDocument,
  PublicationMutationResponse,
  PublicationPreview,
  PublicationResponse,
  PublishedStudy,
  ResolveReferenceResponse,
} from '@bible-artisan/contracts';
import { Op } from 'sequelize';
import request, { type Response } from 'supertest';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from 'vitest';
import type { Database } from '../src/database/database';
import { DATABASE } from '../src/database/database.module';
import { BibleEdition } from '../src/database/models/bible-edition.model';
import { BibleVerse } from '../src/database/models/bible-verse.model';
import { MutationReceipt } from '../src/database/models/mutation-receipt.model';
import { StudyEvent } from '../src/database/models/study-event.model';
import { StudyNode } from '../src/database/models/study-node.model';
import { StudyPublication } from '../src/database/models/study-publication.model';
import { Study } from '../src/database/models/study.model';
import { User } from '../src/database/models/user.model';
import { ENGWEBP_RELEASE } from '../src/modules/bible-content/corpus/engwebp-release';
import { SessionService } from '../src/modules/identity/session.service';
import { PublicRateLimit } from '../src/modules/publishing/public-rate-limit';
import {
  DEFAULT_SAFETY_LIMITS,
  SAFETY_LIMITS,
  type SafetyLimits,
} from '../src/modules/study/safety-limits';
import { createTestApp } from './app';
import { envelope, NOT_FOUND, UNAUTHENTICATED } from './support/envelopes';

interface Owner {
  user: User;
  cookie: string;
}
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

const ANY_UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const PUBLIC_ID = /^[A-Za-z0-9_-]{22}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const link: unknown = {
  publicId: expect.stringMatching(PUBLIC_ID),
  publishedAt: expect.stringMatching(ISO),
};

const STUDIES = '/v1/studies';
// Literal `/v1/…` templates: the route inventory finds a cross-user test's path through them.
const publicationPath = (studyId: string): string => `/v1/studies/${studyId}/publication`;
const previewPath = (studyId: string): string => `/v1/studies/${studyId}/publication/preview`;
const publicPath = (publicId: string): string => `/v1/public/studies/${publicId}`;

const conflict = (currentRevision: number) =>
  envelope({ code: 'REVISION_CONFLICT', message: 'Revision conflict', currentRevision });
const PREVIEW_STALE = envelope({
  code: 'PUBLICATION_PREVIEW_STALE',
  message: 'The study changed since this preview. Look at it again',
});
const EMPTY = envelope({
  code: 'PUBLICATION_EMPTY',
  message: 'Share at least one step to publish',
});
const NOT_PUBLISHED = envelope({
  code: 'PUBLICATION_NOT_PUBLISHED',
  message: 'This study is not published',
});
const TRASHED = envelope({
  code: 'STUDY_TRASHED',
  message: 'This study is in the trash. Restore it to make changes',
});
const REVISION_MISSING = envelope({
  code: 'REVISION_MISSING',
  message: 'expectedRevision is required',
});

const text = (words: string): NoteDocument => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: words }] }],
});

/** ADR 0004: publishing a study, and what anyone with the link can read. */
describe('published studies (ADR 0004)', () => {
  let app: INestApplication<Server>;
  let db: Database;
  let alice: Owner;
  let bob: Owner;
  let editionId: string;
  let counted: MockInstance;
  const userIds: string[] = [];
  const limits: SafetyLimits = { ...DEFAULT_SAFETY_LIMITS, storageMeasureTtlMs: 0 };

  async function signedInUser(values: object = {}): Promise<Owner> {
    const user = await User.create({ normalizedEmail: `${randomUUID()}@example.test`, ...values });
    userIds.push(user.id);
    const { token } = await db.transaction((transaction) =>
      app.get(SessionService).create(user.id, transaction),
    );
    return { user, cookie: `ba_session=${token}` };
  }

  function send(
    owner: Owner | null,
    method: Method,
    path: string,
    body?: unknown,
    key?: string,
  ): Promise<Response> {
    let req = request(app.getHttpServer())[method](path);
    if (owner) req = req.set('Cookie', owner.cookie);
    if (key !== undefined) req = req.set('Idempotency-Key', key);
    if (body !== undefined) req = req.send(body as object);
    return req.then((res) => res);
  }

  const answer = (res: Response): unknown[] => [res.status, res.body];

  /** Sends a request that must succeed and returns its body. */
  async function ok<T>(owner: Owner, method: Method, path: string, body?: unknown): Promise<T> {
    const res = await send(owner, method, path, body);
    if (res.status >= 300) throw new Error(`${method} answered ${res.status} ${res.text}`);
    return res.body as T;
  }

  const studyRow = (id: string) => Study.findByPk(id, { rejectOnEmpty: true });
  const nodeRevision = async (id: string) =>
    (await StudyNode.findByPk(id, { rejectOnEmpty: true })).revision;

  async function reference(input: string) {
    const body = await ok<ResolveReferenceResponse>(alice, 'post', '/v1/bible/resolve', {
      input,
      editionId,
    });
    if (body.outcome !== 'resolved') throw new Error('expected a resolved reference');
    return body.reference;
  }

  async function newStudy(owner: Owner, body: object = { blank: true }): Promise<string> {
    return (await ok<CreateStudyResponse>(owner, 'post', STUDIES, body)).studyId;
  }

  async function addNode(owner: Owner, studyId: string, body: object): Promise<string> {
    const { revision: expectedRevision } = await studyRow(studyId);
    const path = `${STUDIES}/${studyId}/nodes`;
    return (await ok<CreateNodeResponse>(owner, 'post', path, { expectedRevision, ...body })).id;
  }
  const thought = (studyId: string, words: string): Promise<string> =>
    addNode(alice, studyId, { type: 'thought', text: words });

  async function connect(studyId: string, from: string, to: string, note?: string) {
    const { revision: expectedRevision } = await studyRow(studyId);
    return ok<CreateEdgeResponse>(alice, 'post', `${STUDIES}/${studyId}/edges`, {
      expectedRevision,
      sourceNodeId: from,
      targetNodeId: to,
      type: 'supports',
      ...(note === undefined ? {} : { note }),
    });
  }

  async function addNote(studyId: string, targetNodeId: string, content: NoteDocument) {
    const { revision: expectedRevision } = await studyRow(studyId);
    const path = `${STUDIES}/${studyId}/notes`;
    const body = { expectedRevision, targetNodeId, content };
    return (await ok<CreateNoteResponse>(alice, 'post', path, body)).id;
  }

  async function editNode(studyId: string, nodeId: string, body: object) {
    await ok(alice, 'patch', `${STUDIES}/${studyId}/nodes/${nodeId}`, {
      expectedRevision: await nodeRevision(nodeId),
      ...body,
    });
  }

  const publicationOf = (studyId: string) =>
    ok<PublicationResponse>(alice, 'get', publicationPath(studyId));
  const previewOf = (studyId: string) => ok<PublicationPreview>(alice, 'get', previewPath(studyId));

  /** Saves the choices as they stand with `values` changed, as the publish screen does. */
  async function save(studyId: string, values: object = {}) {
    const now = await publicationOf(studyId);
    const ids = (setting: string) => now.steps.filter((step) => step.setting === setting);
    return ok<PublicationMutationResponse>(alice, 'put', publicationPath(studyId), {
      expectedRevision: now.revision,
      title: now.title,
      authorName: now.authorName,
      introduction: now.introduction,
      closingWords: now.closingWords,
      privateNodeIds: [...new Set(ids('private').map((step) => step.nodeId))],
      journeyStepIds: ids('journey').map((step) => step.id),
      lesson: now.lesson,
      setAside: now.setAside,
      includedNoteIds: now.notes.filter((note) => note.included).map((note) => note.id),
      ...values,
    });
  }

  /** Publishes the saved choices as the author would: previewed first. Returns the link id. */
  async function publish(studyId: string): Promise<string> {
    const { revision: expectedRevision, digest } = await previewOf(studyId);
    const { published } = await ok<PublicationMutationResponse>(
      alice,
      'post',
      publicationPath(studyId),
      { expectedRevision, digest },
    );
    if (!published) throw new Error('expected a published study');
    return published.publicId;
  }

  const read = (publicId: string) => send(null, 'get', publicPath(publicId));
  async function published(publicId: string): Promise<PublishedStudy> {
    const res = await read(publicId);
    expect(res.status).toBe(200);
    return res.body as PublishedStudy;
  }
  const words = (study: PublishedStudy) =>
    study.nodes.map((node) => ('text' in node ? node.text : node.type));

  beforeAll(async () => {
    app = await createTestApp(undefined, {
      override: (builder) => builder.overrideProvider(SAFETY_LIMITS).useValue(limits),
    });
    db = app.get<Database>(DATABASE);
    const edition = await BibleEdition.findOne({
      where: {
        code: ENGWEBP_RELEASE.code,
        sourceRelease: ENGWEBP_RELEASE.sourceRelease,
        activatedAt: { [Op.ne]: null },
      },
      rejectOnEmpty: true,
    });
    editionId = edition.id;
    alice = await signedInUser({ displayName: 'SECRET display name' });
    bob = await signedInUser();
    // Every test reads from one address; the limit has its own test.
    counted = vi.spyOn(app.get(PublicRateLimit), 'count').mockReturnValue(undefined);
  });

  afterEach(() => {
    Object.assign(limits, DEFAULT_SAFETY_LIMITS, { storageMeasureTtlMs: 0 });
  });

  afterAll(async () => {
    await User.destroy({ where: { id: userIds } });
    await app.close();
  });

  it('publishes only what is shared: no private text, stored id, email or date reaches a reader', async () => {
    const romans = await reference('Romans 9:1');
    const studyId = await newStudy(alice, {
      title: 'SECRET title',
      question: 'SECRET question',
      startingReferenceId: romans.id,
    });
    await ok(alice, 'patch', `${STUDIES}/${studyId}`, {
      expectedRevision: (await studyRow(studyId)).revision,
      description: 'SECRET description',
      tags: { add: ['SECRET tag'] },
    });
    const shared = await addNode(alice, studyId, {
      type: 'observation',
      text: 'Paul appeals to his conscience',
      observationKind: 'textual_observation',
    });
    const conclusion = await addNode(alice, studyId, {
      type: 'conclusion',
      text: 'Conscience is a witness',
    });
    const kept = await thought(studyId, 'SECRET private thought');
    const deleted = await thought(studyId, 'SECRET deleted thought');
    await ok(alice, 'delete', `${STUDIES}/${studyId}/nodes/${deleted}`, { expectedRevision: 1 });
    await connect(studyId, shared, conclusion, 'It names conscience');
    await connect(studyId, kept, conclusion, 'SECRET link note');
    const included = await addNote(studyId, shared, {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Compare ' },
            { type: 'nodeMention', attrs: { nodeId: kept, label: 'SECRET private thought' } },
          ],
        },
      ],
    });
    await addNote(studyId, shared, text('SECRET note on a shared node'));
    await addNote(studyId, kept, text('SECRET note on a private node'));
    const verse = await BibleVerse.findOne({
      where: { editionId, bookCode: 'ROM', chapter: 9, verse: 1 },
      rejectOnEmpty: true,
    });
    const { anchor } = await ok<CaptureAnchorResponse>(alice, 'post', '/v1/bible/anchors', {
      kind: 'verses',
      editionId,
      bookCode: 'ROM',
      segments: [{ chapter: 9, verse: 1, start: 0, end: Array.from(verse.text).length }],
      quote: verse.text,
    });
    await ok(alice, 'post', `${STUDIES}/${studyId}/annotations`, {
      expectedRevision: (await studyRow(studyId)).revision,
      anchor,
      colorToken: 'yellow',
      label: 'SECRET highlight',
    });

    const question = (await publicationOf(studyId)).steps.find((step) => step.type === 'question');
    await save(studyId, {
      title: 'Conscience in Romans',
      authorName: 'A. Reader',
      introduction: 'SECRET introduction without a lesson',
      privateNodeIds: [kept, question?.nodeId],
      includedNoteIds: [included],
    });
    const preview = await previewOf(studyId);
    const res = await read(await publish(studyId));
    expect([res.status, res.headers['cache-control'], res.headers['x-robots-tag']]).toStrictEqual([
      200,
      'no-store',
      'noindex, nofollow',
    ]);
    // What was previewed is what is served.
    expect(res.body).toStrictEqual(preview.study);

    const year = String(new Date().getUTCFullYear());
    for (const body of [res.text, JSON.stringify(preview.study)]) {
      expect(body).not.toContain('SECRET');
      expect(body).not.toMatch(ANY_UUID);
      expect(body).not.toContain('@example.test');
      expect(body).not.toContain(year);
    }
    const common = { fromAi: false, picture: null, position: null };
    expect(res.body).toStrictEqual({
      schemaVersion: 1,
      title: 'Conscience in Romans',
      authorName: 'A. Reader',
      introduction: null,
      closingWords: null,
      nodes: [
        {
          ...common,
          id: 'n1',
          type: 'scripture',
          notes: [],
          label: romans.label,
          edition: {
            abbreviation: expect.any(String),
            name: expect.any(String),
            attribution: expect.stringContaining('public domain'),
            noticeUrl: expect.stringMatching(/^https:\/\//),
          },
          verses: [{ chapter: 9, verse: 1, text: verse.text }],
        },
        {
          ...common,
          id: 'n2',
          type: 'observation',
          text: 'Paul appeals to his conscience',
          notes: [
            {
              type: 'doc',
              content: [
                {
                  type: 'paragraph',
                  content: [
                    { type: 'text', text: 'Compare ' },
                    { type: 'text', text: 'another node' },
                  ],
                },
              ],
            },
          ],
        },
        { ...common, id: 'n3', type: 'conclusion', notes: [] },
      ],
      links: [
        {
          id: 'l1',
          from: 'n2',
          to: 'n3',
          type: 'supports',
          note: 'It names conscience',
          fromAi: false,
        },
      ],
      steps: [
        { id: 's1', nodeId: 'n1', change: null, conclusion: null },
        { id: 's2', nodeId: 'n2', change: null, conclusion: null },
        {
          id: 's3',
          nodeId: 'n3',
          change: null,
          conclusion: {
            text: 'Conscience is a witness',
            status: 'tentative',
            established: false,
            reason: null,
          },
        },
      ],
      journey: [
        { stepId: 's1', linkIds: [] },
        { stepId: 's2', linkIds: [] },
        { stepId: 's3', linkIds: ['l1'] },
      ],
      lesson: [],
    });
  });

  it('changes nothing in public until an update, which leaves out what is new until it is shared', async () => {
    const studyId = await newStudy(alice);
    const first = await thought(studyId, 'First');
    const second = await thought(studyId, 'Second');
    const publicId = await publish(studyId);
    const before = await published(publicId);
    expect(words(before)).toStrictEqual(['First', 'Second']);

    await editNode(studyId, first, { text: 'First, reworded' });
    await thought(studyId, 'Third');
    await connect(studyId, first, second);
    expect(await published(publicId)).toStrictEqual(before);

    const { changes, study } = await previewOf(studyId);
    expect(changes).toStrictEqual([
      { kind: 'wording', text: 'First, reworded' },
      { kind: 'link_added', text: '“First, reworded” supports “Second”' },
    ]);
    // Updating keeps the link.
    expect(await publish(studyId)).toBe(publicId);
    expect(await published(publicId)).toStrictEqual(study);
    expect(words(study)).toStrictEqual(['First, reworded', 'Second']);

    const { steps } = await publicationOf(studyId);
    expect(steps.map((step) => [step.label, step.setting])).toStrictEqual([
      ['First, reworded', 'journey'],
      ['Second', 'journey'],
      ['Third', null],
    ]);
    await save(studyId, { journeyStepIds: steps.map((step) => step.id) });
    await publish(studyId);
    expect(words(await published(publicId))).toStrictEqual(['First, reworded', 'Second', 'Third']);
  });

  it('publishes a lesson in the order the author chose, with its own words', async () => {
    const studyId = await newStudy(alice);
    await thought(studyId, 'First');
    await thought(studyId, 'Second');
    const [first, second] = (await publicationOf(studyId)).steps;
    await save(studyId, {
      introduction: 'Welcome',
      closingWords: 'Go in peace',
      journeyStepIds: [],
      lesson: [
        { stepId: second?.id, why: 'Start here' },
        { stepId: first?.id, why: '' },
      ],
    });
    expect(await published(await publish(studyId))).toMatchObject({
      introduction: 'Welcome',
      closingWords: 'Go in peace',
      journey: [
        { stepId: 's1', linkIds: [] },
        { stepId: 's2', linkIds: [] },
      ],
      lesson: [
        { stepId: 's2', linkIds: [], why: 'Start here' },
        { stepId: 's1', linkIds: [], why: null },
      ],
    });
  });

  it('keeps the words of a step taken out of the lesson for the author, and from readers', async () => {
    const studyId = await newStudy(alice);
    await thought(studyId, 'First');
    await thought(studyId, 'Second');
    const [first, second] = (await publicationOf(studyId)).steps;
    if (!first || !second) throw new Error('expected two steps');
    const setAside = [{ stepId: second.id, why: 'SECRET words' }];
    await save(studyId, {
      journeyStepIds: [second.id],
      lesson: [{ stepId: first.id, why: '' }],
      setAside,
    });
    expect((await publicationOf(studyId)).setAside).toStrictEqual(setAside);
    expect(JSON.stringify(await previewOf(studyId))).not.toContain('SECRET');
    expect(JSON.stringify(await published(await publish(studyId)))).not.toContain('SECRET');
    expect((await publicationOf(studyId)).setAside).toStrictEqual(setAside);

    // A lesson step that is Private is out of the lesson too, words and all.
    await save(studyId, {
      privateNodeIds: [second.nodeId],
      journeyStepIds: [first.id],
      lesson: setAside,
      setAside: [],
    });
    expect(await publicationOf(studyId)).toMatchObject({ lesson: [], setAside });
  });

  it('keeps those words through "Change to…", a save in between, and its undo', async () => {
    const studyId = await newStudy(alice);
    const nodeId = await thought(studyId, 'First');
    const [first] = (await publicationOf(studyId)).steps;
    if (!first) throw new Error('expected a step');
    const written = [{ stepId: first.id, why: 'Start here' }];
    await save(studyId, { journeyStepIds: [], lesson: written });
    const changed = await ok<ConvertNodeResponse>(
      alice,
      'post',
      `${STUDIES}/${studyId}/nodes/${nodeId}/convert`,
      {
        expectedRevision: await nodeRevision(nodeId),
        keepOriginal: false,
        to: { type: 'question', text: 'First?' },
      },
    );
    await save(studyId);
    await save(studyId);
    expect(await publicationOf(studyId)).toMatchObject({ lesson: [], setAside: [] });
    await ok(alice, 'post', `${STUDIES}/${studyId}/nodes/${nodeId}/restore`, {
      expectedRevision: await nodeRevision(nodeId),
      inPlaceOf: { nodeId: changed.id, expectedRevision: await nodeRevision(changed.id) },
    });
    expect(await publicationOf(studyId)).toMatchObject({ lesson: [], setAside: written });
    // Now that the author can see it, clearing it clears it.
    await save(studyId, { setAside: [] });
    expect((await publicationOf(studyId)).setAside).toStrictEqual([]);
  });

  it('keeps a node private through "Change to…", its undo, and a save in between', async () => {
    const studyId = await newStudy(alice);
    await thought(studyId, 'Shared');
    const secret = await thought(studyId, 'Kept back');
    await save(studyId, { privateNodeIds: [secret], journeyStepIds: [] });

    const changed = await ok<ConvertNodeResponse>(
      alice,
      'post',
      `${STUDIES}/${studyId}/nodes/${secret}/convert`,
      {
        expectedRevision: await nodeRevision(secret),
        keepOriginal: false,
        to: { type: 'question', text: 'Kept back?' },
      },
    );
    const settings = async () =>
      (await publicationOf(studyId)).steps.map((step) => [step.label, step.setting]);
    expect(await settings()).toStrictEqual([
      ['Shared', 'journey'],
      ['Kept back?', 'private'],
    ]);
    // A save that no longer lists the deleted original must not forget it.
    await save(studyId, { privateNodeIds: [] });
    await ok(alice, 'post', `${STUDIES}/${studyId}/nodes/${secret}/restore`, {
      expectedRevision: await nodeRevision(secret),
      inPlaceOf: { nodeId: changed.id, expectedRevision: await nodeRevision(changed.id) },
    });
    expect(await settings()).toStrictEqual([
      ['Shared', 'journey'],
      ['Kept back', 'private'],
    ]);
    expect(words(await published(await publish(studyId)))).toStrictEqual(['Shared']);
  });

  it('stops serving at once when unpublished, trashed or its account is deleted, and never says why', async () => {
    const missing = [404, NOT_FOUND];
    expect(answer(await read('A'.repeat(22)))).toStrictEqual(missing);
    expect(answer(await read('not a link id'))).toStrictEqual(missing);

    const studyId = await newStudy(alice);
    await thought(studyId, 'Shared');
    const first = await publish(studyId);
    const { revision } = await publicationOf(studyId);
    const unpublished = await send(alice, 'delete', publicationPath(studyId), {
      expectedRevision: revision,
    });
    expect(answer(unpublished)).toStrictEqual([
      200,
      { studyId, revision: revision + 1, published: null },
    ]);
    const gone = await read(first);
    expect([...answer(gone), gone.headers['cache-control']]).toStrictEqual([
      ...missing,
      'no-store',
    ]);
    const again = await send(alice, 'delete', publicationPath(studyId), {
      expectedRevision: revision + 1,
    });
    expect(answer(again)).toStrictEqual([422, NOT_PUBLISHED]);

    // A new link, and the old one stays dead.
    const second = await publish(studyId);
    expect(second).not.toBe(first);
    expect(answer(await read(first))).toStrictEqual(missing);

    await ok(alice, 'delete', `${STUDIES}/${studyId}`, {
      expectedRevision: (await studyRow(studyId)).revision,
    });
    expect(answer(await read(second))).toStrictEqual(missing);
    await ok(alice, 'post', `${STUDIES}/${studyId}/restore`, {
      expectedRevision: (await studyRow(studyId)).revision,
    });
    // Restoring doesn't publish it again.
    expect(answer(await read(second))).toStrictEqual(missing);
    expect((await publicationOf(studyId)).published).toBeNull();

    const third = await publish(studyId);
    await alice.user.update({ deletionRequestedAt: new Date() });
    expect(answer(await read(third))).toStrictEqual(missing);
    await alice.user.update({ deletionRequestedAt: null });
    expect((await read(third)).status).toBe(200);

    const events = await StudyEvent.findAll({
      where: { studyId, eventType: ['study_published', 'study_unpublished'] },
      order: [['sequence', 'ASC']],
    });
    const counts = { nodeCount: 1, linkCount: 0, stepCount: 1, lessonStepCount: 0 };
    expect(events.map((e) => [e.eventType, e.payloadJson, e.visibility])).toStrictEqual([
      ['study_published', { update: false, ...counts }, 'visible'],
      ['study_unpublished', {}, 'visible'],
      ['study_published', { update: false, ...counts }, 'visible'],
      ['study_unpublished', {}, 'visible'],
      ['study_published', { update: false, ...counts }, 'visible'],
    ]);
  });

  it('refuses to publish a study that changed since its preview', async () => {
    const studyId = await newStudy(alice);
    const nodeId = await thought(studyId, 'Previewed');
    const { revision: expectedRevision, digest } = await previewOf(studyId);
    const seen = { expectedRevision, digest };
    // As ChatGPT or another tab would.
    await editNode(studyId, nodeId, { text: 'Unseen' });
    const attempt = await send(alice, 'post', publicationPath(studyId), seen);
    expect(answer(attempt)).toStrictEqual([409, PREVIEW_STALE]);

    const next = await previewOf(studyId);
    await ok(alice, 'patch', `${STUDIES}/${studyId}/positions`, {
      expectedRevision: 1,
      positions: [{ nodeId, x: 5, y: 6 }],
    });
    const moved = await send(alice, 'post', publicationPath(studyId), {
      expectedRevision: next.revision,
      digest: next.digest,
    });
    expect(answer(moved)).toStrictEqual([409, PREVIEW_STALE]);
    expect((await publicationOf(studyId)).published).toBeNull();
    expect((await published(await publish(studyId))).nodes[0]?.position).toStrictEqual({
      x: 5,
      y: 6,
    });
  });

  it('refuses to publish a note edited since the preview, even an autosave that keeps no version', async () => {
    const studyId = await newStudy(alice);
    const nodeId = await thought(studyId, 'Shared');
    const noteId = await addNote(studyId, nodeId, text('Previewed'));
    const editNote = async (words: string) => {
      const { revision } = await ok<{ revision: number }>(
        alice,
        'get',
        `${STUDIES}/${studyId}/notes/${noteId}`,
      );
      await ok(alice, 'patch', `${STUDIES}/${studyId}/notes/${noteId}`, {
        expectedRevision: revision,
        content: text(words),
      });
    };
    await save(studyId, { includedNoteIds: [noteId] });
    const { revision: expectedRevision, digest } = await previewOf(studyId);
    const { contentRevision } = await studyRow(studyId);
    await editNote('Unseen');
    // The study's revision doesn't tell: what is compared is the copy itself.
    expect((await studyRow(studyId)).contentRevision).toBe(contentRevision);
    const attempt = await send(alice, 'post', publicationPath(studyId), {
      expectedRevision,
      digest,
    });
    expect(answer(attempt)).toStrictEqual([409, PREVIEW_STALE]);
    expect((await publicationOf(studyId)).published).toBeNull();
  });

  it("keeps a node private through a save that didn't know it was back", async () => {
    const studyId = await newStudy(alice);
    await thought(studyId, 'Shared');
    const secret = await thought(studyId, 'Kept back');
    await save(studyId, { privateNodeIds: [secret] });
    await ok(alice, 'delete', `${STUDIES}/${studyId}/nodes/${secret}`, {
      expectedRevision: await nodeRevision(secret),
    });
    // A publish page opened now doesn't list it; it is restored before that page saves.
    const open = await publicationOf(studyId);
    await ok(alice, 'post', `${STUDIES}/${studyId}/nodes/${secret}/restore`, {
      expectedRevision: await nodeRevision(secret),
    });
    const journeyStepIds = open.steps.map((step) => step.id);
    await save(studyId, { privateNodeIds: [], journeyStepIds });
    const settings = async () =>
      (await publicationOf(studyId)).steps.map((step) => [step.label, step.setting]);
    expect(await settings()).toStrictEqual([
      ['Shared', 'journey'],
      ['Kept back', 'private'],
    ]);
    // Sharing it by name is what shares it.
    const all = (await publicationOf(studyId)).steps.map((step) => step.id);
    await save(studyId, { privateNodeIds: [], journeyStepIds: all });
    expect((await settings())[1]).toStrictEqual(['Kept back', 'journey']);
  });

  it("checks the publication's own revision, replays a retry, and leaves the study's history alone on a save", async () => {
    const studyId = await newStudy(alice);
    await thought(studyId, 'SECRET');
    const before = await studyRow(studyId);
    const now = await publicationOf(studyId);
    expect(now).toStrictEqual({
      studyId,
      revision: 1,
      saved: false,
      published: null,
      publishedBefore: false,
      title: before.title,
      authorName: '',
      introduction: '',
      closingWords: '',
      steps: [
        {
          id: expect.any(String),
          nodeId: expect.any(String),
          type: 'thought',
          label: 'SECRET',
          change: null,
          conclusion: null,
          fromAi: false,
          setting: 'journey',
        },
      ],
      lesson: [],
      setAside: [],
      links: [],
      notes: [],
    });
    const choices = {
      title: 'SECRET title',
      authorName: 'SECRET name',
      introduction: '',
      closingWords: '',
      privateNodeIds: [],
      journeyStepIds: [],
      lesson: [],
      setAside: [],
      includedNoteIds: [],
    };
    const key = randomUUID();
    const put = (body: object, idempotencyKey?: string) =>
      send(alice, 'put', publicationPath(studyId), body, idempotencyKey);
    expect(answer(await put(choices))).toStrictEqual([428, REVISION_MISSING]);
    expect(answer(await put({ ...choices, expectedRevision: 4 }))).toStrictEqual([
      409,
      conflict(1),
    ]);
    const saved = await put({ ...choices, expectedRevision: 1 }, key);
    const replay = await put({ ...choices, expectedRevision: 1 }, key);
    const body = { studyId, revision: 2, published: null };
    expect([answer(saved), answer(replay)]).toStrictEqual([
      [200, body],
      [200, body],
    ]);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    const receipt = await MutationReceipt.findOne({ where: { idempotencyKey: key } });
    expect(JSON.stringify(receipt)).not.toContain('SECRET');
    const after = await studyRow(studyId);
    expect([after.revision, after.contentRevision, after.lastEventSequence]).toStrictEqual([
      before.revision,
      before.contentRevision,
      before.lastEventSequence,
    ]);

    const preview = await previewOf(studyId);
    const post = (more: object) =>
      send(alice, 'post', publicationPath(studyId), { digest: preview.digest, ...more });
    expect(answer(await post({}))).toStrictEqual([428, REVISION_MISSING]);
    expect(answer(await post({ expectedRevision: 1 }))).toStrictEqual([409, conflict(2)]);
    expect(answer(await post({ expectedRevision: 2 }))).toStrictEqual([
      200,
      { studyId, revision: 3, published: link },
    ]);
    const stale = await send(alice, 'delete', publicationPath(studyId), { expectedRevision: 2 });
    expect(answer(stale)).toStrictEqual([409, conflict(3)]);
  });

  it('refuses to publish nothing, and drops ids that are not this study’s', async () => {
    const studyId = await newStudy(alice);
    const nodeId = await thought(studyId, 'Only node');
    const elsewhere = await newStudy(alice);
    const foreign = await thought(elsewhere, 'Another study');
    await save(studyId, {
      privateNodeIds: [nodeId, foreign, randomUUID()],
      journeyStepIds: [],
    });
    const row = await StudyPublication.findOne({ where: { studyId }, rejectOnEmpty: true });
    expect(row.choices.privateNodeIds).toStrictEqual([nodeId]);
    const { revision: expectedRevision, digest } = await previewOf(studyId);
    const res = await send(alice, 'post', publicationPath(studyId), { expectedRevision, digest });
    expect(answer(res)).toStrictEqual([422, EMPTY]);
  });

  it('publishes an archived study, refuses a trashed one, and always lets the author unpublish', async () => {
    const studyId = await newStudy(alice);
    await thought(studyId, 'Shared');
    await ok(alice, 'post', `${STUDIES}/${studyId}/archive`, {
      expectedRevision: (await studyRow(studyId)).revision,
    });
    const publicId = await publish(studyId);
    expect((await read(publicId)).status).toBe(200);

    // At its history cap and the account's storage cap.
    limits.maxEventsPerStudy = 1;
    limits.maxAccountStorageBytes = 1;
    const { revision } = await publicationOf(studyId);
    const res = await send(alice, 'delete', publicationPath(studyId), {
      expectedRevision: revision,
    });
    expect(res.status).toBe(200);
    expect((await read(publicId)).status).toBe(404);
    Object.assign(limits, DEFAULT_SAFETY_LIMITS);

    await ok(alice, 'delete', `${STUDIES}/${studyId}`, {
      expectedRevision: (await studyRow(studyId)).revision,
    });
    const seen = await previewOf(studyId);
    const trashed = await send(alice, 'post', publicationPath(studyId), {
      expectedRevision: seen.revision,
      digest: seen.digest,
    });
    expect(answer(trashed)).toStrictEqual([422, TRASHED]);
  });

  it('starts a duplicated study unpublished, and can publish it though it has no history', async () => {
    const studyId = await newStudy(alice);
    const observed = await thought(studyId, 'Seen');
    const conclusion = await addNode(alice, studyId, { type: 'conclusion', text: 'So it is' });
    await connect(studyId, observed, conclusion);
    await publish(studyId);
    const { studyId: copyId } = await ok<DuplicateStudyResponse>(
      alice,
      'post',
      `${STUDIES}/${studyId}/duplicate`,
      {},
    );
    expect(await publicationOf(copyId)).toMatchObject({ published: null, publishedBefore: false });
    const shared = await published(await publish(copyId));
    expect(shared.links).toHaveLength(1);
    expect(shared.journey.flatMap((step) => step.linkIds)).toStrictEqual(['l1']);
    expect(shared.steps.flatMap((step) => step.conclusion?.text ?? [])).toStrictEqual(['So it is']);
  });

  it('GET, PUT, POST and DELETE /v1/studies/:studyId/publication and its preview give another user the same neutral 404 as an absent or malformed id', async () => {
    const studyId = await newStudy(alice);
    await thought(studyId, 'Shared');
    const publicId = await publish(studyId);
    const draft = {
      title: 'Taken',
      authorName: '',
      introduction: '',
      closingWords: '',
      privateNodeIds: [],
      journeyStepIds: [],
      lesson: [],
      setAside: [],
      includedNoteIds: [],
    };
    const attempts = (owner: Owner | null, id: string) =>
      Promise.all([
        send(owner, 'get', publicationPath(id)),
        send(owner, 'get', previewPath(id)),
        send(owner, 'put', publicationPath(id), { expectedRevision: 2, ...draft }),
        send(owner, 'post', publicationPath(id), {
          expectedRevision: 2,
          digest: 'A'.repeat(43),
        }),
        send(owner, 'delete', publicationPath(id), { expectedRevision: 2 }),
      ]);
    const five = (expected: unknown[]) => Array.from({ length: 5 }, () => expected);
    for (const id of [studyId, randomUUID(), 'not-a-uuid']) {
      expect((await attempts(bob, id)).map(answer)).toStrictEqual(five([404, NOT_FOUND]));
    }
    expect((await attempts(null, studyId)).map(answer)).toStrictEqual(five([401, UNAUTHENTICATED]));
    expect((await read(publicId)).status).toBe(200);
  });

  it('takes a long draft from a signed-in author, and counts readers by address', async () => {
    const studyId = await newStudy(alice);
    await thought(studyId, 'Shared');
    const journeyStepIds = Array.from({ length: 5000 }, () => randomUUID());
    await save(studyId, { journeyStepIds });

    counted.mockRestore();
    const publicId = await publish(studyId);
    const statuses: number[] = [];
    for (let n = 0; n < 60; n += 1) statuses.push((await read(publicId)).status);
    expect(new Set(statuses)).toStrictEqual(new Set([200]));
    const refused = await read(publicId);
    expect(answer(refused)).toStrictEqual([
      429,
      envelope({
        code: 'RATE_LIMITED',
        message: 'Too many requests. Try again later',
        retryable: true,
      }),
    ]);
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
  });
});
