import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import type {
  AcceptDraftsResponse,
  ConnectClaudeResponse,
  CreateStudyResponse,
  DraftLink,
  DraftListResponse,
  DraftNode,
} from '@bible-artisan/contracts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DATABASE } from '../src/database/database.module';
import type { Database } from '../src/database/database';
import { StudyEdge } from '../src/database/models/study-edge.model';
import { StudyEvent } from '../src/database/models/study-event.model';
import { StudyNode } from '../src/database/models/study-node.model';
import { Study } from '../src/database/models/study.model';
import { User } from '../src/database/models/user.model';
import type { DraftReport } from '../src/modules/ai/chat-drafts.service';
import { SessionService } from '../src/modules/identity/session.service';
import { createTestApp } from './app';
import { envelope, NOT_FOUND, UNAUTHENTICATED } from './support/envelopes';

interface Owner {
  id: string;
  cookie: string;
}

const anyId: unknown = expect.stringMatching(/^[0-9a-f]{8}-/);
const anyTime: unknown = expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/);

const draftsPath = (studyId: string): string => `/v1/studies/${studyId}/ai/drafts`;
const acceptPath = (studyId: string): string => `/v1/studies/${studyId}/ai/drafts/accept`;
const dismissPath = (studyId: string): string => `/v1/studies/${studyId}/ai/drafts/dismiss`;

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
 * ADR 0003, through the real HTTP API and the official MCP client, as Claude connects: what the
 * chat draws stays outside the study until the user adds it with their own session.
 */
describe('drafts from a chat with Claude', () => {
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
  async function draft(client: Client, studyId: string, batch: object): Promise<DraftReport> {
    const { failed, text } = await use(client, 'draft', { studyId, ...batch });
    expect(failed).toBe(false);
    return JSON.parse(text) as DraftReport;
  }

  async function newStudy(owner: Owner, question = 'Why could Israel not see?') {
    const res = await send(owner, 'post', '/v1/studies', { question });
    expect(res.status).toBe(201);
    const { studyId, questionNodeId } = res.body as CreateStudyResponse;
    return { studyId, question: questionNodeId ?? '' };
  }
  async function openDrafts(owner: Owner, studyId: string) {
    const { items } = (await send(owner, 'get', draftsPath(studyId))).body as DraftListResponse;
    return {
      items,
      nodes: items.filter((item): item is DraftNode => item.kind === 'node'),
      links: items.filter((item): item is DraftLink => item.kind === 'link'),
    };
  }
  const decision = (drafts: { id: string; revision: number }[]) => ({
    drafts: drafts.map(({ id, revision }) => ({ id, expectedRevision: revision })),
  });
  /** Everything a study holds that a draft must not touch. */
  async function studyState(studyId: string) {
    const study = await Study.findByPk(studyId, { rejectOnEmpty: true });
    return {
      revision: study.revision,
      contentRevision: study.contentRevision,
      nodes: await StudyNode.count({ where: { studyId } }),
      edges: await StudyEdge.count({ where: { studyId } }),
      events: await StudyEvent.count({ where: { studyId } }),
    };
  }

  it('draws a conversation as drafts, changing nothing in the study, and adds the group the user accepts', async () => {
    const owner = await signedInUser();
    const { studyId } = await newStudy(owner);
    const claude = await claudeWith(await connect(owner));
    const before = await studyState(studyId);

    const { studies } = JSON.parse((await use(claude, 'list_studies')).text) as {
      studies: { id: string }[];
    };
    expect(studies.map((study) => study.id)).toStrictEqual([studyId]);
    const report = await draft(claude, studyId, CONVERSATION);
    expect([...report.nodes, ...report.links].map((entry) => entry.status)).toStrictEqual(
      Array(7).fill('drafted'),
    );
    expect(await studyState(studyId)).toStrictEqual(before);

    const { items, nodes, links } = await openDrafts(owner, studyId);
    const idOf = new Map(nodes.map((node) => [node.label, node.id]));
    expect(nodes.map((node) => [node.type, node.label])).toStrictEqual([
      ['scripture', 'Deuteronomy 29:4'],
      ['scripture', 'Isaiah 6:9–10'],
      ['scripture', 'John 12:37–40'],
      ['question', 'Is Moses blaming God?'],
    ]);
    expect(links[1]).toStrictEqual({
      id: anyId,
      kind: 'link',
      revision: 1,
      type: 'quotation',
      source: { kind: 'draft', id: idOf.get('John 12:37–40') },
      target: { kind: 'draft', id: idOf.get('Isaiah 6:9–10') },
      reason: 'John 12:40 quotes Isaiah 6:10',
      createdAt: anyTime,
    });

    const key = randomUUID();
    const accepted = await send(owner, 'post', acceptPath(studyId), decision(items), key);
    expect(accepted.status).toBe(200);
    const body = accepted.body as AcceptDraftsResponse;
    expect(body.accepted.map((one) => one.outcome)).toStrictEqual(Array(7).fill('created'));
    const edges = await StudyEdge.findAll({ where: { studyId }, order: [['createdAt', 'ASC']] });
    expect(edges.map((edge) => [edge.type, edge.origin, edge.note])).toStrictEqual([
      ['parallels', 'ai', 'Heart, eyes and ears in both'],
      ['quotation', 'ai', 'John 12:40 quotes Isaiah 6:10'],
      ['raises_question', 'ai', 'The LORD has not given it'],
    ]);
    const after = await studyState(studyId);
    // Seven created events, and one acceptance beside each.
    expect(after).toStrictEqual({
      ...after,
      nodes: before.nodes + 4,
      edges: 3,
      events: before.events + 14,
    });
    expect((await openDrafts(owner, studyId)).items).toStrictEqual([]);

    // The same request again, and the same decision under a new key: nothing is added twice.
    expect(answer(await send(owner, 'post', acceptPath(studyId), decision(items), key))).toEqual([
      200,
      body,
    ]);
    const again = await send(owner, 'post', acceptPath(studyId), decision(items), randomUUID());
    expect((again.body as AcceptDraftsResponse).accepted.map((one) => one.outcome)).toStrictEqual(
      Array(7).fill('existing'),
    );
    expect(await studyState(studyId)).toStrictEqual(after);

    // Claude repeating itself finds it all there.
    const repeated = await draft(claude, studyId, CONVERSATION);
    expect([...repeated.nodes, ...repeated.links].map((entry) => entry.status)).toStrictEqual(
      Array(7).fill('already_in_study'),
    );
  });

  it('links to nodes of the study and to drafts by id, and follows a drafted node once it is added', async () => {
    const owner = await signedInUser();
    const { studyId, question } = await newStudy(owner);
    const claude = await claudeWith(await connect(owner));
    await draft(claude, studyId, {
      nodes: [{ key: 't', type: 'thought', text: 'Sight is a gift.', reason: 'So far' }],
      links: [{ from: 't', to: question, type: 'answers', reason: 'A first answer' }],
    });
    const first = await openDrafts(owner, studyId);
    const [thought] = first.nodes;
    const [link] = first.links;
    expect(link?.target).toStrictEqual({ kind: 'node', id: question });

    // The link alone has nothing to start from.
    expect(
      answer(await send(owner, 'post', acceptPath(studyId), decision([link as DraftLink]))),
    ).toStrictEqual([
      422,
      envelope({
        code: 'AI_DRAFT_NEEDS_NODE',
        message: 'Add the drafted nodes this link joins first',
      }),
    ]);
    const added = await send(owner, 'post', acceptPath(studyId), decision([thought as DraftNode]));
    const nodeId = (added.body as AcceptDraftsResponse).accepted[0]?.nodeId;
    expect((await openDrafts(owner, studyId)).links.map((one) => one.source)).toStrictEqual([
      { kind: 'node', id: nodeId },
    ]);
    expect(
      (await send(owner, 'post', acceptPath(studyId), decision([link as DraftLink]))).status,
    ).toBe(200);
  });

  it('never drafts a passage that does not exist, a link that cannot hold, or what the user dismissed', async () => {
    const owner = await signedInUser();
    const { studyId, question } = await newStudy(owner);
    const claude = await claudeWith(await connect(owner));
    const report = await draft(claude, studyId, {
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
    });
    expect(report).toStrictEqual({
      nodes: [
        {
          key: 'none',
          status: 'not_drafted',
          problem: 'That passage does not exist in the translation of this study.',
        },
        { key: 'isa', status: 'drafted', draftId: anyId },
        { key: 't', status: 'drafted', draftId: anyId },
      ],
      links: [
        {
          from: 'none',
          to: 'isa',
          status: 'not_drafted',
          problem:
            '"none" is not a key drafted in this call, a node of the study or an open draft.',
        },
        {
          from: 't',
          to: 'isa',
          status: 'not_drafted',
          problem: '"answers" has to point to a question.',
        },
        { from: 'isa', to: question, status: 'drafted', draftId: anyId },
      ],
    });

    // Dismissing the passage takes its link along.
    const { nodes } = await openDrafts(owner, studyId);
    const [passage] = nodes;
    const dismissed = await send(
      owner,
      'post',
      dismissPath(studyId),
      decision([passage as DraftNode]),
    );
    expect(answer(dismissed)).toStrictEqual([
      200,
      { dismissed: [passage?.id], lastEventSequence: expect.any(String) },
    ]);
    expect((await openDrafts(owner, studyId)).items.map((item) => item.id)).toStrictEqual([
      nodes[1]?.id,
    ]);
    const again = await draft(claude, studyId, {
      nodes: [{ key: 'isa', type: 'scripture', text: 'Isa 6:9', reason: 'Again' }],
    });
    expect(again.nodes).toStrictEqual([
      {
        key: 'isa',
        status: 'not_drafted',
        problem: 'The user dismissed this before. Do not draft it again.',
      },
    ]);

    // Claude takes back its own draft; the user can no longer add it.
    const [thought] = nodes.slice(1);
    await use(claude, 'withdraw_drafts', { studyId, draftIds: [thought?.id] });
    expect((await openDrafts(owner, studyId)).items).toStrictEqual([]);
    expect(
      answer(await send(owner, 'post', acceptPath(studyId), decision([thought as DraftNode]))),
    ).toStrictEqual([
      422,
      envelope({
        code: 'AI_SUGGESTION_NOT_PROPOSED',
        message: 'This suggestion is no longer open',
      }),
    ]);
  });

  it('needs the revision of every draft it decides on: 428 without one, 409 on a stale one, adding none of the group', async () => {
    const owner = await signedInUser();
    const { studyId } = await newStudy(owner);
    await draft(await claudeWith(await connect(owner)), studyId, CONVERSATION);
    const { items } = await openDrafts(owner, studyId);
    const before = await studyState(studyId);
    for (const path of [acceptPath(studyId), dismissPath(studyId)]) {
      const missing = await send(owner, 'post', path, { drafts: [{ id: items[0]?.id }] });
      expect([missing.status, (missing.body as { code: string }).code]).toStrictEqual([
        428,
        'REVISION_MISSING',
      ]);
      const stale = await send(owner, 'post', path, {
        drafts: items.map(({ id }, index) => ({ id, expectedRevision: index === 0 ? 9 : 1 })),
      });
      expect([
        stale.status,
        (stale.body as { currentRevision: number }).currentRevision,
      ]).toStrictEqual([409, 1]);
    }
    expect(await studyState(studyId)).toStrictEqual(before);
    expect((await openDrafts(owner, studyId)).items).toStrictEqual(items);
  });

  it('gives another user the same neutral 404 on a study and its drafts as an absent or malformed id, writing nothing', async () => {
    const [alice, bob] = [await signedInUser(), await signedInUser()];
    const { studyId } = await newStudy(alice);
    const own = await newStudy(bob);
    await draft(await claudeWith(await connect(alice)), studyId, CONVERSATION);
    const { items } = await openDrafts(alice, studyId);
    const before = await studyState(studyId);
    for (const id of [studyId, randomUUID(), 'nope']) {
      expect(answer(await send(bob, 'get', draftsPath(id)))).toStrictEqual([404, NOT_FOUND]);
      for (const path of [acceptPath(id), dismissPath(id)]) {
        expect(answer(await send(bob, 'post', path, decision(items)))).toStrictEqual([
          404,
          NOT_FOUND,
        ]);
      }
    }
    // Her drafts under his own study.
    for (const path of [acceptPath(own.studyId), dismissPath(own.studyId)]) {
      expect(answer(await send(bob, 'post', path, decision(items)))).toStrictEqual([
        404,
        NOT_FOUND,
      ]);
    }
    expect(await studyState(studyId)).toStrictEqual(before);
    expect((await openDrafts(alice, studyId)).items).toStrictEqual(items);
  });

  it("POST /v1/mcp reaches only the studies of the key's own account, and a key opens no other route", async () => {
    const [alice, bob] = [await signedInUser(), await signedInUser()];
    const { studyId } = await newStudy(alice);
    const key = await connect(bob);
    const claude = await claudeWith(key);
    expect(JSON.parse((await use(claude, 'list_studies')).text)).toStrictEqual({ studies: [] });
    for (const [tool, args] of [
      ['read_study', {}],
      ['read_passage', { reference: 'John 1:1' }],
      ['draft', CONVERSATION],
      ['withdraw_drafts', { draftIds: [randomUUID()] }],
    ] as const) {
      expect(await use(claude, tool, { studyId, ...args })).toStrictEqual({
        failed: true,
        text: 'There is no such study. Call list_studies.',
      });
    }
    expect((await openDrafts(alice, studyId)).items).toStrictEqual([]);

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
      ['draft', CONVERSATION],
    ] as const) {
      expect(await use(claude, tool, { studyId, ...args })).toStrictEqual({
        failed: true,
        text: 'The user turned AI off for this study, so you cannot read it or draft in it.',
      });
    }
  });
});
