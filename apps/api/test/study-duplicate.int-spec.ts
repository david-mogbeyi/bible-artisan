import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type {
  CaptureAnchorResponse,
  CreateNodeResponse,
  CreateStudyResponse,
  DuplicateStudyResponse,
  GraphResponse,
  ResolveReferenceResponse,
  StudyListResponse,
  StudyResponse,
  ThreadEventsResponse,
} from '@bible-artisan/contracts';
import { Op } from 'sequelize';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DATABASE } from '../src/database/database.module';
import type { Database } from '../src/database/database';
import { AiSuggestion } from '../src/database/models/ai-suggestion.model';
import { Annotation } from '../src/database/models/annotation.model';
import { BibleEdition } from '../src/database/models/bible-edition.model';
import { BibleVerse } from '../src/database/models/bible-verse.model';
import { NodeVersionEvidence } from '../src/database/models/node-version-evidence.model';
import { NodeVersion } from '../src/database/models/node-version.model';
import { NoteVersion } from '../src/database/models/note-version.model';
import { Note } from '../src/database/models/note.model';
import { StudyEdge } from '../src/database/models/study-edge.model';
import { StudyNode } from '../src/database/models/study-node.model';
import { Study } from '../src/database/models/study.model';
import { User } from '../src/database/models/user.model';
import { ENGWEBP_RELEASE } from '../src/modules/bible-content/corpus/engwebp-release';
import { SessionService } from '../src/modules/identity/session.service';
import { createTestApp } from './app';
import { envelope, NOT_FOUND, UNAUTHENTICATED } from './support/envelopes';

interface Owner {
  user: User;
  cookie: string;
}

const anyId: unknown = expect.stringMatching(/^[0-9a-f-]{36}$/);
const STUDIES = '/v1/studies';
const studyPath = (studyId: string): string => `/v1/studies/${studyId}`;
const duplicatePath = (studyId: string): string => `/v1/studies/${studyId}/duplicate`;

const paragraph = (...content: object[]) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content }],
});
const words = (text: string) => ({ type: 'text', text });

/** `POST /v1/studies/:studyId/duplicate`, against real PostgreSQL and the imported WEB corpus. */
describe('duplicating a study', () => {
  let app: INestApplication<Server>;
  let db: Database;
  let alice: Owner;
  let bob: Owner;
  let editionId: string;
  const userIds: string[] = [];

  async function signedInUser(): Promise<Owner> {
    const user = await User.create({ normalizedEmail: `${randomUUID()}@example.test` });
    userIds.push(user.id);
    const { token } = await db.transaction((transaction) =>
      app.get(SessionService).create(user.id, transaction),
    );
    return { user, cookie: `ba_session=${token}` };
  }

  function send(
    owner: Owner | null,
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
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

  /** Sends a request that must succeed and returns its body. */
  async function done<T>(...args: Parameters<typeof send>): Promise<T> {
    const res = await send(...args);
    if (res.status > 299) throw new Error(`${args[1]} answered ${res.status}: ${res.text}`);
    return res.body as T;
  }

  const revisionOf = async (studyId: string): Promise<number> =>
    (await Study.findByPk(studyId, { rejectOnEmpty: true })).revision;

  /** A study mutation that needs the study's current revision. */
  async function change<T>(
    studyId: string,
    method: 'post' | 'patch' | 'delete',
    path: string,
    body: object = {},
  ): Promise<T> {
    return done<T>(alice, method, `${studyPath(studyId)}${path}`, {
      expectedRevision: await revisionOf(studyId),
      ...body,
    });
  }

  const addNode = async (studyId: string, body: object): Promise<string> =>
    (await change<CreateNodeResponse>(studyId, 'post', '/nodes', body)).id;

  async function changeNode(studyId: string, nodeId: string, method: 'patch' | 'delete', b = {}) {
    const { revision } = await StudyNode.findByPk(nodeId, { rejectOnEmpty: true });
    await done(alice, method, `${studyPath(studyId)}/nodes/${nodeId}`, {
      expectedRevision: revision,
      ...b,
    });
  }

  async function duplicate(studyId: string): Promise<DuplicateStudyResponse> {
    return done<DuplicateStudyResponse>(alice, 'post', duplicatePath(studyId), {});
  }

  async function romans(): Promise<string> {
    const body = await done<ResolveReferenceResponse>(alice, 'post', '/v1/bible/resolve', {
      input: 'Romans 9:1',
      editionId,
    });
    if (body.outcome !== 'resolved') throw new Error('expected a resolved reference');
    return body.reference.id;
  }

  const liveRows = (studyId: string) => ({
    where: { studyId, deletedAt: null },
    order: [['createdAt', 'ASC']] as [string, string][],
  });

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DATABASE);
    editionId = (
      await BibleEdition.findOne({
        where: { code: ENGWEBP_RELEASE.code, activatedAt: { [Op.ne]: null } },
        rejectOnEmpty: true,
      })
    ).id;
    alice = await signedInUser();
    bob = await signedInUser();
  });

  afterAll(async () => {
    await User.destroy({ where: { id: userIds } });
    await app.close();
  });

  it('copies everything live into a new active study with a fresh history, leaving the original as it was', async () => {
    const referenceId = await romans();
    const { studyId, rootNodeId, questionNodeId } = await done<CreateStudyResponse>(
      alice,
      'post',
      STUDIES,
      {
        startingReferenceId: referenceId,
        question: 'What does conscience witness?',
        title: 'Conscience',
      },
    );
    const passage = rootNodeId ?? '';
    const question = questionNodeId ?? '';
    await change(studyId, 'patch', '', {
      description: 'Paul on conscience',
      pinned: true,
      tags: { add: ['Witness'] },
    });
    // The passage again on purpose: a duplicate node that names the first one.
    await addNode(studyId, {
      type: 'scripture',
      referenceId,
      duplicatePolicy: 'explicit_duplicate',
    });
    const note = await change<{ id: string }>(studyId, 'post', '/notes', {
      targetNodeId: question,
      content: paragraph(words('Compare '), {
        type: 'nodeMention',
        attrs: { nodeId: question, label: 'What does conscience witness?' },
      }),
    });
    const thought = await addNode(studyId, {
      type: 'thought',
      text: 'Conscience can be trained',
      derivedFromNoteId: note.id,
    });
    const observation = await addNode(studyId, {
      type: 'observation',
      text: 'Paul appeals to it',
      observationKind: 'textual_observation',
    });
    const conclusion = await addNode(studyId, { type: 'conclusion', text: 'It is a witness' });
    const deleted = await addNode(studyId, { type: 'thought', text: 'A wrong turn' });
    const connect = (sourceNodeId: string, targetNodeId: string, type: string) =>
      change(studyId, 'post', '/edges', { sourceNodeId, targetNodeId, type });
    await connect(observation, conclusion, 'supports');
    await connect(deleted, conclusion, 'supports');
    // Two-way, so stored lowest id first: enough of them that some copies have to swap ends.
    for (const node of [observation, conclusion, question, passage]) {
      await connect(thought, node, 'related_to');
    }
    await changeNode(studyId, conclusion, 'patch', { status: 'supported' });
    await changeNode(studyId, conclusion, 'patch', { establishment: 'set' });
    await changeNode(studyId, deleted, 'delete');
    // An accepted AI link, as a chat with Claude leaves it.
    const scope = { studyId, ownerId: alice.user.id };
    const suggestion = await AiSuggestion.create({
      ...scope,
      jobId: null,
      capability: 'chat_links',
      sourceNodeId: observation,
      targetNodeId: question,
      edgeType: 'answers',
      proposalJson: {},
      signature: 'sig',
      basisContentRevision: 1,
      dependencyVersions: {},
      modelId: 'm',
      promptVersion: 'p',
    } as never);
    await StudyEdge.create({
      ...scope,
      sourceNodeId: observation,
      targetNodeId: question,
      type: 'answers',
      origin: 'ai',
      suggestionId: suggestion.id,
      acceptedBy: alice.user.id,
    });
    await done(alice, 'patch', `${studyPath(studyId)}/positions`, {
      expectedRevision: 1,
      positions: [{ nodeId: thought, x: 130, y: 75 }],
    });
    await done(alice, 'put', `${studyPath(studyId)}/nodes/${passage}/picture`, {
      expectedRevision: 2,
      picture: 'lamp',
    });
    const { text: verse } = await BibleVerse.findOne({
      where: { editionId, bookCode: 'ROM', chapter: 9, verse: 1 },
      rejectOnEmpty: true,
    });
    const quote = verse.split(' ').slice(0, 3).join(' ');
    const anchor = await done<CaptureAnchorResponse>(alice, 'post', '/v1/bible/anchors', {
      editionId,
      bookCode: 'ROM',
      kind: 'phrase',
      segments: [{ chapter: 9, verse: 1, start: 0, end: Array.from(quote).length }],
      quote,
    });
    await change(studyId, 'post', '/annotations', {
      anchor: anchor.anchor,
      colorToken: 'green',
      label: 'Witness',
    });
    await done(alice, 'put', `${studyPath(studyId)}/ai/settings`, {
      expectedRevision: 1,
      aiEnabled: false,
    });

    const read = async (id: string) => ({
      study: await done<StudyResponse>(alice, 'get', studyPath(id)),
      graph: await done<GraphResponse>(alice, 'get', `${studyPath(id)}/graph`),
      thread: await done<ThreadEventsResponse>(alice, 'get', `${studyPath(id)}/events`),
    });
    const before = await read(studyId);

    const res = await send(alice, 'post', duplicatePath(studyId), {});
    expect(res.status).toBe(201);
    expect(res.body).toStrictEqual({
      studyId: anyId,
      title: 'Conscience (copy)',
      revision: 1,
      contentRevision: 1,
      lastEventSequence: '1',
    });
    const copyId = (res.body as DuplicateStudyResponse).studyId;
    expect(await read(studyId)).toStrictEqual(before);

    // The copy's node for each of the original's: created at the same moment, saying the same.
    const originals = await StudyNode.findAll(liveRows(studyId));
    const copies = await StudyNode.findAll(liveRows(copyId));
    const copyOf = new Map(originals.map((node, i) => [node.id, copies[i]?.id ?? '']));
    const mapped = (id: string | null) => (id === null ? null : (copyOf.get(id) ?? 'missing'));
    const newNoteId = (await Note.findOne({ where: { studyId: copyId }, rejectOnEmpty: true })).id;
    expect(copies.map((node) => node.get({ plain: true }) as object)).toStrictEqual(
      originals.map((node) => ({
        ...(node.get({ plain: true }) as object),
        id: mapped(node.id),
        studyId: copyId,
        revision: 1,
        canonicalNodeId: mapped(node.canonicalNodeId),
        derivedFromNoteId: node.derivedFromNoteId === null ? null : newNoteId,
      })),
    );
    expect(copyOf.has(deleted)).toBe(false);
    expect(new Set([...copyOf.keys(), ...copyOf.values()]).size).toBe(originals.length * 2);

    const copy = await read(copyId);
    expect(copy.study).toStrictEqual({
      ...before.study,
      id: copyId,
      title: 'Conscience (copy)',
      pinned: false,
      revision: 1,
      contentRevision: 1,
      mainQuestion: { ...before.study.mainQuestion, nodeId: mapped(question) },
      originalQuestion: { ...before.study.originalQuestion, nodeId: mapped(question) },
      branchId: anyId,
      createdAt: expect.any(String),
    });
    /** A graph's connections and layout with the original's ids turned into the copy's. */
    const shape = (graph: GraphResponse, to: (id: string) => unknown) => ({
      edges: graph.edges
        .map((edge) => {
          const ends = [to(edge.sourceNodeId), to(edge.targetNodeId)];
          return JSON.stringify([
            edge.type,
            edge.origin,
            edge.type === 'related_to' ? ends.sort() : ends,
          ]);
        })
        .sort(),
      branches: graph.branches.map((b) => [to(b.rootNodeId), b.memberNodeIds.map(to)]),
      positions: graph.positions.map((p) => ({ ...p, nodeId: to(p.nodeId) })),
      pictures: graph.pictures.map((p) => ({ ...p, nodeId: to(p.nodeId) })),
    });
    expect(shape(copy.graph, (id) => id)).toStrictEqual(shape(before.graph, mapped));
    expect(copy.graph.edges).toHaveLength(6);

    // AI proposed it and Alice adopted it; the suggestion itself stays with the original.
    expect(
      (await StudyEdge.findAll({ where: { studyId: copyId, origin: 'ai' } })).map((edge) => [
        edge.suggestionId,
        edge.acceptedBy,
      ]),
    ).toStrictEqual([[null, alice.user.id]]);

    // One version of the conclusion, seen with the evidence it has now.
    const versions = await NodeVersion.findAll({ where: { studyId: copyId } });
    expect(
      versions.map((v) => [v.nodeId, v.versionNumber, v.action, v.conclusionStatus, v.established]),
    ).toStrictEqual([[mapped(conclusion), 1, 'created', 'supported', true]]);
    expect(
      (await NodeVersionEvidence.findAll({ where: { studyId: copyId } })).map((row) => [
        row.role,
        row.nodeId,
        row.nodeRevision,
      ]),
    ).toStrictEqual([['supporting', mapped(observation), 1]]);

    // The note, its mention and its one version name the copy's nodes.
    const newContent = paragraph(words('Compare '), {
      type: 'nodeMention',
      attrs: { nodeId: mapped(question), label: 'What does conscience witness?' },
    });
    const notes = await Note.findAll({ where: { studyId: copyId } });
    expect(notes.map((n) => [n.targetNodeId, n.richTextJson, n.revision])).toStrictEqual([
      [mapped(question), newContent, 1],
    ]);
    expect(
      (await NoteVersion.findAll({ where: { studyId: copyId } })).map((v) => [
        v.noteId,
        v.versionNumber,
        v.richTextJson,
      ]),
    ).toStrictEqual([[newNoteId, 1, newContent]]);
    expect(
      (await Annotation.findAll({ where: { studyId: copyId } })).map((row) => [
        row.referenceId,
        row.colorToken,
        row.label,
        row.anchorJson,
      ]),
    ).toStrictEqual([[referenceId, 'green', 'Witness', anchor.anchor]]);

    // AI stays off for the same private text, and the thread starts again.
    expect(await done(alice, 'get', `${studyPath(copyId)}/ai/settings`)).toStrictEqual({
      aiEnabled: false,
      revision: 1,
    });
    expect(copy.thread.items.map((item) => item.displayText)).toStrictEqual([
      'Started this study as a copy of another',
    ]);

    // The copy is its own study: it can be edited, and found by its description.
    await change(copyId, 'patch', '', { title: 'Second look' });
    expect((await done<StudyResponse>(alice, 'get', studyPath(studyId))).title).toBe('Conscience');
    const found = await done<StudyListResponse>(alice, 'get', `${STUDIES}?q=paul%20second`);
    expect(found.items.map((item) => item.id)).toStrictEqual([copyId]);
  });

  it('copies a blank study, and an archived one into an active copy; a trashed one is 422', async () => {
    const { studyId } = await done<CreateStudyResponse>(alice, 'post', STUDIES, { blank: true });
    const blank = await duplicate(studyId);
    expect(await done(alice, 'get', studyPath(blank.studyId))).toStrictEqual({
      id: blank.studyId,
      title: 'Untitled study (copy)',
      description: null,
      lifecycle: 'active',
      pinned: false,
      revision: 1,
      contentRevision: 1,
      startingReference: null,
      mainQuestion: null,
      originalQuestion: null,
      tags: [],
      branchId: null,
      purgeAt: null,
      createdAt: expect.any(String),
    });

    await change(studyId, 'post', '/archive');
    const copy = await duplicate(studyId);
    expect((await done<StudyResponse>(alice, 'get', studyPath(copy.studyId))).lifecycle).toBe(
      'active',
    );

    await change(studyId, 'delete', '');
    const count = await Study.count({ where: { ownerId: alice.user.id } });
    const refused = await send(alice, 'post', duplicatePath(studyId), {});
    expect(refused.status).toBe(422);
    expect(refused.body).toStrictEqual(
      envelope({
        code: 'STUDY_TRASHED',
        message: 'This study is in the trash. Restore it to make changes',
      }),
    );
    expect(await Study.count({ where: { ownerId: alice.user.id } })).toBe(count);
  });

  it('starts the copy at the main question when the original one is deleted, and roots a branch there', async () => {
    const { studyId, questionNodeId } = await done<CreateStudyResponse>(alice, 'post', STUDIES, {
      question: 'First?',
    });
    await change(studyId, 'patch', '', { mainQuestion: { text: 'Second?' } });
    await changeNode(studyId, questionNodeId ?? '', 'delete');

    const { studyId: copyId } = await duplicate(studyId);
    const copy = await done<StudyResponse>(alice, 'get', studyPath(copyId));
    const second = { nodeId: anyId, text: 'Second?', status: 'open' };
    expect([copy.mainQuestion, copy.originalQuestion]).toStrictEqual([second, second]);
    const graph = await done<GraphResponse>(alice, 'get', `${studyPath(copyId)}/graph`);
    expect(graph.branches.map((branch) => branch.rootNodeId)).toStrictEqual([
      copy.mainQuestion?.nodeId,
    ]);
  });

  it('makes one copy however often a request is retried with its key, and refuses other fields', async () => {
    const { studyId } = await done<CreateStudyResponse>(alice, 'post', STUDIES, {
      title: `Keyed ${randomUUID()}`,
      blank: true,
    });
    const { title } = await Study.findByPk(studyId, { rejectOnEmpty: true });
    const key = randomUUID();
    const [first, second] = await Promise.all([
      send(alice, 'post', duplicatePath(studyId), {}, key),
      send(alice, 'post', duplicatePath(studyId), {}, key),
    ]);
    expect([first.status, second.status]).toStrictEqual([201, 201]);
    expect(second.body).toStrictEqual(first.body);
    expect(await Study.count({ where: { title: `${title} (copy)` } })).toBe(1);

    const named = await send(alice, 'post', duplicatePath(studyId), { title: 'Mine' });
    expect(named.status).toBe(400);
  });

  it('POST /v1/studies/:studyId/duplicate gives another user the same neutral 404 as an absent or malformed id, copying nothing', async () => {
    const { studyId } = await done<CreateStudyResponse>(alice, 'post', STUDIES, { blank: true });
    for (const id of [studyId, randomUUID(), 'not-an-id']) {
      const res = await send(bob, 'post', duplicatePath(id), {});
      expect(res.status).toBe(404);
      expect(res.body).toStrictEqual(NOT_FOUND);
    }
    expect(await Study.count({ where: { ownerId: bob.user.id } })).toBe(0);
    const signedOut = await send(null, 'post', duplicatePath(studyId), {});
    expect(signedOut.status).toBe(401);
    expect(signedOut.body).toStrictEqual(UNAUTHENTICATED);
  });
});
