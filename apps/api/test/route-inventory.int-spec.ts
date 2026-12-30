import { METHODS, type Server } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { type INestApplication, Module, RequestMethod, type Type } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { MetadataScanner, ModulesContainer, Reflector } from '@nestjs/core';
import request from 'supertest';
import ts from 'typescript';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IS_PUBLIC } from '../src/modules/identity/public.decorator';
import { createTestApp } from './app';
import { UNAUTHENTICATED } from './support/envelopes';
import { MutationProbeModule } from './support/mutation-probe';
import { OwnerIsolationProbeModule } from './support/owner-isolation-probe';

/**
 * Names one test that proves another user gets the neutral 404 (or only their own data) on this
 * route. Checked against the spec's syntax tree, not just the file's existence (see
 * `crossUserTestProblems`).
 */
interface CrossUserTest {
  /** Integration spec in this directory, e.g. `owner-isolation.int-spec.ts`. */
  file: string;
  /** The exact title string passed to `it(...)` / `test(...)` / `it.each(...)(...)`. */
  test: string;
}

type Access =
  { access: 'public'; why: string } | { access: 'private'; crossUserTest: CrossUserTest };
type PrivateAccess = Extract<Access, { access: 'private' }>;

const OWNER_ISOLATION = 'owner-isolation.int-spec.ts';

/**
 * Every route the production AppModule serves (NFR-SEC-001, AGENTS.md rule 1: "Every new private
 * route gets a cross-user integration test"). This list must match the running app exactly
 * (`@All()` routes appear as `ALL <path>`), so adding a route fails CI until it is listed here:
 * - `public`: give a reason. The handler or its controller must carry `@Public()`, and the route
 *   must not answer 401 without a session.
 * - `private`: it must answer 401 without a session, and name its cross-user test by file and
 *   exact title. That test must exist as a live `it`/`test` call making a whole-body
 *   `toStrictEqual` assertion, in a spec that references this route's path.
 */
const ROUTES: Record<string, Access> = {
  'GET /v1/health': { access: 'public', why: 'readiness probe, check states only' },
  'GET /v1/health/live': { access: 'public', why: 'liveness probe, no data' },
  'GET /v1/about': { access: 'public', why: 'about this server, no user data' },
  'GET /v1/openapi.json': { access: 'public', why: 'API description, no user data' },
  'POST /v1/auth/password/sign-up': { access: 'public', why: 'creates an account' },
  'POST /v1/auth/password/sign-in': { access: 'public', why: 'signs in' },
  'POST /v1/auth/password/reset': { access: 'public', why: 'sets a password with a code' },
  'POST /v1/auth/otp/start': { access: 'public', why: 'emails a code' },
  'GET /v1/auth/options': { access: 'public', why: 'the ways to sign in, no user data' },
  'GET /v1/auth/google/start': { access: 'public', why: 'sends the browser to Google' },
  'GET /v1/auth/google/callback': { access: 'public', why: 'signs in with what Google answers' },
  'POST /v1/auth/logout': { access: 'public', why: 'revokes whatever session the cookie names' },
  'GET /v1/me': {
    access: 'private',
    crossUserTest: { file: OWNER_ISOLATION, test: 'GET /v1/me returns only the signed-in user' },
  },
  // The account's own settings act only on the session's user.
  'GET /v1/me/security': {
    access: 'private',
    crossUserTest: {
      file: 'account-settings.int-spec.ts',
      test: "lists and signs out only the signed-in user's own devices",
    },
  },
  'PUT /v1/me/password': {
    access: 'private',
    crossUserTest: {
      file: 'account-settings.int-spec.ts',
      test: "changes only the signed-in user's password, and signs out only their other devices",
    },
  },
  'POST /v1/me/email/start': {
    access: 'private',
    crossUserTest: {
      file: 'account-settings.int-spec.ts',
      test: 'moves only the signed-in user to the email the code went to',
    },
  },
  'PUT /v1/me/email': {
    access: 'private',
    crossUserTest: {
      file: 'account-settings.int-spec.ts',
      test: 'moves only the signed-in user to the email the code went to',
    },
  },
  'POST /v1/me/email/confirm': {
    access: 'private',
    crossUserTest: {
      file: 'account-settings.int-spec.ts',
      test: "confirms only the signed-in user's own email",
    },
  },
  'POST /v1/me/two-step/start': {
    access: 'private',
    crossUserTest: {
      file: 'two-step.int-spec.ts',
      test: 'sets up, uses and turns off two-step sign-in for the signed-in user alone',
    },
  },
  'PUT /v1/me/two-step': {
    access: 'private',
    crossUserTest: {
      file: 'two-step.int-spec.ts',
      test: 'sets up, uses and turns off two-step sign-in for the signed-in user alone',
    },
  },
  'DELETE /v1/me/two-step': {
    access: 'private',
    crossUserTest: {
      file: 'two-step.int-spec.ts',
      test: 'sets up, uses and turns off two-step sign-in for the signed-in user alone',
    },
  },
  'POST /v1/me/two-step/recovery-codes': {
    access: 'private',
    crossUserTest: {
      file: 'two-step.int-spec.ts',
      test: 'sets up, uses and turns off two-step sign-in for the signed-in user alone',
    },
  },
  'POST /v1/me/google/start': {
    access: 'private',
    crossUserTest: {
      file: 'google-sign-in.int-spec.ts',
      test: 'connects and disconnects Google for the signed-in user alone',
    },
  },
  'DELETE /v1/me/google': {
    access: 'private',
    crossUserTest: {
      file: 'google-sign-in.int-spec.ts',
      test: 'connects and disconnects Google for the signed-in user alone',
    },
  },
  'DELETE /v1/me/devices': {
    access: 'private',
    crossUserTest: {
      file: 'account-settings.int-spec.ts',
      test: "lists and signs out only the signed-in user's own devices",
    },
  },
  'DELETE /v1/me/devices/:deviceId': {
    access: 'private',
    crossUserTest: {
      file: 'account-settings.int-spec.ts',
      test: "lists and signs out only the signed-in user's own devices",
    },
  },
  'GET /v1/me/preferences': {
    access: 'private',
    crossUserTest: {
      file: 'preferences.int-spec.ts',
      test: 'GET /v1/me/preferences and PUT /v1/me/preferences touch only the signed-in user',
    },
  },
  'PUT /v1/me/preferences': {
    access: 'private',
    crossUserTest: {
      file: 'preferences.int-spec.ts',
      test: 'GET /v1/me/preferences and PUT /v1/me/preferences touch only the signed-in user',
    },
  },
  // Account deletion (BIB-48) acts only on the session's own account: another user keeps theirs.
  'DELETE /v1/me': {
    access: 'private',
    crossUserTest: {
      file: 'account-deletion.int-spec.ts',
      test: "DELETE /v1/me deletes only the signed-in user's account: sign-in and every session stop at once, the purge removes every private row, and another user keeps theirs",
    },
  },
  // Exports (BIB-47, BIB-48): another user's export, study or signed link is the same 404 as an
  // absent one; an account export holds only the session owner's studies.
  'POST /v1/me/exports': {
    access: 'private',
    crossUserTest: {
      file: 'exports.int-spec.ts',
      test: 'exports the account with its profile and every study, and only its own',
    },
  },
  'GET /v1/studies/:studyId/publication': {
    access: 'private',
    crossUserTest: {
      file: 'publication.int-spec.ts',
      test: 'GET, PUT, POST and DELETE /v1/studies/:studyId/publication and its preview give another user the same neutral 404 as an absent or malformed id',
    },
  },
  'GET /v1/studies/:studyId/publication/preview': {
    access: 'private',
    crossUserTest: {
      file: 'publication.int-spec.ts',
      test: 'GET, PUT, POST and DELETE /v1/studies/:studyId/publication and its preview give another user the same neutral 404 as an absent or malformed id',
    },
  },
  'PUT /v1/studies/:studyId/publication': {
    access: 'private',
    crossUserTest: {
      file: 'publication.int-spec.ts',
      test: 'GET, PUT, POST and DELETE /v1/studies/:studyId/publication and its preview give another user the same neutral 404 as an absent or malformed id',
    },
  },
  'POST /v1/studies/:studyId/publication': {
    access: 'private',
    crossUserTest: {
      file: 'publication.int-spec.ts',
      test: 'GET, PUT, POST and DELETE /v1/studies/:studyId/publication and its preview give another user the same neutral 404 as an absent or malformed id',
    },
  },
  'DELETE /v1/studies/:studyId/publication': {
    access: 'private',
    crossUserTest: {
      file: 'publication.int-spec.ts',
      test: 'GET, PUT, POST and DELETE /v1/studies/:studyId/publication and its preview give another user the same neutral 404 as an absent or malformed id',
    },
  },
  'GET /v1/public/studies/:publicId': {
    access: 'public',
    why: 'a study its author published (ADR 0004), by its unguessable link id',
  },
  'POST /v1/studies/:studyId/exports': {
    access: 'private',
    crossUserTest: {
      file: 'exports.int-spec.ts',
      test: 'POST /v1/studies/:studyId/exports, GET /v1/exports/:exportId and its download give another user the same neutral 404 as an absent or malformed id',
    },
  },
  'GET /v1/exports/:exportId': {
    access: 'private',
    crossUserTest: {
      file: 'exports.int-spec.ts',
      test: 'POST /v1/studies/:studyId/exports, GET /v1/exports/:exportId and its download give another user the same neutral 404 as an absent or malformed id',
    },
  },
  'GET /v1/exports/:exportId/download': {
    access: 'private',
    crossUserTest: {
      file: 'exports.int-spec.ts',
      test: 'POST /v1/studies/:studyId/exports, GET /v1/exports/:exportId and its download give another user the same neutral 404 as an absent or malformed id',
    },
  },
  // Shared corpus data, not owner-scoped: the cross-user test proves another user gets the same
  // shared reference and nothing user-specific.
  'POST /v1/bible/resolve': {
    access: 'private',
    crossUserTest: {
      file: 'bible-resolve.int-spec.ts',
      test: 'gives another user the same shared reference for the same input',
    },
  },
  // Shared corpus data, not owner-scoped: another user gets the same results.
  'GET /v1/bible/search': {
    access: 'private',
    crossUserTest: {
      file: 'bible-search.int-spec.ts',
      test: 'gives another user the same shared results for the same query',
    },
  },
  // Shared corpus data, not owner-scoped: another user gets the same chapter or edition list.
  'GET /v1/bible/passages': {
    access: 'private',
    crossUserTest: {
      file: 'bible-passages.int-spec.ts',
      test: 'gives another user the same shared chapter for the same request',
    },
  },
  'POST /v1/bible/references': {
    access: 'private',
    crossUserTest: {
      file: 'bible-passages.int-spec.ts',
      test: 'answers 401 without a session and gives another user the same shared reference',
    },
  },
  // Anchors are values over shared corpus data, not owner-scoped: another user gets the same
  // anchor or resolution, and nothing user-specific (BIB-18).
  'POST /v1/bible/anchors': {
    access: 'private',
    crossUserTest: {
      file: 'bible-anchors.int-spec.ts',
      test: 'answers 401 without a session and gives another user the same shared anchor',
    },
  },
  'POST /v1/bible/anchors/resolve': {
    access: 'private',
    crossUserTest: {
      file: 'bible-anchors.int-spec.ts',
      test: 'gives another user the same shared resolution',
    },
  },
  'GET /v1/bible/translations': {
    access: 'private',
    crossUserTest: {
      file: 'bible-passages.int-spec.ts',
      test: 'answers 401 without a session and gives another user the same shared list',
    },
  },
  // Creation has no existing resource to hide: the cross-user test proves receipts are per owner,
  // so another user's identical Idempotency-Key creates their own study, never a replay.
  'POST /v1/studies': {
    access: 'private',
    crossUserTest: {
      file: 'studies.int-spec.ts',
      test: 'POST /v1/studies keeps Idempotency-Keys per owner: another user reusing a key gets their own study',
    },
  },
  // The library lists only the session owner's studies; the cross-user test shows another user's
  // studies, tag ids, search words and cursors yield nothing.
  'GET /v1/studies': {
    access: 'private',
    crossUserTest: {
      file: 'study-library.int-spec.ts',
      test: "GET /v1/studies lists only the signed-in user's studies: another user's studies, tag ids, search hits and cursors reveal nothing",
    },
  },
  'GET /v1/studies/:studyId': {
    access: 'private',
    crossUserTest: {
      file: 'studies.int-spec.ts',
      test: 'GET /v1/studies/:studyId gives another user the same neutral 404 as an absent or malformed id',
    },
  },
  'PATCH /v1/studies/:studyId': {
    access: 'private',
    crossUserTest: {
      file: 'study-edit.int-spec.ts',
      test: 'PATCH /v1/studies/:studyId gives another user the same neutral 404 as an absent or malformed id, writing nothing',
    },
  },
  'DELETE /v1/studies/:studyId': {
    access: 'private',
    crossUserTest: {
      file: 'study-lifecycle.int-spec.ts',
      test: 'DELETE /v1/studies/:studyId gives another user the same neutral 404 as an absent or malformed id, writing nothing',
    },
  },
  'POST /v1/studies/:studyId/duplicate': {
    access: 'private',
    crossUserTest: {
      file: 'study-duplicate.int-spec.ts',
      test: 'POST /v1/studies/:studyId/duplicate gives another user the same neutral 404 as an absent or malformed id, copying nothing',
    },
  },
  'POST /v1/studies/:studyId/archive': {
    access: 'private',
    crossUserTest: {
      file: 'study-lifecycle.int-spec.ts',
      test: 'POST /v1/studies/:studyId/archive gives another user the same neutral 404 as an absent or malformed id, writing nothing',
    },
  },
  'POST /v1/studies/:studyId/unarchive': {
    access: 'private',
    crossUserTest: {
      file: 'study-lifecycle.int-spec.ts',
      test: 'POST /v1/studies/:studyId/unarchive gives another user the same neutral 404 as an absent or malformed id, writing nothing',
    },
  },
  'POST /v1/studies/:studyId/restore': {
    access: 'private',
    crossUserTest: {
      file: 'study-lifecycle.int-spec.ts',
      test: 'POST /v1/studies/:studyId/restore gives another user the same neutral 404 as an absent or malformed id, writing nothing',
    },
  },
  // Notes (BIB-23): Bob's calls on Alice's notes, absent and malformed ids, and Alice's note under
  // Bob's own study all answer the same 404, and nothing of either user changes.
  'POST /v1/studies/:studyId/notes': {
    access: 'private',
    crossUserTest: {
      file: 'notes.int-spec.ts',
      test: 'POST /v1/studies/:studyId/notes gives another user the same neutral 404 as an absent or malformed study, writing nothing',
    },
  },
  'GET /v1/studies/:studyId/notes': {
    access: 'private',
    crossUserTest: {
      file: 'notes.int-spec.ts',
      test: "GET /v1/studies/:studyId/notes lists nothing of another user's: their study is the same 404 as an absent one",
    },
  },
  'GET /v1/studies/:studyId/notes/:noteId': {
    access: 'private',
    crossUserTest: {
      file: 'notes.int-spec.ts',
      test: 'GET /v1/studies/:studyId/notes/:noteId gives another user the same neutral 404 as an absent or malformed id',
    },
  },
  'PATCH /v1/studies/:studyId/notes/:noteId': {
    access: 'private',
    crossUserTest: {
      file: 'notes.int-spec.ts',
      test: 'PATCH /v1/studies/:studyId/notes/:noteId gives another user the same neutral 404 as an absent or malformed id, writing nothing',
    },
  },
  'DELETE /v1/studies/:studyId/notes/:noteId': {
    access: 'private',
    crossUserTest: {
      file: 'notes.int-spec.ts',
      test: 'DELETE /v1/studies/:studyId/notes/:noteId gives another user the same neutral 404 as an absent or malformed id, writing nothing',
    },
  },
  'POST /v1/studies/:studyId/notes/:noteId/restore': {
    access: 'private',
    crossUserTest: {
      file: 'notes.int-spec.ts',
      test: 'POST /v1/studies/:studyId/notes/:noteId/restore gives another user the same neutral 404 as an absent or malformed id, writing nothing',
    },
  },
  'GET /v1/studies/:studyId/notes/:noteId/versions': {
    access: 'private',
    crossUserTest: {
      file: 'notes.int-spec.ts',
      test: 'GET /v1/studies/:studyId/notes/:noteId/versions gives another user the same neutral 404 as an absent or malformed id',
    },
  },
  'GET /v1/studies/:studyId/notes/:noteId/versions/:versionId': {
    access: 'private',
    crossUserTest: {
      file: 'notes.int-spec.ts',
      test: 'GET /v1/studies/:studyId/notes/:noteId/versions/:versionId gives another user the same neutral 404 as an absent or malformed id',
    },
  },
  // Highlights (BIB-24): Bob's calls on Alice's study and highlights, absent and malformed ids,
  // and Alice's highlight under his own study.
  'POST /v1/studies/:studyId/annotations': {
    access: 'private',
    crossUserTest: {
      file: 'annotations.int-spec.ts',
      test: 'POST /v1/studies/:studyId/annotations gives another user the same neutral 404 as an absent or malformed study, writing nothing',
    },
  },
  'GET /v1/studies/:studyId/annotations': {
    access: 'private',
    crossUserTest: {
      file: 'annotations.int-spec.ts',
      test: "GET /v1/studies/:studyId/annotations lists nothing of another user's: their study is the same 404 as an absent one",
    },
  },
  'PATCH /v1/studies/:studyId/annotations/:annotationId': {
    access: 'private',
    crossUserTest: {
      file: 'annotations.int-spec.ts',
      test: 'PATCH /v1/studies/:studyId/annotations/:annotationId gives another user the same neutral 404 as an absent or malformed id, writing nothing',
    },
  },
  'DELETE /v1/studies/:studyId/annotations/:annotationId': {
    access: 'private',
    crossUserTest: {
      file: 'annotations.int-spec.ts',
      test: 'DELETE /v1/studies/:studyId/annotations/:annotationId gives another user the same neutral 404 as an absent or malformed id, writing nothing',
    },
  },
  // Typed graph nodes (BIB-25): Bob's calls on Alice's study and nodes, absent and malformed
  // ids, Alice's node under his own study, and Alice's node under another of her studies.
  'POST /v1/studies/:studyId/nodes': {
    access: 'private',
    crossUserTest: {
      file: 'nodes.int-spec.ts',
      test: 'POST /v1/studies/:studyId/nodes gives another user the same neutral 404 as an absent or malformed study, writing nothing',
    },
  },
  'GET /v1/studies/:studyId/nodes': {
    access: 'private',
    crossUserTest: {
      file: 'nodes.int-spec.ts',
      test: "GET /v1/studies/:studyId/nodes lists nothing of another user's: their study is the same 404 as an absent one",
    },
  },
  'GET /v1/studies/:studyId/nodes/:nodeId': {
    access: 'private',
    crossUserTest: {
      file: 'nodes.int-spec.ts',
      test: 'GET /v1/studies/:studyId/nodes/:nodeId gives another user the same neutral 404 as an absent or malformed id',
    },
  },
  'PATCH /v1/studies/:studyId/nodes/:nodeId': {
    access: 'private',
    crossUserTest: {
      file: 'nodes.int-spec.ts',
      test: 'PATCH /v1/studies/:studyId/nodes/:nodeId gives another user the same neutral 404 as an absent or malformed id, writing nothing',
    },
  },
  // Node delete, restore (BIB-31) and duplicate (BIB-61): Bob's calls on Alice's node, absent and
  // malformed ids, Alice's node under his own study, and under another of her studies.
  'DELETE /v1/studies/:studyId/nodes/:nodeId': {
    access: 'private',
    crossUserTest: {
      file: 'node-lifecycle.int-spec.ts',
      test: 'DELETE /v1/studies/:studyId/nodes/:nodeId gives another user the same neutral 404 as an absent or malformed id, writing nothing',
    },
  },
  'POST /v1/studies/:studyId/nodes/:nodeId/restore': {
    access: 'private',
    crossUserTest: {
      file: 'node-lifecycle.int-spec.ts',
      test: 'POST /v1/studies/:studyId/nodes/:nodeId/restore gives another user the same neutral 404 as an absent or malformed id, writing nothing',
    },
  },
  'POST /v1/studies/:studyId/nodes/:nodeId/convert': {
    access: 'private',
    crossUserTest: {
      file: 'node-conversion.int-spec.ts',
      test: 'POST /v1/studies/:studyId/nodes/:nodeId/convert gives another user the same neutral 404 as an absent or malformed id, writing nothing',
    },
  },
  'POST /v1/studies/:studyId/nodes/:nodeId/duplicate': {
    access: 'private',
    crossUserTest: {
      file: 'node-lifecycle.int-spec.ts',
      test: 'POST /v1/studies/:studyId/nodes/:nodeId/duplicate gives another user the same neutral 404 as an absent or malformed id, writing nothing',
    },
  },
  // Conclusion versions (BIB-30): Bob's calls on Alice's conclusion's history, absent and malformed
  // ids, Alice's node under his own study, and under another of her studies.
  'GET /v1/studies/:studyId/nodes/:nodeId/versions': {
    access: 'private',
    crossUserTest: {
      file: 'conclusions.int-spec.ts',
      test: 'GET /v1/studies/:studyId/nodes/:nodeId/versions gives another user the same neutral 404 as an absent or malformed id',
    },
  },
  // Typed relationships (BIB-27): Bob's calls on Alice's study, edges and nodes, absent and
  // malformed ids, Alice's edge or nodes under his own study, and her edge under another of her
  // studies.
  'POST /v1/studies/:studyId/edges': {
    access: 'private',
    crossUserTest: {
      file: 'edges.int-spec.ts',
      test: 'POST /v1/studies/:studyId/edges gives another user the same neutral 404 as an absent or malformed study, and never connects their nodes, writing nothing',
    },
  },
  'GET /v1/studies/:studyId/edges': {
    access: 'private',
    crossUserTest: {
      file: 'edges.int-spec.ts',
      test: "GET /v1/studies/:studyId/edges lists nothing of another user's: their study and node are the same 404 as absent ones",
    },
  },
  'PATCH /v1/studies/:studyId/edges/:edgeId': {
    access: 'private',
    crossUserTest: {
      file: 'edges.int-spec.ts',
      test: 'PATCH /v1/studies/:studyId/edges/:edgeId gives another user the same neutral 404 as an absent or malformed id, writing nothing',
    },
  },
  'DELETE /v1/studies/:studyId/edges/:edgeId': {
    access: 'private',
    crossUserTest: {
      file: 'edges.int-spec.ts',
      test: 'DELETE /v1/studies/:studyId/edges/:edgeId gives another user the same neutral 404 as an absent or malformed id, writing nothing',
    },
  },
  'POST /v1/studies/:studyId/edges/:edgeId/restore': {
    access: 'private',
    crossUserTest: {
      file: 'edges.int-spec.ts',
      test: 'POST /v1/studies/:studyId/edges/:edgeId/restore gives another user the same neutral 404 as an absent or malformed id, writing nothing',
    },
  },
  // Study Thread (BIB-55, BIB-32): Bob's calls on Alice's study and events, absent and malformed
  // ids, and Alice's ids inside his own study's activity.
  'POST /v1/studies/:studyId/activity': {
    access: 'private',
    crossUserTest: {
      file: 'thread.int-spec.ts',
      test: "POST /v1/studies/:studyId/activity gives another user the same neutral 404 as an absent or malformed study, and refuses another user's node and event ids, writing nothing",
    },
  },
  'GET /v1/studies/:studyId/events': {
    access: 'private',
    crossUserTest: {
      file: 'thread.int-spec.ts',
      test: "GET /v1/studies/:studyId/events lists nothing of another user's: their study is the same 404 as an absent one",
    },
  },
  'GET /v1/studies/:studyId/events/:eventId': {
    access: 'private',
    crossUserTest: {
      file: 'thread.int-spec.ts',
      test: 'GET /v1/studies/:studyId/events/:eventId gives another user the same neutral 404 as an absent or malformed id',
    },
  },
  // Sessions (BIB-33) and resume (BIB-34).
  'POST /v1/studies/:studyId/sessions/end': {
    access: 'private',
    crossUserTest: {
      file: 'sessions.int-spec.ts',
      test: 'POST /v1/studies/:studyId/sessions/end gives another user the same neutral 404 as an absent or malformed study, ending nothing',
    },
  },
  'GET /v1/studies/:studyId/resume': {
    access: 'private',
    crossUserTest: {
      file: 'resume.int-spec.ts',
      test: 'GET /v1/studies/:studyId/resume gives another user the same neutral 404 as an absent or malformed study',
    },
  },
  'PATCH /v1/studies/:studyId/view-state': {
    access: 'private',
    crossUserTest: {
      file: 'resume.int-spec.ts',
      test: "PATCH /v1/studies/:studyId/view-state gives another user the same neutral 404 as an absent or malformed study, and refuses Alice's node in Bob's study, writing nothing",
    },
  },
  // Graph snapshot and layout (BIB-28): Bob's calls on Alice's study, absent, malformed and
  // past-window studies, and Alice's node under his own study.
  'GET /v1/studies/:studyId/graph': {
    access: 'private',
    crossUserTest: {
      file: 'graph.int-spec.ts',
      test: 'GET /v1/studies/:studyId/graph gives another user the same neutral 404 as an absent, malformed or past-window study',
    },
  },
  // BIB-52: usage against the safety caps, counts only.
  'GET /v1/studies/:studyId/limits': {
    access: 'private',
    crossUserTest: {
      file: 'safety-limits.int-spec.ts',
      test: 'GET /v1/studies/:studyId/limits gives another user the same neutral 404 as an absent or malformed id',
    },
  },
  'PATCH /v1/studies/:studyId/positions': {
    access: 'private',
    crossUserTest: {
      file: 'graph.int-spec.ts',
      test: 'PATCH /v1/studies/:studyId/positions gives another user the same neutral 404 as an absent or malformed study, writing nothing',
    },
  },
  // The study scene's pictures: Bob's calls on Alice's study and node, absent and malformed ids, and
  // Alice's node under his own study.
  'PUT /v1/studies/:studyId/nodes/:nodeId/picture': {
    access: 'private',
    crossUserTest: {
      file: 'graph.int-spec.ts',
      test: 'PUT /v1/studies/:studyId/nodes/:nodeId/picture gives another user the same neutral 404 as an absent or malformed id, writing nothing',
    },
  },
  // Branches (BIB-60): Bob's calls on Alice's study, branch and nodes, absent and malformed ids,
  // and Alice's node or branch under his own study.
  'POST /v1/studies/:studyId/branches': {
    access: 'private',
    crossUserTest: {
      file: 'branches.int-spec.ts',
      test: "POST /v1/studies/:studyId/branches gives another user the same neutral 404 as an absent or malformed study, and never roots a branch at another user's node, writing nothing",
    },
  },
  'PATCH /v1/studies/:studyId/branches/:branchId/members': {
    access: 'private',
    crossUserTest: {
      file: 'branches.int-spec.ts',
      test: "PATCH /v1/studies/:studyId/branches/:branchId/members gives another user the same neutral 404 as an absent or malformed id, and never moves another user's node into a branch, writing nothing",
    },
  },
  // AI consent (BIB-40): the session's own account only; another user's consent never moves.
  'GET /v1/me/ai-consent': {
    access: 'private',
    crossUserTest: {
      file: 'ai-jobs.int-spec.ts',
      test: 'GET /v1/me/ai-consent and PUT /v1/me/ai-consent touch only the signed-in user',
    },
  },
  'PUT /v1/me/ai-consent': {
    access: 'private',
    crossUserTest: {
      file: 'ai-jobs.int-spec.ts',
      test: 'GET /v1/me/ai-consent and PUT /v1/me/ai-consent touch only the signed-in user',
    },
  },
  // Study AI switch, requests and jobs (BIB-39/40): Bob's calls on Alice's study and job.
  'GET /v1/studies/:studyId/ai/settings': {
    access: 'private',
    crossUserTest: {
      file: 'ai-jobs.int-spec.ts',
      test: "gives another user the same 404 on a study's AI settings, requests and jobs, writing nothing",
    },
  },
  'PUT /v1/studies/:studyId/ai/settings': {
    access: 'private',
    crossUserTest: {
      file: 'ai-jobs.int-spec.ts',
      test: "gives another user the same 404 on a study's AI settings, requests and jobs, writing nothing",
    },
  },
  'POST /v1/studies/:studyId/ai/summary': {
    access: 'private',
    crossUserTest: {
      file: 'ai-jobs.int-spec.ts',
      test: "gives another user the same 404 on a study's AI settings, requests and jobs, writing nothing",
    },
  },
  'GET /v1/studies/:studyId/ai/jobs/:jobId': {
    access: 'private',
    crossUserTest: {
      file: 'ai-jobs.int-spec.ts',
      test: "gives another user the same 404 on a study's AI settings, requests and jobs, writing nothing",
    },
  }, // BIB-42: relationship proposals and their accept / reject: Bob's calls on Alice's study.
  'POST /v1/studies/:studyId/ai/relationships': {
    access: 'private',
    crossUserTest: {
      file: 'ai-suggestions.int-spec.ts',
      test: "gives another user the same 404 on a study's relationship requests and suggestions, writing nothing",
    },
  },
  'GET /v1/studies/:studyId/ai/suggestions': {
    access: 'private',
    crossUserTest: {
      file: 'ai-suggestions.int-spec.ts',
      test: "gives another user the same 404 on a study's relationship requests and suggestions, writing nothing",
    },
  },
  'POST /v1/studies/:studyId/ai/suggestions/:suggestionId/accept': {
    access: 'private',
    crossUserTest: {
      file: 'ai-suggestions.int-spec.ts',
      test: "gives another user the same 404 on a study's relationship requests and suggestions, writing nothing",
    },
  },
  'POST /v1/studies/:studyId/ai/suggestions/:suggestionId/reject': {
    access: 'private',
    crossUserTest: {
      file: 'ai-suggestions.int-spec.ts',
      test: "gives another user the same 404 on a study's relationship requests and suggestions, writing nothing",
    },
  },
  // BIB-43/44/45: the living summary, tension/question/passage requests, proposals and the
  // deterministic reasoning path: Bob's calls on Alice's study.
  'GET /v1/studies/:studyId/summary': {
    access: 'private',
    crossUserTest: {
      file: 'ai-insights.int-spec.ts',
      test: "gives another user the same 404 on a study's summary, insight requests, proposals and reasoning, writing nothing",
    },
  },
  'POST /v1/studies/:studyId/ai/tensions': {
    access: 'private',
    crossUserTest: {
      file: 'ai-insights.int-spec.ts',
      test: "gives another user the same 404 on a study's summary, insight requests, proposals and reasoning, writing nothing",
    },
  },
  'POST /v1/studies/:studyId/ai/questions': {
    access: 'private',
    crossUserTest: {
      file: 'ai-insights.int-spec.ts',
      test: "gives another user the same 404 on a study's summary, insight requests, proposals and reasoning, writing nothing",
    },
  },
  'POST /v1/studies/:studyId/ai/passages': {
    access: 'private',
    crossUserTest: {
      file: 'ai-insights.int-spec.ts',
      test: "gives another user the same 404 on a study's summary, insight requests, proposals and reasoning, writing nothing",
    },
  },
  'GET /v1/studies/:studyId/ai/proposals': {
    access: 'private',
    crossUserTest: {
      file: 'ai-insights.int-spec.ts',
      test: "gives another user the same 404 on a study's summary, insight requests, proposals and reasoning, writing nothing",
    },
  },
  'POST /v1/studies/:studyId/ai/proposals/:proposalId/accept': {
    access: 'private',
    crossUserTest: {
      file: 'ai-insights.int-spec.ts',
      test: "gives another user the same 404 on a study's summary, insight requests, proposals and reasoning, writing nothing",
    },
  },
  'POST /v1/studies/:studyId/ai/proposals/:proposalId/reject': {
    access: 'private',
    crossUserTest: {
      file: 'ai-insights.int-spec.ts',
      test: "gives another user the same 404 on a study's summary, insight requests, proposals and reasoning, writing nothing",
    },
  },
  // The user's own Claude (ADR 0003). `/v1/mcp` takes the account's Claude key, not a session;
  // its cross-user test shows a key reaches only its own account.
  'GET /v1/me/claude': {
    access: 'private',
    crossUserTest: {
      file: 'claude.int-spec.ts',
      test: 'GET, POST and DELETE /v1/me/claude act on the signed-in account alone: a new key replaces the old, and disconnecting stops it',
    },
  },
  'POST /v1/me/claude': {
    access: 'private',
    crossUserTest: {
      file: 'claude.int-spec.ts',
      test: 'GET, POST and DELETE /v1/me/claude act on the signed-in account alone: a new key replaces the old, and disconnecting stops it',
    },
  },
  'DELETE /v1/me/claude': {
    access: 'private',
    crossUserTest: {
      file: 'claude.int-spec.ts',
      test: 'GET, POST and DELETE /v1/me/claude act on the signed-in account alone: a new key replaces the old, and disconnecting stops it',
    },
  },
  'ALL /v1/mcp': {
    access: 'private',
    crossUserTest: {
      file: 'claude.int-spec.ts',
      test: "POST /v1/mcp reaches only the studies of the key's own account, and a key opens no other route",
    },
  },
  'GET /v1/studies/:studyId/nodes/:nodeId/reasoning': {
    access: 'private',
    crossUserTest: {
      file: 'ai-insights.int-spec.ts',
      test: "gives another user the same 404 on a study's summary, insight requests, proposals and reasoning, writing nothing",
    },
  },
};

/** Test-only private routes mounted by the probe modules (never by AppModule). */
const PROBE_ROUTES: Record<string, PrivateAccess> = {
  'GET /v1/__test/studies/:studyId': {
    access: 'private',
    crossUserTest: { file: OWNER_ISOLATION, test: 'gets the neutral 404 for %s' },
  },
  'GET /v1/__test/studies/:studyId/nodes/:nodeId': {
    access: 'private',
    crossUserTest: { file: OWNER_ISOLATION, test: 'gets the neutral 404 for %s' },
  },
  'POST /v1/__test/studies/:studyId/mutations': {
    access: 'private',
    crossUserTest: {
      file: 'mutations.int-spec.ts',
      test: 'gets the neutral 404 when another user mutates a study they do not own',
    },
  },
  'POST /v1/__test/studies/:studyId/nodes/:nodeId/mutations': {
    access: 'private',
    crossUserTest: {
      file: 'mutations.int-spec.ts',
      test: 'gets the neutral 404 when another user mutates a node of a study they do not own',
    },
  },
};

/** Every test-only probe on top of the real AppModule. */
@Module({ imports: [OwnerIsolationProbeModule, MutationProbeModule] })
class AllProbesModule {}

interface RouteLayer {
  route?: { path: string; methods: Record<string, boolean> };
}

/**
 * Method + path of every route mounted on the underlying Express router. An `@All()` route is
 * recorded once as `ALL <path>`: Express 5 mounts it as every method in `http.METHODS` (older
 * routers flag it `_all`), and either form must still fail the inventory until it is listed.
 */
function mountedRoutes(app: INestApplication<Server>): string[] {
  const express = app.getHttpAdapter().getInstance() as { router: { stack: RouteLayer[] } };
  const routes = new Set<string>();
  for (const layer of express.router.stack) {
    if (!layer.route) continue;
    const { path, methods } = layer.route;
    const enabled = Object.keys(methods).filter((method) => methods[method]);
    if (enabled.includes('_all') || METHODS.every((m) => enabled.includes(m.toLowerCase()))) {
      routes.add(`ALL ${path}`);
      continue;
    }
    for (const method of enabled) routes.add(`${method.toUpperCase()} ${path}`);
  }
  return [...routes].sort();
}

interface RouteHandler {
  controller: Type<unknown>;
  handler: (...args: unknown[]) => unknown;
}

/**
 * Method + path → controller class and handler, read from Nest's route metadata (the same
 * metadata the router is built from), so `@Public()` can be read with the Reflector exactly as
 * `SessionGuard` reads it.
 */
function routeHandlers(app: INestApplication<Server>): Map<string, RouteHandler> {
  const scanner = new MetadataScanner();
  const handlers = new Map<string, RouteHandler>();
  for (const module of app.get(ModulesContainer).values()) {
    for (const wrapper of module.controllers.values()) {
      const controller = wrapper.metatype as Type<unknown> | null;
      if (!controller) continue;
      const prototype = controller.prototype as Record<string, unknown>;
      const controllerPaths = asArray(Reflect.getMetadata(PATH_METADATA, controller) as unknown);
      for (const name of scanner.getAllMethodNames(prototype)) {
        const handler = prototype[name] as RouteHandler['handler'];
        const methodPaths = asArray(Reflect.getMetadata(PATH_METADATA, handler) as unknown);
        const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
        if (method === undefined || methodPaths.length === 0) continue;
        for (const controllerPath of controllerPaths) {
          for (const methodPath of methodPaths) {
            const path = `/v1/${controllerPath}/${methodPath}`
              .replace(/\/+/g, '/')
              .replace(/\/$/, '');
            handlers.set(`${RequestMethod[method]} ${path}`, { controller, handler });
          }
        }
      }
    }
  }
  return handlers;
}

function asArray(value: unknown): string[] {
  if (value === undefined) return [];
  return (Array.isArray(value) ? value : [value]).map(String);
}

function isPublic(app: INestApplication<Server>, route: string): boolean {
  const target = routeHandlers(app).get(route);
  if (!target) throw new Error(`no handler metadata for ${route}`);
  return (
    app
      .get(Reflector)
      .getAllAndOverride<boolean | undefined>(IS_PUBLIC, [target.handler, target.controller]) ===
    true
  );
}

/** Fills `:param` segments with a random UUID so the request reaches the route. */
function concretePath(path: string): string {
  return path.replace(/:[A-Za-z0-9_]+/g, () => randomUUID());
}

function call(
  app: INestApplication<Server>,
  route: string,
): ReturnType<ReturnType<typeof request>['get']> {
  const [method = '', path = ''] = route.split(' ');
  const verb = (method === 'ALL' ? 'get' : method.toLowerCase()) as
    'get' | 'post' | 'put' | 'patch' | 'delete';
  return request(app.getHttpServer())
    [verb](concretePath(path))
    .set('Content-Type', 'application/json');
}

/**
 * A regex matching the route's path as a whole string or template literal in a spec: literal
 * segments verbatim, each `:param` either a `${...}` substitution or a concrete segment.
 */
function pathLiteralPattern(path: string): RegExp {
  const segments = path
    .split('/')
    .map((segment) =>
      segment.startsWith(':')
        ? String.raw`(?:\$\{[^}]+\}|[A-Za-z0-9_.~%-]+)`
        : segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    );
  return new RegExp(`^[\`'"]${segments.join('/')}(?:[?\`'"])`);
}

const TEST_FUNCTIONS = new Set(['it', 'test']);
const SKIPPED_CALLEE = /(^x(it|test|describe)\b)|\.(skip|skipIf|runIf|todo|fails)\b/;

/** `it` / `test` (live), or `it.each(table)` / `test.each(table)` (whose result is then called). */
function isTestCallee(callee: ts.Expression): boolean {
  if (ts.isIdentifier(callee)) return TEST_FUNCTIONS.has(callee.text);
  return (
    ts.isCallExpression(callee) &&
    ts.isPropertyAccessExpression(callee.expression) &&
    callee.expression.name.text === 'each' &&
    ts.isIdentifier(callee.expression.expression) &&
    TEST_FUNCTIONS.has(callee.expression.expression.text)
  );
}

/** Every string / template literal inside `node`, as written in the source. */
function literalsIn(node: ts.Node, source: ts.SourceFile): string[] {
  const found: string[] = [];
  const visit = (child: ts.Node): void => {
    if (
      ts.isStringLiteral(child) ||
      ts.isNoSubstitutionTemplateLiteral(child) ||
      ts.isTemplateExpression(child)
    ) {
      found.push(child.getText(source));
    }
    ts.forEachChild(child, visit);
  };
  visit(node);
  return found;
}

/** Every identifier used inside `node`. */
function identifiersIn(node: ts.Node): Set<string> {
  const found = new Set<string>();
  const visit = (child: ts.Node): void => {
    if (ts.isIdentifier(child)) found.add(child.text);
    ts.forEachChild(child, visit);
  };
  visit(node);
  return found;
}

/**
 * Why `link` does not point at a real cross-user test for `path` (empty = it does). The spec is
 * parsed with the TypeScript compiler, so a title or path that appears only in a comment does not
 * count. The named test must be a single live (not skipped/todo) `it`/`test` call that makes a
 * whole-body `toStrictEqual` assertion and itself references the route's path: as a literal in
 * the test (its `.each` table included), or through a helper the test calls that is declared in
 * the same file (e.g. `const studyPath = (id) => \`/v1/__test/studies/${id}\``).
 */
function crossUserTestProblems(link: CrossUserTest, path: string): string[] {
  const file = resolve(__dirname, link.file);
  if (!link.file.endsWith('.int-spec.ts') || basename(__filename) === link.file) {
    return [`${link.file} is not another integration spec`];
  }
  if (!existsSync(file)) return [`${link.file} does not exist`];
  const source = ts.createSourceFile(
    file,
    readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );

  const matches: ts.CallExpression[] = [];
  /** Name → declaration, for helpers a test may build the path with. */
  const declarations = new Map<string, ts.Node>();
  const visit = (node: ts.Node): void => {
    if ((ts.isFunctionDeclaration(node) || ts.isVariableDeclaration(node)) && node.name) {
      if (ts.isIdentifier(node.name)) declarations.set(node.name.text, node);
    }
    if (ts.isCallExpression(node) && isTestCallee(node.expression)) {
      const [title] = node.arguments;
      if (
        title &&
        (ts.isStringLiteral(title) || ts.isNoSubstitutionTemplateLiteral(title)) &&
        title.text === link.test
      ) {
        matches.push(node);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  const [match, ...extra] = matches;
  if (!match || extra.length > 0) {
    return [
      `expected exactly one live test titled ${JSON.stringify(link.test)}, found ${matches.length}`,
    ];
  }
  const problems: string[] = [];
  for (let parent = match.parent; !ts.isSourceFile(parent); parent = parent.parent) {
    if (ts.isCallExpression(parent) && SKIPPED_CALLEE.test(parent.expression.getText(source))) {
      problems.push(`the test is inside a skipped block (${parent.expression.getText(source)})`);
    }
  }
  if (!/\.toStrictEqual\(/.test(match.getText(source))) {
    problems.push('the test makes no whole-body toStrictEqual assertion');
  }
  const reachable = [
    ...literalsIn(match, source),
    ...[...identifiersIn(match)].flatMap((name) => {
      const declaration = declarations.get(name);
      return declaration ? literalsIn(declaration, source) : [];
    }),
  ];
  const pattern = pathLiteralPattern(path);
  if (!reachable.some((literal) => pattern.test(literal))) {
    problems.push(`the test never references ${path}`);
  }
  return problems;
}

describe('route inventory', () => {
  let app: INestApplication<Server>;
  let probe: INestApplication<Server>;

  beforeAll(async () => {
    app = await createTestApp();
    probe = await createTestApp(AllProbesModule);
  });

  afterAll(async () => {
    await app.close();
    await probe.close();
  });

  it('lists exactly the routes the app serves', () => {
    expect(mountedRoutes(app)).toStrictEqual(Object.keys(ROUTES).sort());
  });

  it('resolves every mounted route to a handler (so @Public() metadata can be checked)', () => {
    expect([...routeHandlers(app).keys()].sort()).toStrictEqual(mountedRoutes(app));
    expect([...routeHandlers(probe).keys()].sort()).toStrictEqual(mountedRoutes(probe));
  });

  it('detects routes that are not listed (the probe app mounts the probe routes)', () => {
    const unlisted = mountedRoutes(probe).filter((route) => !(route in ROUTES));
    expect(unlisted).toStrictEqual(Object.keys(PROBE_ROUTES).sort());
  });

  const privateRoutes: [string, PrivateAccess, 'app' | 'probe'][] = [
    ...Object.entries(ROUTES).flatMap(([route, entry]): [string, PrivateAccess, 'app'][] =>
      entry.access === 'private' ? [[route, entry, 'app']] : [],
    ),
    ...Object.entries(PROBE_ROUTES).map(([route, entry]): [string, PrivateAccess, 'probe'] => [
      route,
      entry,
      'probe',
    ]),
  ];

  it.each(privateRoutes)(
    '%s requires a session and names a real cross-user test',
    async (route, entry, target) => {
      const server = target === 'app' ? app : probe;
      expect(crossUserTestProblems(entry.crossUserTest, route.split(' ')[1] ?? '')).toStrictEqual(
        [],
      );
      expect(isPublic(server, route)).toBe(false);
      const res = await call(server, route);
      expect(res.status).toBe(401);
      expect(res.body).toStrictEqual(UNAUTHENTICATED);
    },
  );

  it.each(Object.entries(ROUTES).filter(([, entry]) => entry.access === 'public'))(
    '%s carries @Public() and is reachable without a session',
    async (route) => {
      expect(isPublic(app, route)).toBe(true);
      const res = await call(app, route);
      expect(res.status).not.toBe(401);
    },
  );

  describe('the cross-user test check', () => {
    const studyRoute = '/v1/__test/studies/:studyId';

    it('accepts the real link', () => {
      expect(
        crossUserTestProblems(
          { file: OWNER_ISOLATION, test: 'gets the neutral 404 for %s' },
          studyRoute,
        ),
      ).toStrictEqual([]);
    });

    it('refuses a title that is not a test in the named file', () => {
      expect(
        crossUserTestProblems(
          { file: 'health.int-spec.ts', test: 'gets the neutral 404 for %s' },
          studyRoute,
        ),
      ).toStrictEqual([
        'expected exactly one live test titled "gets the neutral 404 for %s", found 0',
      ]);
    });

    it('refuses a real test that never exercises the route, even in a file that does', () => {
      // auth.int-spec.ts calls '/v1/me' in other tests; this one only calls sign-in routes.
      expect(
        crossUserTestProblems(
          {
            file: 'auth.int-spec.ts',
            test: 'refuses a form-encoded start with 415: no code sent, no challenge kept',
          },
          '/v1/me',
        ),
      ).toStrictEqual(['the test never references /v1/me']);
      // The real /v1/me cross-user test is not a cross-user test for the probe study route.
      expect(
        crossUserTestProblems(
          { file: OWNER_ISOLATION, test: 'GET /v1/me returns only the signed-in user' },
          studyRoute,
        ),
      ).toStrictEqual([`the test never references ${studyRoute}`]);
    });

    it('refuses a real test that makes no whole-body assertion', () => {
      expect(
        crossUserTestProblems(
          {
            file: OWNER_ISOLATION,
            test: 'refuses a lock without a transaction (it would protect nothing)',
          },
          studyRoute,
        ),
      ).toStrictEqual([
        'the test makes no whole-body toStrictEqual assertion',
        `the test never references ${studyRoute}`,
      ]);
    });

    it('refuses a missing file and pointing at the inventory itself', () => {
      expect(
        crossUserTestProblems({ file: 'nope.int-spec.ts', test: 'x' }, studyRoute),
      ).toStrictEqual(['nope.int-spec.ts does not exist']);
      expect(
        crossUserTestProblems(
          { file: basename(__filename), test: 'accepts the real link' },
          studyRoute,
        ),
      ).toStrictEqual([`${basename(__filename)} is not another integration spec`]);
    });
  });
});
