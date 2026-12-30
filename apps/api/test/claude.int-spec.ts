import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import type {
  ConnectClaudeResponse,
  CreateStudyResponse,
  DuplicateStudyResponse,
  PublicationPreview,
} from '@bible-artisan/contracts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DATABASE } from '../src/database/database.module';
import type { Database } from '../src/database/database';
import { AiSuggestion } from '../src/database/models/ai-suggestion.model';
import { StudyEdge } from '../src/database/models/study-edge.model';
import { StudyEvent } from '../src/database/models/study-event.model';
import { StudyNode } from '../src/database/models/study-node.model';
import { Study } from '../src/database/models/study.model';
import { User } from '../src/database/models/user.model';
import {
  type AdditionReport,
  ClaudeAdditionsService,
} from '../src/modules/ai/claude-additions.service';
import { SessionService } from '../src/modules/identity/session.service';
import { createTestApp } from './app';
import { UNAUTHENTICATED } from './support/envelopes';

interface Owner {
  id: string;
  cookie: string;
}

const anyId: unknown = expect.stringMatching(/^[0-9a-f]{8}-/);
const anyTime: unknown = expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/);

const REMOVED =
  'The user removed or replaced this before. Do not add it again. read_study shows what is there now.';

/** The points of a real conversation: Moses' words, Isaiah's, and John's use of them. */
const CONVERSATION = {
  nodes: [
    { key: 'deut', type: 'scripture', text: 'Deut 29:4', reason: 'Where the talk began' },
    { key: 'isa', type: 'scripture', text: 'Isaiah 6:9-10', reason: 'The same three organs' },
    { key: 'john', type: 'scripture', text: 'John 12:37-40', reason: 'John applies Isaiah' },
    { key: 'q', type: 'question', text: 'Is Moses blaming God?', reason: 'The puzzle in it' },
  ],
  links: [
    { from: 'deut', to: 'isa', type: 'parallels', reason: 'Heart, eyes and ears in both' },
    { from: 'john', to: 'isa', type: 'quotation', reason: 'John 12:40 quotes Isaiah 6:10' },
    { from: 'deut', to: 'q', type: 'raises_question', reason: 'The LORD has not given it' },
  ],
};

/**
 * ADR 0003, through the real HTTP API and the official MCP client, as Claude connects: what comes
 * out of the chat is in the study at once, and Claude can only ever add.
 */
describe("the user's own Claude", () => {
  let app: INestApplication<Server>;
  let db: Database;
  const userIds: string[] = [];
  const clients: Client[] = [];

  beforeAll(async () => {
    app = await createTestApp();
    db = app.get<Database>(DATABASE);
  });

  afterAll(async () => {
    await Promise.all(clients.map((client) => client.close()));
    await Study.destroy({ where: { ownerId: userIds } });
    await User.destroy({ where: { id: userIds } });
    await app.close();
  });

  async function signedInUser(): Promise<Owner> {
    const user = await User.create({ normalizedEmail: `${randomUUID()}@example.test` });
    userIds.push(user.id);
    const { token } = await db.transaction((transaction) =>
      app.get(SessionService).create(user.id, transaction),
    );
    return { id: user.id, cookie: `ba_session=${token}` };
  }

  async function send(
    owner: Owner,
    method: 'get' | 'post' | 'put' | 'delete',
    path: string,
    body?: object,
    key?: string,
  ): Promise<Response> {
    let req = request(app.getHttpServer())[method](path).set('Cookie', owner.cookie);
    if (key !== undefined) req = req.set('Idempotency-Key', key);
    return body === undefined ? req : req.send(body);
  }
  const answer = (res: Response): unknown[] => [res.status, res.body];

  async function connect(owner: Owner): Promise<string> {
    const res = await send(owner, 'post', '/v1/me/claude', {});
    expect(res.status).toBe(201);
    return (res.body as ConnectClaudeResponse).key;
  }

  /** Claude, connected with `key` exactly as Claude Code connects. */
  async function claudeWith(key: string): Promise<Client> {
    const { port } = app.getHttpServer().address() as AddressInfo;
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/v1/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${key}` } },
      }),
    );
    clients.push(client);
    return client;
  }

  async function use(client: Client, name: string, args: object = {}) {
    const result = await client.callTool({ name, arguments: { ...args } });
    const [content] = result.content as { type: string; text: string }[];
    return { failed: result.isError === true, text: content?.text ?? '' };
  }
  async function add(client: Client, studyId: string, batch: object): Promise<AdditionReport> {
    const { failed, text } = await use(client, 'add_to_study', { studyId, ...batch });
    expect([failed, text]).toStrictEqual([false, text]);
    return JSON.parse(text) as AdditionReport;
  }
  const statuses = (report: AdditionReport) =>
    [...report.nodes, ...report.links].map((entry) => entry.status);

  async function newStudy(owner: Owner, question = 'Why could Israel not see?') {
    const res = await send(owner, 'post', '/v1/studies', { question });
    expect(res.status).toBe(201);
    const { studyId, questionNodeId } = res.body as CreateStudyResponse;
    return { studyId, question: questionNodeId ?? '' };
  }
  /** What a study holds, to tell whether anything was written. */
  async function studyState(studyId: string) {
    const study = await Study.findByPk(studyId, { rejectOnEmpty: true });
    return {
      revision: study.revision,
      contentRevision: study.contentRevision,
      nodes: await StudyNode.count({ where: { studyId } }),
      edges: await StudyEdge.count({ where: { studyId } }),
      events: await StudyEvent.count({ where: { studyId } }),
      suggestions: await AiSuggestion.count({ where: { studyId } }),
    };
  }

  it('adds a conversation to the study at once, each node and link with its events, and repeats nothing', async () => {
    const owner = await signedInUser();
    const { studyId } = await newStudy(owner);
    const claude = await claudeWith(await connect(owner));
    const before = await studyState(studyId);

    const { tools } = await claude.listTools();
    expect(tools.map((tool) => tool.name)).toStrictEqual([
      'list_studies',
      'read_study',
      'read_passage',
      'create_study',
      'add_to_study',
    ]);
    const report = await add(claude, studyId, CONVERSATION);
    expect(statuses(report)).toStrictEqual(Array(7).fill('added'));

    const nodes = await StudyNode.findAll({
      where: { id: report.nodes.map((node) => ('nodeId' in node ? node.nodeId : '')) },
    });
    const byId = new Map(nodes.map((node) => [node.id, node]));
    expect(
      report.nodes.map((entry) => {
        const node = byId.get('nodeId' in entry ? entry.nodeId : '');
        return [node?.type, node?.origin, node?.title, node?.questionStatus];
      }),
    ).toStrictEqual([
      ['scripture', 'scripture', null, null],
      ['scripture', 'scripture', null, null],
      ['scripture', 'scripture', null, null],
      ['question', 'ai', 'Is Moses blaming God?', 'open'],
    ]);
    const edges = await StudyEdge.findAll({ where: { studyId }, order: [['createdAt', 'ASC']] });
    expect(edges.map((edge) => [edge.type, edge.origin, edge.note]).sort()).toStrictEqual([
      ['parallels', 'ai', 'Heart, eyes and ears in both'],
      ['quotation', 'ai', 'John 12:40 quotes Isaiah 6:10'],
      ['raises_question', 'ai', 'The LORD has not given it'],
    ]);
    const after = await studyState(studyId);
    // One created event for each, and beside it the one that says it came from Claude.
    expect(after).toStrictEqual({
      revision: before.revision,
      contentRevision: before.contentRevision + 1,
      nodes: before.nodes + 4,
      edges: 3,
      events: before.events + 14,
      suggestions: 7,
    });
    const said = await send(owner, 'get', `/v1/studies/${studyId}/events?limit=50`);
    const texts = (said.body as { items: { displayText: string }[] }).items.map(
      (item) => item.displayText,
    );
    expect(texts.filter((text) => text.endsWith('from a chat with Claude'))).toHaveLength(7);

    // Claude repeating itself finds it all there, and writes nothing.
    const repeated = await add(claude, studyId, CONVERSATION);
    expect(statuses(repeated)).toStrictEqual(Array(7).fill('already_in_study'));
    expect(await studyState(studyId)).toStrictEqual(after);
  });

  it('links to nodes of the study by id, and adds each passage and link once however it is written', async () => {
    const owner = await signedInUser();
    const { studyId, question } = await newStudy(owner);
    const claude = await claudeWith(await connect(owner));
    const first = await add(claude, studyId, {
      nodes: [
        { key: 't', type: 'thought', text: 'Sight is a gift.', reason: 'So far' },
        { key: 'a', type: 'scripture', text: 'Isaiah 6:9', reason: 'The passage' },
        { key: 'b', type: 'scripture', text: 'Isa 6:9', reason: 'The same passage' },
        { key: 'a', type: 'thought', text: 'Another', reason: 'A key used twice' },
      ],
      links: [
        { from: 't', to: question, type: 'answers', reason: 'A first answer' },
        { from: 't', to: 'a', type: 'related_to', reason: 'One way' },
        { from: 'b', to: 't', type: 'related_to', reason: 'And the other' },
      ],
    });
    const [thought, passage] = first.nodes.map((node) => ('nodeId' in node ? node.nodeId : ''));
    expect(first).toStrictEqual({
      nodes: [
        { key: 't', status: 'added', nodeId: anyId },
        { key: 'a', status: 'added', nodeId: anyId },
        { key: 'b', status: 'already_in_study', nodeId: passage },
        {
          key: 'a',
          status: 'not_added',
          problem: 'Another node in this call has the same key.',
        },
      ],
      links: [
        { from: 't', to: question, status: 'added' },
        { from: 't', to: 'a', status: 'added' },
        { from: 'b', to: 't', status: 'already_in_study' },
      ],
    });
    const later = await add(claude, studyId, {
      links: [{ from: passage, to: thought, type: 'supports', reason: 'By id' }],
    });
    expect(statuses(later)).toStrictEqual(['added']);
  });

  it('never adds a passage that does not exist, a link that cannot hold, a conclusion, or what the user removed', async () => {
    const owner = await signedInUser();
    const { studyId, question } = await newStudy(owner);
    const claude = await claudeWith(await connect(owner));
    const batch = {
      nodes: [
        { key: 'none', type: 'scripture', text: 'Isaiah 6:99', reason: 'No such verse' },
        { key: 'isa', type: 'scripture', text: 'Isaiah 6:9', reason: 'There' },
        { key: 't', type: 'thought', text: 'They would not hear', reason: 'A reading' },
      ],
      links: [
        { from: 'none', to: 'isa', type: 'parallels', reason: 'No start' },
        { from: 't', to: 'isa', type: 'answers', reason: 'Not a question' },
        { from: 'isa', to: question, type: 'raises_question', reason: 'Holds' },
      ],
    };
    const report = await add(claude, studyId, batch);
    expect(report).toStrictEqual({
      nodes: [
        {
          key: 'none',
          status: 'not_added',
          problem: 'That passage does not exist in the translation of this study.',
        },
        { key: 'isa', status: 'added', nodeId: anyId },
        { key: 't', status: 'added', nodeId: anyId },
      ],
      links: [
        {
          from: 'none',
          to: 'isa',
          status: 'not_added',
          problem: '"none" is not a key added in this call or a node of the study.',
        },
        {
          from: 't',
          to: 'isa',
          status: 'not_added',
          problem: '"answers" has to point to a question.',
        },
        { from: 'isa', to: question, status: 'added' },
      ],
    });
    const conclusion = await use(claude, 'add_to_study', {
      studyId,
      nodes: [{ key: 'c', type: 'conclusion', text: 'So it is.', reason: 'Not Claude’s to say' }],
    });
    expect(conclusion.failed).toBe(true);

    // The user takes the link out, then the thought: neither comes back.
    const edge = await StudyEdge.findOne({ where: { studyId }, rejectOnEmpty: true });
    const [, , thought] = report.nodes.map((node) => ('nodeId' in node ? node.nodeId : ''));
    for (const path of [`edges/${edge.id}`, `nodes/${thought}`]) {
      const removed = await send(owner, 'delete', `/v1/studies/${studyId}/${path}`, {
        expectedRevision: 1,
      });
      expect(removed.status).toBe(200);
    }
    const before = await studyState(studyId);
    const again = await add(claude, studyId, batch);
    expect(statuses(again)).toStrictEqual([
      'not_added',
      'already_in_study',
      'not_added',
      'not_added',
      'not_added',
      'not_added',
    ]);
    expect([again.nodes[2], again.links[2]]).toStrictEqual([
      {
        key: 't',
        status: 'not_added',
        problem: REMOVED,
      },
      {
        from: 'isa',
        to: question,
        status: 'not_added',
        problem: REMOVED,
      },
    ]);
    expect(await studyState(studyId)).toStrictEqual(before);
  });

  it('keeps out a link the user removed or dismissed when Claude still drafted, whose ends were drafts', async () => {
    const owner = await signedInUser();
    const { studyId } = await newStudy(owner);
    const claude = await claudeWith(await connect(owner));
    const [deut, isa] = CONVERSATION.nodes;
    const { nodes } = await add(claude, studyId, { nodes: [deut, isa] });
    const rows = await AiSuggestion.findAll({
      where: { studyId },
      order: [['createdAt', 'ASC']],
    });
    const rowOf = (index: number) => {
      const entry = nodes[index];
      const nodeId = entry && 'nodeId' in entry ? entry.nodeId : '';
      return rows.find((row) => row.acceptedNodeId === nodeId)?.id ?? null;
    };
    await AiSuggestion.create({
      ownerId: owner.id,
      studyId,
      jobId: null,
      capability: 'chat_links',
      status: 'rejected',
      decidedAt: new Date(),
      decidedBy: owner.id,
      edgeType: 'parallels',
      sourceSuggestionId: rowOf(0),
      targetSuggestionId: rowOf(1),
      proposalJson: { rationale: 'As drafted', evidence: [] },
      signature: 'signed-by-its-drafts',
      basisContentRevision: 1,
      dependencyVersions: {},
      modelId: 'claude-chat',
      promptVersion: 'chat-drafts-1',
    });
    const again = await add(claude, studyId, {
      nodes: [deut, isa],
      links: [{ from: 'isa', to: 'deut', type: 'parallels', reason: 'The other way round' }],
    });
    expect(again.links).toStrictEqual([
      { from: 'isa', to: 'deut', status: 'not_added', problem: REMOVED },
    ]);
  });

  it('starts a study from its passage and question, which the thread says came from a chat, and can add to it', async () => {
    const owner = await signedInUser();
    const claude = await claudeWith(await connect(owner));
    const created = await use(claude, 'create_study', {
      title: 'Hearts that cannot see',
      passage: 'Deut 29:4',
      question: 'Is Moses blaming God?',
    });
    expect(created.failed).toBe(false);
    const report = JSON.parse(created.text) as { studyId: string; questionNodeId: string };
    expect(report).toStrictEqual({
      status: 'created',
      studyId: anyId,
      title: 'Hearts that cannot see',
      passageNodeId: anyId,
      questionNodeId: anyId,
    });
    const { studyId, questionNodeId } = report;
    const study = await send(owner, 'get', `/v1/studies/${studyId}`);
    expect(study.body).toMatchObject({
      title: 'Hearts that cannot see',
      startingReference: { label: 'Deuteronomy 29:4' },
      mainQuestion: { nodeId: questionNodeId, text: 'Is Moses blaming God?', status: 'open' },
    });
    const said = await send(owner, 'get', `/v1/studies/${studyId}/events?limit=50`);
    expect(
      (said.body as { items: { displayText: string }[] }).items.map((item) => item.displayText),
    ).toStrictEqual(['Started this study from a chat with Claude']);

    const added = await add(claude, studyId, {
      nodes: [{ key: 't', type: 'thought', text: 'Sight is a gift.', reason: 'So far' }],
      links: [{ from: 't', to: questionNodeId, type: 'answers', reason: 'A first answer' }],
    });
    expect(statuses(added)).toStrictEqual(['added', 'added']);
  });

  it('starts an empty study from a title alone, and answers with the study there is when the title is taken', async () => {
    const [owner, other] = [await signedInUser(), await signedInUser()];
    const claude = await claudeWith(await connect(owner));
    const first = JSON.parse((await use(claude, 'create_study', { title: 'Romans 9' })).text) as {
      studyId: string;
    };
    expect(first).toStrictEqual({
      status: 'created',
      studyId: anyId,
      title: 'Romans 9',
      passageNodeId: null,
      questionNodeId: null,
    });
    const again = await use(claude, 'create_study', { title: ' romans 9 ', passage: 'Rom 9:1' });
    expect(again.failed).toBe(false);
    expect(JSON.parse(again.text)).toStrictEqual({
      status: 'already_exists',
      studyId: first.studyId,
      title: 'Romans 9',
      state: 'active',
    });
    expect(await Study.count({ where: { ownerId: owner.id } })).toBe(1);
    // Long titles that differ only at the end are two studies.
    for (const end of ['one', 'two']) {
      const long = await use(claude, 'create_study', { title: `${'a'.repeat(190)} ${end}` });
      expect(JSON.parse(long.text)).toMatchObject({ status: 'created' });
    }

    // Another account's title is nobody else's business, and a trashed study frees its own.
    const theirs = await use(await claudeWith(await connect(other)), 'create_study', {
      title: 'Romans 9',
    });
    expect(JSON.parse(theirs.text)).toMatchObject({ status: 'created' });
    const trashed = await send(owner, 'delete', `/v1/studies/${first.studyId}`, {
      expectedRevision: 1,
    });
    expect(trashed.status).toBe(200);
    const fresh = await use(claude, 'create_study', { title: 'Romans 9' });
    expect(JSON.parse(fresh.text)).toMatchObject({ status: 'created' });
  });

  it('starts no study from a passage that does not exist, or without a title', async () => {
    const owner = await signedInUser();
    const claude = await claudeWith(await connect(owner));
    const wrong = await use(claude, 'create_study', { title: 'Isaiah', passage: 'Isaiah 6:99' });
    expect(wrong.failed).toBe(false);
    expect(JSON.parse(wrong.text)).toStrictEqual({
      status: 'not_created',
      problem: 'That passage does not exist in the translation of this study.',
    });
    expect((await use(claude, 'create_study', { title: '  ' })).failed).toBe(true);
    expect(await Study.count({ where: { ownerId: owner.id } })).toBe(0);
  });

  it('adds all of a batch or none of it, and nothing to a study that is archived', async () => {
    const owner = await signedInUser();
    const { studyId } = await newStudy(owner);
    const claude = await claudeWith(await connect(owner));
    const before = await studyState(studyId);
    // The first link fails, after every node of the batch was written.
    const additions: unknown = app.get(ClaudeAdditionsService);
    const link = vi
      .spyOn(additions as { addLink: () => Promise<void> }, 'addLink')
      .mockRejectedValueOnce(new Error('the database went away'));
    expect(await use(claude, 'add_to_study', { studyId, ...CONVERSATION })).toStrictEqual({
      failed: true,
      text: 'That did not work. Try again in a moment.',
    });
    expect(link).toHaveBeenCalledOnce();
    link.mockRestore();
    expect(await studyState(studyId)).toStrictEqual(before);

    const archived = await send(owner, 'post', `/v1/studies/${studyId}/archive`, {
      expectedRevision: before.revision,
    });
    expect(archived.status).toBe(200);
    const closed = await studyState(studyId);
    expect(await use(claude, 'add_to_study', { studyId, ...CONVERSATION })).toStrictEqual({
      failed: true,
      text: 'This study is archived or in the trash. It can be read but not added to.',
    });
    expect(await studyState(studyId)).toStrictEqual(closed);
  });

  it("POST /v1/mcp reaches only the studies of the key's own account, and a key opens no other route", async () => {
    const [alice, bob] = [await signedInUser(), await signedInUser()];
    const { studyId } = await newStudy(alice);
    const before = await studyState(studyId);
    const key = await connect(bob);
    const claude = await claudeWith(key);
    expect(JSON.parse((await use(claude, 'list_studies')).text)).toStrictEqual({ studies: [] });
    for (const [tool, args] of [
      ['read_study', {}],
      ['read_passage', { reference: 'John 1:1' }],
      ['add_to_study', CONVERSATION],
    ] as const) {
      expect(await use(claude, tool, { studyId, ...args })).toStrictEqual({
        failed: true,
        text: 'There is no such study. Call list_studies.',
      });
    }
    expect(await studyState(studyId)).toStrictEqual(before);

    const http = request(app.getHttpServer());
    const withKey = await http.get('/v1/studies').set('Authorization', `Bearer ${key}`);
    expect(answer(withKey)).toStrictEqual([401, UNAUTHENTICATED]);
    // Nor does a session open Claude's route.
    const withCookie = await http.post('/v1/mcp').set('Cookie', bob.cookie).send({});
    expect(answer(withCookie)).toStrictEqual([401, UNAUTHENTICATED]);
  });

  it('GET, POST and DELETE /v1/me/claude act on the signed-in account alone: a new key replaces the old, and disconnecting stops it', async () => {
    const [alice, bob] = [await signedInUser(), await signedInUser()];
    const bobKey = await connect(bob);
    const nothing = { connected: false, connectedAt: null, lastUsedAt: null };
    expect(answer(await send(alice, 'get', '/v1/me/claude'))).toStrictEqual([200, nothing]);
    const first = await connect(alice);
    const second = await connect(alice);
    await expect(claudeWith(first)).rejects.toThrow();
    await claudeWith(second);
    expect(answer(await send(alice, 'get', '/v1/me/claude'))).toStrictEqual([
      200,
      { connected: true, connectedAt: anyTime, lastUsedAt: anyTime },
    ]);
    expect((await send(alice, 'delete', '/v1/me/claude')).status).toBe(204);
    await expect(claudeWith(second)).rejects.toThrow();
    expect(answer(await send(alice, 'get', '/v1/me/claude'))).toStrictEqual([200, nothing]);
    await claudeWith(bobKey);
    // Whatever signs the other devices out ends the key as well.
    const third = await connect(alice);
    expect((await send(alice, 'delete', '/v1/me/devices')).status).toBe(204);
    await expect(claudeWith(third)).rejects.toThrow();
    // An account being deleted is closed to Claude at once.
    await User.update({ deletionRequestedAt: new Date() }, { where: { id: bob.id } });
    await expect(claudeWith(bobKey)).rejects.toThrow();
  });

  it('reads a whole study and exact Bible text, but nothing of a study whose AI is off', async () => {
    const owner = await signedInUser();
    const { studyId, question } = await newStudy(owner);
    const claude = await claudeWith(await connect(owner));
    const study = JSON.parse((await use(claude, 'read_study', { studyId })).text) as {
      nodes: object[];
    };
    expect(study.nodes).toStrictEqual([
      { id: question, type: 'question', text: 'Why could Israel not see?', status: 'open' },
    ]);
    const full = await use(claude, 'read_study', { studyId, history: true });
    expect(full.text).toContain('## Study Thread');
    const passage = JSON.parse(
      (await use(claude, 'read_passage', { studyId, reference: 'John 11:35' })).text,
    ) as object;
    expect(passage).toStrictEqual({
      reference: 'John 11:35',
      translation: expect.any(String),
      text: 'Jesus wept.',
    });

    await send(owner, 'put', `/v1/studies/${studyId}/ai/settings`, {
      expectedRevision: 1,
      aiEnabled: false,
    }).then((res) => expect(res.status).toBe(200));
    for (const [tool, args] of [
      ['read_study', {}],
      ['read_passage', { reference: 'John 11:35' }],
      ['add_to_study', CONVERSATION],
    ] as const) {
      expect(await use(claude, tool, { studyId, ...args })).toStrictEqual({
        failed: true,
        text: 'The user turned AI off for this study, so you cannot read it or add to it.',
      });
    }
  });

  it('is marked in a published copy: what Claude added, and not the node it linked to (ADR 0004)', async () => {
    const owner = await signedInUser();
    const { studyId, question } = await newStudy(owner);
    const claude = await claudeWith(await connect(owner));
    await add(claude, studyId, {
      nodes: [{ key: 'isa', type: 'scripture', text: 'Isaiah 6:9-10', reason: 'The same words' }],
      links: [{ from: 'isa', to: question, type: 'raises_question', reason: 'It asks this' }],
    });
    const preview = await send(owner, 'get', `/v1/studies/${studyId}/publication/preview`);
    const { study } = preview.body as PublicationPreview;
    expect([
      study.nodes.map((node) => [node.type, node.fromAi]),
      study.links.map((link) => link.fromAi),
    ]).toStrictEqual([
      [
        ['question', false],
        ['scripture', true],
      ],
      [true],
    ]);

    // A duplicated study has none of that history, nor has a duplicate of the duplicate.
    let copyId = studyId;
    for (let n = 0; n < 2; n += 1) {
      const copy = await send(owner, 'post', `/v1/studies/${copyId}/duplicate`, {});
      copyId = (copy.body as DuplicateStudyResponse).studyId;
      const copied = await send(owner, 'get', `/v1/studies/${copyId}/publication/preview`);
      expect(
        (copied.body as PublicationPreview).study.nodes.map((node) => [node.type, node.fromAi]),
      ).toStrictEqual([
        ['question', false],
        ['scripture', true],
      ]);
    }
  });
});
