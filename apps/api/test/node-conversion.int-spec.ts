import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { INestApplication } from '@nestjs/common';
import type {
  ConvertNodeResponse,
  CreateEdgeResponse,
  CreateNodeResponse,
  CreateStudyResponse,
  NodeResponse,
  NodeRestoreResponse,
  NodeVersionListResponse,
  ResolveReferenceResponse,
  ScriptureReference,
  ThreadEventsResponse,
} from '@bible-artisan/contracts';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DATABASE } from '../src/database/database.module';
import type { Database } from '../src/database/database';
import { AiJob } from '../src/database/models/ai-job.model';
import { AiSuggestion } from '../src/database/models/ai-suggestion.model';
import { BibleEdition } from '../src/database/models/bible-edition.model';
import { MutationReceipt } from '../src/database/models/mutation-receipt.model';
import { Note } from '../src/database/models/note.model';
import { StudyBranchMember } from '../src/database/models/study-branch-member.model';
import { StudyBranch } from '../src/database/models/study-branch.model';
import { StudyEdge } from '../src/database/models/study-edge.model';
import { StudyEvent } from '../src/database/models/study-event.model';
import { StudyNodePosition } from '../src/database/models/study-node-position.model';
import { StudyNode } from '../src/database/models/study-node.model';
import { Study } from '../src/database/models/study.model';
import { User } from '../src/database/models/user.model';
import { SessionService } from '../src/modules/identity/session.service';
import { createTestApp } from './app';
import { envelope, NOT_FOUND, UNAUTHENTICATED } from './support/envelopes';

interface Owner {
  user: User;
  cookie: string;
}

const anyId: unknown = expect.stringMatching(/^[0-9a-f-]{36}$/);
const anyTime: unknown = expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*Z$/);
const anySequence: unknown = expect.stringMatching(/^\d+$/);

// Literal `/v1/studies/…` template: the route inventory finds the cross-user test's path by it.
const convertPath = (studyId: string, nodeId: string): string =>
  `/v1/studies/${studyId}/nodes/${nodeId}/convert`;
const nodesPath = (studyId: string): string => `/v1/studies/${studyId}/nodes`;
const nodePath = (studyId: string, nodeId: string): string => `${nodesPath(studyId)}/${nodeId}`;

const refusal = (code: string, message: string, extra: object = {}) =>
  envelope({ code, message, ...extra });

/** "Change to…": a node of another type that takes the original's place, or stands beside it. */
describe('changing a node into another type', () => {
  let app: INestApplication<Server>;
  let db: Database;
  let alice: Owner;
  let bob: Owner;
  let romans: ScriptureReference;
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
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    body?: object,
    key?: string,
  ): Promise<Response> {
    let req = request(app.getHttpServer())[method](path);
    if (owner) req = req.set('Cookie', owner.cookie);
    if (key !== undefined) req = req.set('Idempotency-Key', key);
    if (body !== undefined) req = req.send(body);
    return req.then((res) => res);
  }

  async function createStudy(body: object = { blank: true }, owner = alice): Promise<string> {
    const res = await send(owner, 'post', '/v1/studies', body);
    expect(res.status).toBe(201);
    return (res.body as CreateStudyResponse).studyId;
  }

  const studyRevision = async (studyId: string) =>
    (await Study.findByPk(studyId, { rejectOnEmpty: true })).revision;
  const node = (id: string) => StudyNode.findByPk(id, { rejectOnEmpty: true });

  async function createNode(studyId: string, body: object): Promise<string> {
    const res = await send(alice, 'post', nodesPath(studyId), {
      expectedRevision: await studyRevision(studyId),
      ...body,
    });
    expect(res.status).toBe(201);
    return (res.body as CreateNodeResponse).id;
  }
  const thought = (studyId: string, text = 'Maybe conscience is a witness') =>
    createNode(studyId, { type: 'thought', text });

  async function connect(studyId: string, source: string, target: string, type: string) {
    const res = await send(alice, 'post', `/v1/studies/${studyId}/edges`, {
      expectedRevision: await studyRevision(studyId),
      sourceNodeId: source,
      targetNodeId: target,
      type,
      note: `note on ${type}`,
    });
    expect(res.status).toBe(201);
    return (res.body as CreateEdgeResponse).id;
  }

  const convert = async (
    studyId: string,
    nodeId: string,
    to: object,
    keepOriginal = false,
  ): Promise<ConvertNodeResponse> => {
    const res = await send(alice, 'post', convertPath(studyId, nodeId), {
      expectedRevision: (await node(nodeId)).revision,
      keepOriginal,
      to,
    });
    expect([res.status, res.body]).toStrictEqual([201, expect.any(Object)]);
    return res.body as ConvertNodeResponse;
  };

  /** Undoes (or redoes) a type change. */
  async function restoreInPlace(studyId: string, restored: string, replaced: string) {
    const res = await send(alice, 'post', `${nodePath(studyId, restored)}/restore`, {
      expectedRevision: (await node(restored)).revision,
      inPlaceOf: { nodeId: replaced, expectedRevision: (await node(replaced)).revision },
    });
    expect([res.status, res.body]).toStrictEqual([200, expect.any(Object)]);
    return res.body as NodeRestoreResponse;
  }

  async function liveEdges(studyId: string) {
    const rows = await StudyEdge.findAll({ where: { studyId, deletedAt: null } });
    return rows
      .map((e) => [e.sourceNodeId, e.type, e.targetNodeId, e.note, e.origin, e.suggestionId])
      .sort((a, b) => String(a[1]).localeCompare(String(b[1])));
  }

  /** Every row the owner has that a refused request must leave alone. */
  async function ownerRows(owner: Owner) {
    const query = { where: { ownerId: owner.user.id }, order: [['id', 'ASC']], raw: true } as {
      where: { ownerId: string };
      order: [string, string][];
      raw: true;
    };
    return {
      studies: await Study.findAll(query),
      nodes: await StudyNode.findAll(query),
      edges: await StudyEdge.findAll(query),
      notes: await Note.findAll(query),
      events: await StudyEvent.count({ where: query.where }),
      receipts: await MutationReceipt.count({ where: query.where }),
    };
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DATABASE);
    alice = await signedInUser();
    bob = await signedInUser();
    const edition = await BibleEdition.findOne({ where: { code: 'engwebp' }, rejectOnEmpty: true });
    const res = await send(alice, 'post', '/v1/bible/resolve', {
      input: 'Romans 9:1',
      editionId: edition.id,
    });
    const body = res.body as ResolveReferenceResponse;
    if (body.outcome !== 'resolved') throw new Error('expected a resolved reference');
    romans = body.reference;
  });

  afterAll(async () => {
    await User.destroy({ where: { id: userIds } });
    await app.close();
  });

  /** An edge accepted from an AI suggestion, as the accept route leaves it. */
  async function aiEdge(studyId: string, sourceNodeId: string, targetNodeId: string) {
    const scope = { ownerId: alice.user.id, studyId };
    const job = await AiJob.create({
      ...scope,
      capability: 'relationships',
      requestKey: `test:${randomUUID()}`,
      basisRevision: 1,
      consentVersion: 'v1',
      input: { sourceNodeId, targetNodeId },
    });
    const suggestion = await AiSuggestion.create({
      ...scope,
      jobId: job.id,
      capability: 'relationships',
      sourceNodeId,
      targetNodeId,
      edgeType: 'explains',
      proposalJson: { rationale: 'May explain.', evidence: [] },
      signature: randomUUID(),
      basisContentRevision: 1,
      dependencyVersions: {},
      modelId: 'fake',
      promptVersion: 'p',
    });
    const edge = await StudyEdge.create({
      ...scope,
      sourceNodeId,
      targetNodeId,
      type: 'explains',
      origin: 'ai',
      suggestionId: suggestion.id,
      acceptedBy: alice.user.id,
    });
    return { edgeId: edge.id, suggestionId: suggestion.id };
  }

  /**
   * A thought with everything a node can have: a passage and a question beside it, a supported and
   * established conclusion resting on it alone, relationships in both directions (one from an AI
   * suggestion), a note, a place on the canvas and a branch.
   */
  async function richThought() {
    const studyId = await createStudy({ question: 'Is conscience reliable?' });
    const study = await Study.findByPk(studyId, { rejectOnEmpty: true });
    const question = study.mainQuestionNodeId as string;
    const passage = await createNode(studyId, { type: 'scripture', referenceId: romans.id });
    const original = await thought(studyId);
    const conclusion = await createNode(studyId, { type: 'conclusion', text: 'It bears witness' });
    await connect(studyId, original, conclusion, 'supports');
    await connect(studyId, original, question, 'answers');
    await connect(studyId, passage, original, 'related_to');
    const ai = await aiEdge(studyId, passage, original);
    for (const change of [{ status: 'supported' }, { establishment: 'set' }]) {
      const res = await send(alice, 'patch', nodePath(studyId, conclusion), {
        expectedRevision: (await node(conclusion)).revision,
        ...change,
      });
      expect(res.status).toBe(200);
    }
    const noted = await send(alice, 'post', `/v1/studies/${studyId}/notes`, {
      expectedRevision: await studyRevision(studyId),
      targetNodeId: original,
      content: {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A note' }] }],
      },
    });
    expect(noted.status).toBe(201);
    const noteId = (noted.body as { id: string }).id;
    await StudyNodePosition.create({
      studyId,
      ownerId: alice.user.id,
      nodeId: original,
      x: 40,
      y: -12,
    });
    const branch = await StudyBranch.findOne({ where: { studyId }, rejectOnEmpty: true });
    await StudyBranchMember.create({
      studyId,
      ownerId: alice.user.id,
      branchId: branch.id,
      nodeId: original,
    });
    return { studyId, question, passage, original, conclusion, noteId, ai, branchId: branch.id };
  }

  const related = (a: string, b: string) => (a < b ? [a, 'related_to', b] : [b, 'related_to', a]);

  it('replaces a thought with a conclusion that takes over its relationships, note, place and branch, in one transaction, and is reversed and redone by restoring in place', async () => {
    const s = await richThought();
    const { studyId, original } = s;
    const before = await liveEdges(studyId);
    const lastSequence = (await Study.findByPk(studyId, { rejectOnEmpty: true })).lastEventSequence;
    const noteBefore = await Note.findByPk(s.noteId, { rejectOnEmpty: true, raw: true });

    const result = await convert(studyId, original, {
      type: 'conclusion',
      text: 'Conscience is a witness',
    });
    const id = result.id;
    expect(result).toStrictEqual({
      id: anyId,
      studyId,
      type: 'conclusion',
      origin: 'user',
      revision: 1,
      referenceId: null,
      createdAt: anyTime,
      updatedAt: anyTime,
      lastEventSequence: anySequence,
      versionId: anyId,
      previousVersionId: null,
      warnings: [],
      studyRevision: await studyRevision(studyId),
      canonicalNodeId: null,
      original: { id: original, type: 'thought', revision: 2, deleted: true },
      removedEdges: Array.from({ length: 4 }, () => ({ edgeId: anyId, revision: 2 })),
      movedEdgeCount: 4,
      droppedEdges: [],
      movedNoteCount: 1,
      mainQuestionCleared: false,
      establishmentClearedNodeIds: [],
    });
    const moved = [
      [id, 'answers', s.question, 'note on answers', 'user', null],
      [s.passage, 'explains', id, null, 'ai', s.ai.suggestionId],
      [...related(id, s.passage), 'note on related_to', 'user', null],
      [id, 'supports', s.conclusion, 'note on supports', 'user', null],
    ];
    expect(await liveEdges(studyId)).toStrictEqual(moved);
    // Only what the note is on changed: not its words, revision or times.
    expect(await Note.findByPk(s.noteId, { raw: true })).toStrictEqual({
      ...noteBefore,
      targetNodeId: id,
    });
    const place = await StudyNodePosition.findOne({ where: { nodeId: id }, rejectOnEmpty: true });
    expect([place.x, place.y]).toStrictEqual([40, -12]);
    expect(await StudyBranchMember.count({ where: { branchId: s.branchId, nodeId: id } })).toBe(1);
    // The conclusion that rested on the thought never lost its evidence, so it stays established.
    expect((await node(s.conclusion)).establishedAt).not.toBeNull();
    // The new conclusion starts fresh, and its version 1 knows the evidence that came with it.
    expect((await node(id)).conclusionStatus).toBe('tentative');
    const events = await StudyEvent.findAll({ where: { studyId }, order: [['sequence', 'ASC']] });
    expect(
      events
        .filter((e) => BigInt(e.sequence) > BigInt(lastSequence))
        .map((e) => [e.eventType, e.payloadJson]),
    ).toStrictEqual([
      [
        'conclusion_created',
        {
          nodeId: id,
          versionId: result.versionId,
          convertedFromNodeId: original,
          convertedFromType: 'thought',
          originalKept: false,
          movedEdgeCount: 4,
          droppedEdgeCount: 0,
          movedNoteCount: 1,
          mainQuestionCleared: false,
          promotedCanonicalNodeId: null,
        },
      ],
      ['branch_members_changed', { branchId: s.branchId, addedNodeIds: [id], removedNodeIds: [] }],
    ]);
    const thread = await send(alice, 'get', `/v1/studies/${studyId}/events?filter=path`);
    expect((thread.body as ThreadEventsResponse).items[0]?.displayText).toBe(
      'Changed a thought into the conclusion “Conscience is a witness”',
    );

    // Undo: the original comes back in the new node's place, exactly as it was.
    const undone = await restoreInPlace(studyId, original, id);
    expect(undone.replaced).toStrictEqual({
      id,
      revision: 2,
      removedEdges: Array.from({ length: 4 }, () => ({ edgeId: anyId, revision: 2 })),
      unmovedEdges: [],
    });
    expect(undone.restoredEdges).toHaveLength(4);
    expect(undone.establishmentClearedNodeIds).toStrictEqual([]);
    expect(await liveEdges(studyId)).toStrictEqual(before);
    expect((await Note.findByPk(s.noteId, { rejectOnEmpty: true })).targetNodeId).toBe(original);
    expect((await node(id)).deletedAt).not.toBeNull();
    expect((await node(s.conclusion)).establishedAt).not.toBeNull();

    // Redo: the same request the other way round.
    await restoreInPlace(studyId, id, original);
    expect(await liveEdges(studyId)).toStrictEqual(moved);
    expect((await Note.findByPk(s.noteId, { rejectOnEmpty: true })).targetNodeId).toBe(id);
  });

  it('restoring the original on its own shows where the new node came from, and never makes a second live copy of an AI relationship', async () => {
    const s = await richThought();
    const { id } = await convert(s.studyId, s.original, {
      type: 'observation',
      text: 'Paul names his conscience',
      observationKind: 'textual_observation',
    });
    const res = await send(alice, 'post', `${nodePath(s.studyId, s.original)}/restore`, {
      expectedRevision: 2,
    });
    expect(res.status).toBe(200);
    const body = res.body as NodeRestoreResponse;
    expect(body.skippedEdges.map((e) => [e.edgeId, e.reason])).toStrictEqual([
      [s.ai.edgeId, 'duplicate'],
    ]);
    const edges = await liveEdges(s.studyId);
    expect(edges.filter((e) => e[1] === 'derived_from')).toStrictEqual([
      [id, 'derived_from', s.original, null, 'user', null],
    ]);
    expect(edges.filter((e) => e[1] === 'explains')).toStrictEqual([
      [s.passage, 'explains', id, null, 'ai', s.ai.suggestionId],
    ]);
    const skipped = body.skippedEdges[0];
    const again = await send(
      alice,
      'post',
      `/v1/studies/${s.studyId}/edges/${s.ai.edgeId}/restore`,
      { expectedRevision: skipped?.revision ?? 0 },
    );
    expect([again.status, (again.body as { code: string }).code]).toStrictEqual([
      422,
      'EDGE_EXISTS',
    ]);
  });

  it('undoing keeps what the new node gained since: relationships and branches come back with it, and one the original can’t have is reported and returns on redo', async () => {
    const studyId = await createStudy();
    const original = await thought(studyId);
    const other = await thought(studyId, 'Another');
    const before = await connect(studyId, other, original, 'supports');
    const { id } = await convert(studyId, original, { type: 'question', text: 'A witness?' });
    await connect(studyId, id, other, 'explains');
    await connect(studyId, id, other, 'related_to');
    const answers = await connect(studyId, other, id, 'answers');
    const ai = await aiEdge(studyId, other, id);
    const rootNodeId = await createNode(studyId, { type: 'question', text: 'Whose witness?' });
    const branch = await send(alice, 'post', `/v1/studies/${studyId}/branches`, {
      expectedRevision: await studyRevision(studyId),
      rootNodeId,
    });
    expect(branch.status).toBe(201);
    const branchId = (branch.body as { id: string }).id;
    const joined = await send(
      alice,
      'patch',
      `/v1/studies/${studyId}/branches/${branchId}/members`,
      {
        expectedRevision: 1,
        add: [id],
        remove: [],
      },
    );
    expect(joined.status).toBe(200);
    const onQuestion = await liveEdges(studyId);

    const undone = await restoreInPlace(studyId, original, id);
    const byType = (rows: Awaited<ReturnType<typeof liveEdges>>) =>
      rows.map((row) => row.map(String).join('|')).sort();
    const onThought = [
      [original, 'explains', other, 'note on explains', 'user', null],
      [other, 'explains', original, null, 'ai', ai.suggestionId],
      [...related(original, other), 'note on related_to', 'user', null],
      [other, 'supports', original, 'note on supports', 'user', null],
    ];
    expect({
      restored: undone.restoredEdgeIds,
      unmoved: undone.replaced?.unmovedEdges,
      live: byType(await liveEdges(studyId)),
      member: await StudyBranchMember.count({ where: { branchId, nodeId: original } }),
    }).toStrictEqual({
      restored: [before],
      unmoved: [{ edgeId: answers, type: 'answers', otherNodeId: other }],
      live: byType(onThought),
      member: 1,
    });
    // Back and forth again: nothing is lost, and nothing is there twice.
    await restoreInPlace(studyId, id, original);
    expect(byType(await liveEdges(studyId))).toStrictEqual(byType(onQuestion));
    await restoreInPlace(studyId, original, id);
    expect(byType(await liveEdges(studyId))).toStrictEqual(
      byType(onThought),
    );
  });

  it('a node deleted before the change connects to whichever node is live when it is restored', async () => {
    const studyId = await createStudy();
    const remove = async (nodeId: string) => {
      const res = await send(alice, 'delete', nodePath(studyId, nodeId), {
        expectedRevision: (await node(nodeId)).revision,
      });
      expect(res.status).toBe(200);
    };
    const restore = async (nodeId: string) => {
      const res = await send(alice, 'post', `${nodePath(studyId, nodeId)}/restore`, {
        expectedRevision: (await node(nodeId)).revision,
      });
      expect(res.status).toBe(200);
    };
    const original = await thought(studyId);
    const evidence = await thought(studyId, 'Evidence');
    await connect(studyId, evidence, original, 'supports');
    await remove(evidence);
    const { id, movedEdgeCount } = await convert(studyId, original, {
      type: 'conclusion',
      text: 'It is a witness',
    });
    expect(movedEdgeCount).toBe(0);
    expect(await liveEdges(studyId)).toStrictEqual([]);
    await restore(evidence);
    const supports = (target: string) => [
      [evidence, 'supports', target, 'note on supports', 'user', null],
    ];
    expect(await liveEdges(studyId)).toStrictEqual(supports(id));
    await remove(evidence);
    await restoreInPlace(studyId, original, id);
    expect(await liveEdges(studyId)).toStrictEqual([]);
    await restore(evidence);
    expect(await liveEdges(studyId)).toStrictEqual(supports(original));
  });

  it('drops a relationship that must point to a question, says which, and clears the main question', async () => {
    const studyId = await createStudy({ question: 'What is conscience?' });
    const question = (await Study.findByPk(studyId, { rejectOnEmpty: true }))
      .mainQuestionNodeId as string;
    const answer = await thought(studyId);
    const answers = await connect(studyId, answer, question, 'answers');
    const kept = await connect(studyId, answer, question, 'explains');
    const result = await convert(studyId, question, { type: 'thought', text: 'On conscience' });
    expect({
      dropped: result.droppedEdges,
      moved: result.movedEdgeCount,
      removed: result.removedEdges.map((e) => e.edgeId),
      mainQuestionCleared: result.mainQuestionCleared,
      live: await liveEdges(studyId),
      main: (await Study.findByPk(studyId, { rejectOnEmpty: true })).mainQuestionNodeId,
    }).toStrictEqual({
      dropped: [{ edgeId: answers, type: 'answers', otherNodeId: answer }],
      moved: 1,
      removed: [answers, kept],
      mainQuestionCleared: true,
      live: [[answer, 'explains', result.id, 'note on explains', 'user', null]],
      main: null,
    });
  });

  it('records relationships that came with a new conclusion as evidence of its first version', async () => {
    const studyId = await createStudy();
    const original = await thought(studyId);
    const support = await thought(studyId, 'Romans 2:15 says so');
    await connect(studyId, support, original, 'supports');
    const { id } = await convert(studyId, original, { type: 'conclusion', text: 'So it is' });
    const versions = (await send(alice, 'get', `${nodePath(studyId, id)}/versions`))
      .body as NodeVersionListResponse;
    expect(
      versions.items.map((v) => [v.versionNumber, v.action, v.evidence.map((e) => e.nodeId)]),
    ).toStrictEqual([[1, 'created', [support]]]);
  });

  it('keeps the original with its relationships and notes when asked, and connects the new passage to it; a passage already in the study becomes a separate copy', async () => {
    const s = await richThought();
    const before = await liveEdges(s.studyId);
    const result = await convert(
      s.studyId,
      s.original,
      { type: 'scripture', referenceId: romans.id },
      true,
    );
    expect({
      original: result.original,
      canonicalNodeId: result.canonicalNodeId,
      referenceId: result.referenceId,
      origin: result.origin,
      moved: [result.movedEdgeCount, result.movedNoteCount, result.removedEdges],
    }).toStrictEqual({
      original: { id: s.original, type: 'thought', revision: 1, deleted: false },
      canonicalNodeId: s.passage,
      referenceId: romans.id,
      origin: 'scripture',
      moved: [0, 0, []],
    });
    const after = await liveEdges(s.studyId);
    expect(after.filter((e) => e[1] !== 'derived_from')).toStrictEqual(before);
    expect(after.filter((e) => e[1] === 'derived_from')).toStrictEqual([
      [result.id, 'derived_from', s.original, null, 'user', null],
    ]);
    expect((await Note.findByPk(s.noteId, { rejectOnEmpty: true })).targetNodeId).toBe(s.original);
    expect((await node(s.original)).deletedAt).toBeNull();
  });

  it('changes a passage into a thought and a thought into a source with the content sent, and keeps an AI origin on adopted text', async () => {
    const studyId = await createStudy();
    const passage = await createNode(studyId, { type: 'scripture', referenceId: romans.id });
    const asThought = await convert(studyId, passage, { type: 'thought', text: 'On Romans 9:1' });
    const asSource = await convert(studyId, asThought.id, {
      type: 'source',
      source: { title: 'A commentary', kind: 'commentary', locator: 'p. 4' },
    });
    const adopted = await StudyNode.create({
      studyId,
      ownerId: alice.user.id,
      type: 'question',
      origin: 'ai',
      title: 'Is it always right?',
      questionStatus: 'open',
    });
    const asObservation = await convert(studyId, adopted.id, {
      type: 'observation',
      text: 'It is not always right',
      observationKind: 'interpretation',
    });
    const read = async (id: string) =>
      (await send(alice, 'get', nodePath(studyId, id))).body as NodeResponse;
    expect([asThought.origin, asSource.origin, asObservation.origin]).toStrictEqual([
      'user',
      'external',
      'ai',
    ]);
    expect(await read(asSource.id)).toMatchObject({ type: 'source', source: { locator: 'p. 4' } });
    expect(await read(asObservation.id)).toMatchObject({
      text: 'It is not always right',
      observationKind: 'interpretation',
      establishedAt: null,
    });
  });

  it('refuses without writing: 428, 409 stale, the same type, a statement that is too long, an unknown passage, a stale or absent node to replace; a replayed key answers once', async () => {
    const studyId = await createStudy();
    const original = await thought(studyId);
    const other = await thought(studyId, 'Another');
    const deleted = await thought(studyId, 'Deleted');
    await send(alice, 'delete', nodePath(studyId, deleted), { expectedRevision: 1 });
    const before = await ownerRows(alice);
    const to = { type: 'question', text: 'Is it?' };
    const post = (body: object) => send(alice, 'post', convertPath(studyId, original), body);
    const restore = (inPlaceOf: object) =>
      send(alice, 'post', `${nodePath(studyId, deleted)}/restore`, {
        expectedRevision: 2,
        inPlaceOf,
      });
    const answers = [
      await post({ keepOriginal: false, to }),
      await post({ expectedRevision: 9, keepOriginal: false, to }),
      await post({ expectedRevision: 1, keepOriginal: false, to: { type: 'thought', text: 'x' } }),
      await post({
        expectedRevision: 1,
        keepOriginal: true,
        to: { type: 'scripture', referenceId: randomUUID() },
      }),
      await restore({ nodeId: other, expectedRevision: 9 }),
      await restore({ nodeId: randomUUID(), expectedRevision: 1 }),
    ];
    expect(answers.map((res): unknown[] => [res.status, res.body])).toStrictEqual([
      [428, refusal('REVISION_MISSING', 'expectedRevision is required')],
      [409, refusal('REVISION_CONFLICT', 'Revision conflict', { currentRevision: 1 })],
      [422, refusal('NODE_TYPE_UNCHANGED', 'This node already has that type')],
      [
        422,
        refusal('REFERENCE_NOT_FOUND', 'That passage is not available in an active translation'),
      ],
      [409, refusal('REVISION_CONFLICT', 'Revision conflict', { currentRevision: 1 })],
      [404, NOT_FOUND],
    ]);
    const tooLong = await post({
      expectedRevision: 1,
      keepOriginal: false,
      to: { type: 'conclusion', text: 'a'.repeat(4001) },
    });
    expect([tooLong.status, (tooLong.body as { code: string }).code]).toStrictEqual([
      400,
      'VALIDATION',
    ]);
    expect(await ownerRows(alice)).toStrictEqual(before);

    const key = randomUUID();
    const body = { expectedRevision: 1, keepOriginal: false, to };
    const first = await send(alice, 'post', convertPath(studyId, original), body, key);
    const replayed = await send(alice, 'post', convertPath(studyId, original), body, key);
    expect([first.status, replayed.status, replayed.body]).toStrictEqual([201, 201, first.body]);
    expect(await StudyNode.count({ where: { studyId, type: 'question' } })).toBe(1);
  });

  it('POST /v1/studies/:studyId/nodes/:nodeId/convert gives another user the same neutral 404 as an absent or malformed id, writing nothing', async () => {
    const studyId = await createStudy();
    const original = await thought(studyId, 'Alice private thought');
    const aliceOther = await createStudy();
    const bobsStudy = await createStudy({ blank: true }, bob);
    const before = [await ownerRows(alice), await ownerRows(bob)];
    const body = {
      expectedRevision: 1,
      keepOriginal: false,
      to: { type: 'question', text: 'Mine now?' },
    };
    const answers = [
      await send(bob, 'post', convertPath(studyId, original), body),
      await send(bob, 'post', convertPath(studyId, randomUUID()), body),
      await send(bob, 'post', convertPath(studyId, 'not-a-uuid'), body),
      await send(bob, 'post', convertPath(bobsStudy, original), body),
      await send(alice, 'post', convertPath(aliceOther, original), body),
      await send(null, 'post', convertPath(studyId, original), body),
    ];
    expect({
      answers: answers.map((res): unknown[] => [res.status, res.body]),
      unchanged: isDeepStrictEqual([await ownerRows(alice), await ownerRows(bob)], before),
    }).toStrictEqual({
      answers: [...Array.from({ length: 5 }, () => [404, NOT_FOUND]), [401, UNAUTHENTICATED]],
      unchanged: true,
    });
  });
});
