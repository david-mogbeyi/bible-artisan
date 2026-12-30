import { z } from 'zod';
import { aboutResponseSchema } from './about';
import { claudeConnectionSchema, connectClaudeResponseSchema } from './claude';
import {
  accountSecurityResponseSchema,
  changeEmailRequestSchema,
  changePasswordRequestSchema,
  confirmEmailRequestSchema,
  connectGoogleRequestSchema,
  disconnectGoogleRequestSchema,
  enableTwoStepRequestSchema,
  meResponseSchema,
  otpStartRequestSchema,
  otpStartResponseSchema,
  passwordResetRequestSchema,
  passwordSignInRequestSchema,
  passwordSignUpRequestSchema,
  recoveryCodesResponseSchema,
  startEmailChangeRequestSchema,
  signInOptionsResponseSchema,
  startGoogleResponseSchema,
  startTwoStepRequestSchema,
  startTwoStepResponseSchema,
  twoStepProofRequestSchema,
} from './auth';
import {
  publicationMutationResponseSchema,
  publicationPreviewSchema,
  publicationResponseSchema,
  publishedStudySchema,
  publishStudyRequestSchema,
  savePublicationRequestSchema,
  unpublishStudyRequestSchema,
} from './publication';
import {
  biblePassageResponseSchema,
  bibleReferenceRequestSchema,
  bibleReferenceResponseSchema,
  bibleTranslationsResponseSchema,
  DEFAULT_SEARCH_LIMIT,
  MAX_SEARCH_CURSOR_LENGTH,
  MAX_SEARCH_LIMIT,
  MAX_SEARCH_QUERY_LENGTH,
  resolveReferenceRequestSchema,
  resolveReferenceResponseSchema,
  SEARCH_MODES,
  searchBibleResponseSchema,
} from './bible';
import {
  anchorSelectionSchema,
  captureAnchorResponseSchema,
  resolveAnchorRequestSchema,
  resolveAnchorResponseSchema,
} from './anchor';
import {
  annotationListResponseSchema,
  annotationMutationResponseSchema,
  annotationStateRequestSchema,
  createAnnotationRequestSchema,
  createAnnotationResponseSchema,
  HIGHLIGHT_COLORS,
  MAX_ANNOTATIONS_PER_STUDY,
  MAX_HIGHLIGHT_LABEL_LENGTH,
  updateAnnotationRequestSchema,
} from './annotation';
import { errorEnvelopeSchema } from './error-envelope';
import { preferencesResponseSchema, updatePreferencesRequestSchema } from './preferences';
import {
  LIMIT_WARNING_RATIO,
  MAX_ACCOUNT_STORAGE_BYTES,
  MAX_EVENTS_PER_STUDY,
  studyLimitsResponseSchema,
} from './limits';
import { healthResponseSchema, livenessResponseSchema } from './health';
import {
  createNoteRequestSchema,
  createNoteResponseSchema,
  MAX_NOTE_CHARACTERS,
  MAX_NOTE_MENTIONS,
  MAX_NOTE_REFERENCES,
  MAX_NOTE_VERSIONS,
  MAX_NOTES_PER_STUDY,
  NOTE_CHECKPOINT_INTERVAL_SECONDS,
  NOTE_LIST_STATES,
  noteListResponseSchema,
  noteMutationResponseSchema,
  noteResponseSchema,
  noteStateRequestSchema,
  noteVersionListResponseSchema,
  noteVersionResponseSchema,
  updateNoteRequestSchema,
} from './note';
import {
  convertNodeRequestSchema,
  convertNodeResponseSchema,
  createNodeRequestSchema,
  createNodeResponseSchema,
  deletedNodeListResponseSchema,
  duplicateNodeRequestSchema,
  duplicateNodeResponseSchema,
  MAX_NODE_TEXT_LENGTH,
  MAX_NODES_PER_STUDY,
  NODE_LIST_STATES,
  nodeDeleteResponseSchema,
  nodeListResponseSchema,
  nodeMutationResponseSchema,
  nodeResponseSchema,
  nodeRestoreResponseSchema,
  nodeStateRequestSchema,
  restoreNodeRequestSchema,
  nodeVersionListResponseSchema,
  updateNodeRequestSchema,
} from './node';
import {
  createEdgeRequestSchema,
  createEdgeResponseSchema,
  edgeListResponseSchema,
  edgeMutationResponseSchema,
  edgeStateRequestSchema,
  MAX_EDGE_NOTE_LENGTH,
  MAX_EDGES_PER_STUDY,
  updateEdgeRequestSchema,
} from './edge';
import {
  branchMutationResponseSchema,
  createBranchRequestSchema,
  createBranchResponseSchema,
  MAX_BRANCH_MEMBER_CHANGES,
  updateBranchMembersRequestSchema,
} from './branch';
import {
  graphResponseSchema,
  MAX_POSITIONS_PER_REQUEST,
  saveNodePictureRequestSchema,
  saveNodePictureResponseSchema,
  savePositionsRequestSchema,
  savePositionsResponseSchema,
} from './graph';
import { createStudyRequestSchema, createStudyResponseSchema, studyResponseSchema } from './study';
import {
  DEFAULT_LIBRARY_LIMIT,
  LIBRARY_STATES,
  MAX_LIBRARY_CURSOR_LENGTH,
  MAX_LIBRARY_LIMIT,
  MAX_LIBRARY_QUERY_LENGTH,
  STUDY_SORTS,
  studyListResponseSchema,
} from './study-library';
import { updateStudyRequestSchema, updateStudyResponseSchema } from './study-edit';
import { studyLifecycleRequestSchema } from './study-lifecycle';
import { duplicateStudyRequestSchema, duplicateStudyResponseSchema } from './study-duplicate';
import {
  createExportRequestSchema,
  deleteAccountRequestSchema,
  deleteAccountResponseSchema,
  EXPORT_RATE_LIMIT,
  exportResponseSchema,
  MAX_EXPORT_BYTES,
} from './export';

/** JSON-schema object as emitted by `z.toJSONSchema` (OpenAPI 3.0 target). */
type SchemaObject = Record<string, unknown>;

export interface OpenApiDocument {
  openapi: '3.0.0';
  info: { title: string; version: string };
  servers: { url: string }[];
  paths: Record<string, Record<string, unknown>>;
  components: {
    securitySchemes: Record<string, SchemaObject>;
    schemas: Record<string, SchemaObject>;
  };
}

/**
 * Converts one Zod schema to an OpenAPI 3.0 schema object with Zod 4's built-in converter.
 * Pure function of the schema: no prototype patching, so it works regardless of which module
 * (main barrel or this subpath) was loaded first.
 */
function toSchema(schema: z.ZodType): SchemaObject {
  const { $schema: _dialect, ...rest } = z.toJSONSchema(schema, { target: 'openapi-3.0' });
  return hoistDefinitions(rest);
}

/**
 * Named recursive schemas (`meta({ id })`, e.g. the note document's `NoteBlock`) come out of the
 * converter as local `definitions` referenced as `#/definitions/<id>`, which an OpenAPI document
 * cannot resolve. They become shared components instead (each id converts identically wherever
 * it appears), and their references point there.
 */
const hoisted: Record<string, SchemaObject> = {};

function hoistDefinitions(converted: SchemaObject): SchemaObject {
  const { definitions, ...rest } = converted as SchemaObject & {
    definitions?: Record<string, SchemaObject>;
  };
  const relink = <T>(value: T): T =>
    JSON.parse(JSON.stringify(value).replaceAll('"#/definitions/', '"#/components/schemas/')) as T;
  for (const [id, definition] of Object.entries(definitions ?? {})) {
    if (id.startsWith('__')) throw new Error(`openapi: name the recursive schema ${id} with meta`);
    hoisted[id] = relink(definition);
  }
  return relink(rest);
}

/**
 * A request body schema as the client sends it (Zod's input side), for schemas whose parsing
 * transforms values (e.g. tag normalization), which have no output-side JSON schema.
 */
function toInputSchema(schema: z.ZodType): SchemaObject {
  const { $schema: _dialect, ...rest } = z.toJSONSchema(schema, {
    target: 'openapi-3.0',
    io: 'input',
  });
  return hoistDefinitions(rest);
}

const ref = (name: string): { $ref: string } => ({ $ref: `#/components/schemas/${name}` });

/**
 * Every error from /v1 is the shared envelope (the global exception filter guarantees it), so
 * each operation documents it as its `default` response.
 */
const errorResponse = {
  description: 'Error (shared error envelope, PRD section 24)',
  content: { 'application/json': { schema: ref('ErrorEnvelope') } },
};

const jsonBody = (name: string): Record<string, unknown> => ({
  required: true,
  content: { 'application/json': { schema: ref(name) } },
});

const jsonResponse = (description: string, name: string): Record<string, unknown> => ({
  description,
  content: { 'application/json': { schema: ref(name) } },
});

const queryParam = (
  name: string,
  required: boolean,
  schema: SchemaObject,
): Record<string, unknown> => ({ name, in: 'query', required, schema });

/** Routes that require the session cookie declare it; every other route is public. */
const sessionCookie = [{ sessionCookie: [] }];

/** Optional on every mutation (PRD section 24); the web app always sends one. */
const idempotencyKeyHeader = {
  name: 'Idempotency-Key',
  in: 'header',
  required: false,
  schema: { type: 'string', format: 'uuid' },
};

const studyIdParam = {
  name: 'studyId',
  in: 'path',
  required: true,
  schema: { type: 'string', format: 'uuid' },
};

const uuidPathParam = (name: string): Record<string, unknown> => ({
  name,
  in: 'path',
  required: true,
  schema: { type: 'string', format: 'uuid' },
});

/** What every note route (BIB-23) shares about ownership. */
const NOTE_OWNERSHIP =
  "Another user's, an absent and a malformed study, note or version id, a note of another study, and a study trashed 30 or more days ago are the same 404.";

/** What every note mutation (BIB-23) shares. */
const NOTE_MUTATION_RULES = `Missing expectedRevision is 428, stale is 409 with currentRevision. The change and its StudyEvent (ids only) commit in one transaction; an archived study is 422 STUDY_ARCHIVED and a trashed one 422 STUDY_TRASHED, with nothing written. Send an Idempotency-Key: a retry with the same key and body replays the original response. ${NOTE_OWNERSHIP}`;

const NODE_OWNERSHIP =
  "Another user's, an absent and a malformed study or node id, a node of another study, and a study trashed 30 or more days ago are the same 404.";

const EDGE_OWNERSHIP =
  "Another user's, an absent and a malformed study, edge or node id, an edge or node of another study, a removed edge, and a study trashed 30 or more days ago are the same 404.";

/** What every edge mutation (BIB-27) shares. */
const EDGE_MUTATION_RULES = `Missing expectedRevision is 428, stale is 409 with currentRevision. The change and its StudyEvent (ids and enums only) commit in one transaction; an archived study is 422 STUDY_ARCHIVED and a trashed one 422 STUDY_TRASHED, with nothing written. Send an Idempotency-Key: a retry with the same key and body replays the original response. The response never carries the note. ${EDGE_OWNERSHIP}`;

const BRANCH_OWNERSHIP =
  "Another user's, an absent and a malformed study, branch or node id, a branch or node of another study, a deleted node, and a study trashed 30 or more days ago are the same 404.";

/** What both branch mutations (BIB-60) share. */
const BRANCH_MUTATION_RULES = `Missing expectedRevision is 428, stale is 409 with currentRevision. Branches are navigation grouping, not content: contentRevision never moves. The change and its StudyEvent (ids only) commit in one transaction; an archived study is 422 STUDY_ARCHIVED and a trashed one 422 STUDY_TRASHED, with nothing written. Send an Idempotency-Key: a retry with the same key and body replays the original response. ${BRANCH_OWNERSHIP}`;

/** What every node mutation (BIB-25) shares. */
const NODE_MUTATION_RULES = `Missing expectedRevision is 428, stale is 409 with currentRevision. The change and its StudyEvent commit in one transaction; an archived study is 422 STUDY_ARCHIVED and a trashed one 422 STUDY_TRASHED, with nothing written. Send an Idempotency-Key: a retry with the same key and body replays the original response. ${NODE_OWNERSHIP}`;

/** The note document rules (NFR-SEC-002), for the routes that take one. */
const NOTE_DOCUMENT_RULES = `content is a Tiptap/ProseMirror document checked against an allowlist: paragraph, heading (level 1-3), bulletList, orderedList (start), listItem, blockquote, text, hardBreak, scriptureReference (referenceId and label, at most ${MAX_NOTE_REFERENCES} per note) and nodeMention (nodeId and label, at most ${MAX_NOTE_MENTIONS} per note, BIB-58) nodes; bold, italic and link (href only, http or https, no credentials) marks. A scriptureReference must name a reference of an active edition and carry exactly its canonical label, else 422 NOTE_REFERENCE_INVALID; it never creates a node. A new or changed nodeMention must name a live node of this study and carry exactly its current label (as the node list shows it), else 422 NOTE_MENTION_INVALID; a mention kept from the stored note is not re-checked, and the note detail lists mentioned nodes deleted since in deletedMentionNodeIds. Anything else (another node, mark or attribute, HTML, an unsafe link, nesting deeper than 12 levels, more than 20,000 nodes) is 400 and nothing is stored. The server derives the plain text; more than ${MAX_NOTE_CHARACTERS.toLocaleString('en-US')} characters of it is 413 NOTE_TOO_LONG, and a body over 1 MiB is 413.`;

/** What every lifecycle route (BIB-22) shares after its own first sentence. */
const LIFECYCLE_RULES =
  "expectedRevision is the study's revision: missing is 428, stale is 409 with currentRevision. The change bumps the revision (never contentRevision) and appends one StudyEvent in the same transaction. Archive, unarchive and trash of a trashed study are 422 STUDY_TRASHED; any other transition not allowed from the current state is 422 LIFECYCLE_TRANSITION_INVALID. Send an Idempotency-Key: a retry with the same key and body replays the original 200. Another user's, an absent, a malformed id, and a study trashed 30 or more days ago are the same 404.";

/** One lifecycle route (BIB-22): same parameters, body and response, its own description. */
const lifecycleOperation = (description: string): Record<string, unknown> => ({
  description: `${description} ${LIFECYCLE_RULES}`,
  security: sessionCookie,
  parameters: [idempotencyKeyHeader, studyIdParam],
  requestBody: jsonBody('StudyLifecycleRequest'),
  responses: {
    200: jsonResponse('The study in its new state', 'UpdateStudyResponse'),
    default: errorResponse,
  },
});

const DUPLICATE_STUDY_DESCRIPTION =
  "Copies one of the signed-in user's active or archived studies into a new active one, in one transaction, titled like the original with (copy) after it. The copy has the original's description, questions, tags and AI switch, and everything live in it: nodes, relationships, branches, layout, pictures, notes and highlights. Its history starts fresh: one study_created event naming the original, one version of each note and conclusion; the original's Study Thread, earlier versions, trash, AI summary and open suggestions stay with it, and the copy is not pinned. The original does not change, so there is no expectedRevision. A trashed study is 422 STUDY_TRASHED, and at the account's storage cap it is 422 STORAGE_LIMIT_REACHED. Send an Idempotency-Key: a retry with the same key and body replays the original 201. Another user's, an absent, a malformed id, and a study trashed 30 or more days ago are the same 404.";

const ACCOUNT_DELETION_DESCRIPTION =
  "Deletes the signed-in account (FR-PRIVACY-001). Needs a fresh code sent to the account's own email with POST /auth/otp/start; a challenge for any other email is 422 OTP_EXPIRED. Sign-in (422 ACCOUNT_DELETED) and every session stop at once, the session cookie is cleared, and the account's private data and export files are purged within seven days. A deletion tombstone keeps a restored backup from serving the account again.";

/** What every export route (BIB-47, BIB-48) shares. */
const EXPORT_RULES =
  "Exports change no study data: no expectedRevision, no StudyEvent. The file is stored for 24 hours; downloadUrl is signed for the session's owner and expires after 15 minutes (GET /exports/{exportId} gives a fresh one). Another user's, an absent, a malformed and an expired id are the same 404.";

/** What both export create routes share: idempotency, the size cap and the rate limit. */
const EXPORT_CREATE_RULES = `Send an Idempotency-Key: a retry with the same key and body replays the original 201 (Idempotent-Replayed: true, the same export) and stores nothing new; the same key with another body is 422 IDEMPOTENCY_KEY_REUSED. An export larger than ${MAX_EXPORT_BYTES / (1024 * 1024)} MB is 413 EXPORT_TOO_LARGE and nothing is stored. At most ${EXPORT_RATE_LIMIT.maxExports} new exports (study and account together) per owner per rolling hour; more is 429 RATE_LIMITED with Retry-After (a replay is never limited).`;

/** Study and account export paths (BIB-47, BIB-48). */
function exportPaths(): Record<string, Record<string, unknown>> {
  const created = {
    201: jsonResponse('The export, ready to download', 'ExportResponse'),
    default: errorResponse,
  };
  return {
    '/studies/{studyId}/exports': {
      post: {
        description: `Exports one owned study as versioned JSON (nodes, edges, branches, conclusion versions with evidence, notes with versions, highlights, Study Thread events, Scripture with attribution, and the basis revision) or a readable Markdown outline. Scripture text is included only where the edition's rights permit export; otherwise the reference stays and the text is labeled as left out. Archived and trashed studies can be exported. ${EXPORT_CREATE_RULES} ${EXPORT_RULES}`,
        security: sessionCookie,
        parameters: [idempotencyKeyHeader, studyIdParam],
        requestBody: jsonBody('CreateExportRequest'),
        responses: created,
      },
    },
    '/me/exports': {
      post: {
        description: `Exports the whole account: its profile and every study inside its recovery window, in the same versioned structure as a study export. ${EXPORT_CREATE_RULES} ${EXPORT_RULES}`,
        security: sessionCookie,
        parameters: [idempotencyKeyHeader],
        requestBody: jsonBody('CreateExportRequest'),
        responses: created,
      },
    },
    '/exports/{exportId}': {
      get: {
        description: `Returns the export's status with a fresh download link. ${EXPORT_RULES}`,
        security: sessionCookie,
        parameters: [uuidPathParam('exportId')],
        responses: {
          200: jsonResponse('The export', 'ExportResponse'),
          default: errorResponse,
        },
      },
    },
    '/exports/{exportId}/download': {
      get: {
        description: `Returns the export file as an attachment (application/json or text/markdown). Needs the owner's session and the link's expires and signature; a bad signature is 404, a valid one older than 15 minutes is 422 EXPORT_LINK_EXPIRED. ${EXPORT_RULES}`,
        security: sessionCookie,
        parameters: [
          uuidPathParam('exportId'),
          queryParam('expires', true, { type: 'string' }),
          queryParam('signature', true, { type: 'string' }),
        ],
        responses: {
          200: {
            description: 'The export file',
            content: {
              'application/json': { schema: { type: 'object' } },
              'text/markdown': { schema: { type: 'string' } },
            },
          },
          default: errorResponse,
        },
      },
    },
  };
}

/** What the routes that change a publication share. */
const PUBLICATION_RULES =
  "expectedRevision is the publication's own revision, 1 until something is saved: missing is 428, stale is 409 with currentRevision. Another user's, an absent and a malformed study id are the same 404; an archived study is accepted, a trashed one is 422 STUDY_TRASHED. The study's own revisions never change. An Idempotency-Key replays the original 200.";

/** Publishing a study, and reading a published one (ADR 0004). */
function publicationPaths(): Record<string, Record<string, unknown>> {
  const changed = {
    200: jsonResponse("The publication's revision and link", 'PublicationMutationResponse'),
    default: errorResponse,
  };
  return {
    '/studies/{studyId}/publication': {
      get: {
        description:
          "The author's sharing choices, with every step, link and note there is to choose from. A step with no setting was added since the study was first published and stays out until one is chosen.",
        security: sessionCookie,
        parameters: [studyIdParam],
        responses: {
          200: jsonResponse('The choices', 'PublicationResponse'),
          default: errorResponse,
        },
      },
      put: {
        description: `Saves the whole draft. Nothing public changes and no event is written. ${PUBLICATION_RULES}`,
        security: sessionCookie,
        parameters: [idempotencyKeyHeader, studyIdParam],
        requestBody: jsonBody('SavePublicationRequest'),
        responses: changed,
      },
      post: {
        description: `Publishes the saved draft as a fixed copy, or replaces the published copy under the same link. contentRevision and viewRevision name the study as it was previewed: when either has moved it is 409 PUBLICATION_PREVIEW_STALE and nothing is published. No shared step is 422 PUBLICATION_EMPTY; a copy over 5 MB is 413 PUBLICATION_TOO_LARGE. study_published. ${PUBLICATION_RULES}`,
        security: sessionCookie,
        parameters: [idempotencyKeyHeader, studyIdParam],
        requestBody: jsonBody('PublishStudyRequest'),
        responses: changed,
      },
      delete: {
        description: `Unpublishes: the link is 404 from now on, publishing again makes a new one, and the draft is kept. 422 PUBLICATION_NOT_PUBLISHED when it isn't published. Works at the study's event cap and the account's storage cap. study_unpublished. ${PUBLICATION_RULES}`,
        security: sessionCookie,
        parameters: [idempotencyKeyHeader, studyIdParam],
        requestBody: jsonBody('UnpublishStudyRequest'),
        responses: changed,
      },
    },
    '/studies/{studyId}/publication/preview': {
      get: {
        description:
          'Exactly what publishing the saved draft now would serve, the revisions to publish it with, and what it would change in the published copy (null when there is none).',
        security: sessionCookie,
        parameters: [studyIdParam],
        responses: {
          200: jsonResponse('The preview', 'PublicationPreview'),
          default: errorResponse,
        },
      },
    },
    '/public/studies/{publicId}': {
      get: {
        description:
          'A published study, for anyone with its link: the fixed copy its author published, with its own ids and no dates. An unknown, malformed or unpublished link, a trashed study and a deleted account are the same 404. At most 60 requests a minute from one address (429 with Retry-After). Never cached.',
        parameters: [{ name: 'publicId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          200: jsonResponse('The published study', 'PublishedStudy'),
          default: errorResponse,
        },
      },
    },
  };
}

/** What the routes that ask for the password again share. */
const PASSWORD_AGAIN =
  'A wrong password is 422 INVALID_CREDENTIALS and counts towards the same limit as signing in: after 10 tries within 15 minutes, 429 with Retry-After.';

/** What the routes that take a two-step code share. */
const CODE_LIMIT =
  'A wrong or used code is 422 TWO_STEP_INVALID; after 5 tries within 15 minutes, 429 with Retry-After.';

/** The account's own settings: how it signs in, and where. */
function accountPaths(): Record<string, Record<string, unknown>> {
  const operation = (
    description: string,
    success: Record<string, unknown>,
    more: Record<string, unknown> = {},
  ): Record<string, unknown> => ({
    description,
    security: sessionCookie,
    ...more,
    responses: { ...success, default: errorResponse },
  });
  return {
    '/me/security': {
      get: operation(
        "Whether the account's email was ever confirmed with a code, whether it has a password, whether two-step sign-in is on, whether a Google account is connected, and the devices it is signed in on, most recently used first.",
        { 200: jsonResponse('How the account signs in', 'AccountSecurityResponse') },
      ),
    },
    '/me/preferences': {
      get: operation(
        'The display name, time zone (null follows the browser), reading size and default translation, with their revision.',
        { 200: jsonResponse('The preferences', 'PreferencesResponse') },
      ),
      put: operation(
        'Replaces the preferences. A missing expectedRevision is 428, a stale one 409 with currentRevision. Send an Idempotency-Key: a retry with the same key and body replays the original 200.',
        { 200: jsonResponse('The preferences', 'PreferencesResponse') },
        {
          parameters: [idempotencyKeyHeader],
          requestBody: jsonBody('UpdatePreferencesRequest'),
        },
      ),
    },
    '/me/password': {
      put: operation(
        `Changes the password, given the current one, and signs out every other device. ${PASSWORD_AGAIN}`,
        { 204: { description: 'Password changed' } },
        { requestBody: jsonBody('ChangePasswordRequest') },
      ),
    },
    '/me/email/start': {
      post: operation(
        `Emails a 10-minute code to the address to change to. An email that already has an account is 422 EMAIL_TAKEN. ${PASSWORD_AGAIN}`,
        { 202: jsonResponse('Code sent', 'OtpStartResponse') },
        { requestBody: jsonBody('StartEmailChangeRequest') },
      ),
    },
    '/me/email': {
      put: operation(
        `Changes the account's email to the one the code was sent to. ${PASSWORD_AGAIN}`,
        { 200: jsonResponse('The user with the new email', 'MeResponse') },
        { requestBody: jsonBody('ChangeEmailRequest') },
      ),
    },
    '/me/email/confirm': {
      post: operation(
        "Confirms the account's own email with a code from POST /auth/otp/start; a code for any other email is 422 OTP_EXPIRED.",
        { 204: { description: 'Email confirmed' } },
        { requestBody: jsonBody('ConfirmEmailRequest') },
      ),
    },
    '/me/two-step/start': {
      post: operation(
        `Makes a new secret for an authenticator app. Signing in does not change until PUT /me/two-step gets a code from it. 422 EMAIL_NOT_CONFIRMED until the account's email is confirmed, and TWO_STEP_ALREADY_ON once it is on. ${PASSWORD_AGAIN}`,
        { 200: jsonResponse('The secret, and the URI a QR code holds', 'StartTwoStepResponse') },
        { requestBody: jsonBody('StartTwoStepRequest') },
      ),
    },
    '/me/two-step': {
      put: operation(
        `Turns two-step sign-in on with a first code from the app, signs out every other device, and answers with the recovery codes, which are never shown again. ${CODE_LIMIT}`,
        { 200: jsonResponse('It is on', 'RecoveryCodesResponse') },
        { requestBody: jsonBody('EnableTwoStepRequest') },
      ),
      delete: operation(
        `Turns two-step sign-in off, given the password and a code. ${CODE_LIMIT} ${PASSWORD_AGAIN}`,
        { 204: { description: 'It is off' } },
        { requestBody: jsonBody('TwoStepProofRequest') },
      ),
    },
    '/me/two-step/recovery-codes': {
      post: operation(
        `Replaces the recovery codes, given the password and a code; the old ones stop working. ${CODE_LIMIT} ${PASSWORD_AGAIN}`,
        { 200: jsonResponse('The new recovery codes', 'RecoveryCodesResponse') },
        { requestBody: jsonBody('TwoStepProofRequest') },
      ),
    },
    '/me/google/start': {
      post: operation(
        `Starts connecting a Google account, and sets the cookie that ties the trip to this browser. Google sends the browser back to /settings?google=connected, or to a problem there. 404 when Google sign-in is not set up. ${PASSWORD_AGAIN}`,
        { 200: jsonResponse('Where to send the browser', 'StartGoogleResponse') },
        { requestBody: jsonBody('ConnectGoogleRequest') },
      ),
    },
    '/me/google': {
      delete: operation(
        `Disconnects the Google account and signs out every other device. The password is needed, so there is always a way in. ${PASSWORD_AGAIN}`,
        { 204: { description: 'Disconnected' } },
        { requestBody: jsonBody('DisconnectGoogleRequest') },
      ),
    },
    '/me/claude': {
      get: operation(
        'Whether a chat with Claude may read and add to the studies of this account.',
        {
          200: jsonResponse('The connection', 'ClaudeConnection'),
        },
      ),
      post: operation(
        'Makes the key Claude connects with, replacing the one before it. The key is shown this once; only its hash is kept.',
        { 201: jsonResponse('The new key', 'ConnectClaudeResponse') },
      ),
      delete: operation('Disconnects Claude: its key stops working at once.', {
        204: { description: 'Disconnected' },
      }),
    },
    '/me/devices': {
      delete: operation('Signs out every device but this one.', {
        204: { description: 'Signed out' },
      }),
    },
    '/me/devices/{deviceId}': {
      delete: operation(
        "Signs out one of the account's own devices. Another user's, an absent and a malformed id are the same 404.",
        { 204: { description: 'Signed out' } },
        { parameters: [uuidPathParam('deviceId')] },
      ),
    },
  };
}

function buildDocument(): OpenApiDocument {
  return {
    openapi: '3.0.0',
    info: { title: 'Bible Artisan API', version: '0.0.0' },
    servers: [{ url: '/v1' }],
    paths: {
      '/health': {
        get: {
          description:
            'Readiness: the database answers, every shipped migration is applied, and the pinned Bible corpus release is active. Public.',
          responses: {
            200: jsonResponse('Ready', 'HealthResponse'),
            503: jsonResponse(
              'Not ready (database down, migrations pending, or Bible corpus missing or corrupt)',
              'HealthResponse',
            ),
            default: errorResponse,
          },
        },
      },
      '/health/live': {
        get: {
          description: 'Liveness: the process serves HTTP. Never touches the database. Public.',
          responses: {
            200: jsonResponse('Alive', 'LivenessResponse'),
            default: errorResponse,
          },
        },
      },
      '/about': {
        get: {
          description:
            'Where to write for help, which outside services this server is set up to use, and the credit line of every translation. Public.',
          responses: {
            200: jsonResponse('About this server', 'AboutResponse'),
            default: errorResponse,
          },
        },
      },
      '/openapi.json': {
        get: {
          description: 'Returns this OpenAPI document.',
          responses: {
            200: {
              description: 'OpenAPI 3.0 document for /v1',
              content: { 'application/json': { schema: { type: 'object' } } },
            },
            default: errorResponse,
          },
        },
      },
      '/auth/password/sign-up': {
        post: {
          description:
            'Creates an account with an email and a password (8 to 128 characters) and sets the session cookie. An email that already has an account is 422 EMAIL_TAKEN.',
          requestBody: jsonBody('PasswordSignUpRequest'),
          responses: {
            201: jsonResponse('Account created; Set-Cookie carries the session', 'MeResponse'),
            default: errorResponse,
          },
        },
      },
      '/auth/password/sign-in': {
        post: {
          description:
            'Signs in with an email and password and sets the session cookie. A wrong password, an unknown email and an account without a password are all 422 INVALID_CREDENTIALS. After 10 tries for an account within 15 minutes: 429 with Retry-After. With two-step sign-in on, the right password without a code is 422 TWO_STEP_REQUIRED, and with a wrong or used one 422 TWO_STEP_INVALID; after 5 codes within 15 minutes, 429.',
          requestBody: jsonBody('PasswordSignInRequest'),
          responses: {
            200: jsonResponse('Signed in; Set-Cookie carries the session', 'MeResponse'),
            default: errorResponse,
          },
        },
      },
      '/auth/password/reset': {
        post: {
          description:
            'Sets a new password with an emailed code from POST /auth/otp/start (max 5 attempts, single use), for an account that forgot its password or never chose one. Signs the account out everywhere, then sets a new session cookie. With two-step sign-in on it sets none (204), except on a device of the account that was still signed in: sign in with the new password and a code.',
          requestBody: jsonBody('PasswordResetRequest'),
          responses: {
            200: jsonResponse('Password set; Set-Cookie carries the session', 'MeResponse'),
            204: { description: 'Password set; sign in with it and a two-step code' },
            default: errorResponse,
          },
        },
      },
      '/auth/otp/start': {
        post: {
          description:
            "Emails a 10-minute code, to choose a new password (POST /auth/password/reset), confirm the account's email (POST /me/email/confirm) or confirm deleting the account (DELETE /me). Resend for the same email is allowed after 60 s (429 with Retry-After before that).",
          requestBody: jsonBody('OtpStartRequest'),
          responses: {
            202: jsonResponse('Code sent', 'OtpStartResponse'),
            default: errorResponse,
          },
        },
      },
      '/auth/options': {
        get: {
          description: 'Which ways to sign in there are besides an email and password.',
          responses: {
            200: jsonResponse('The other ways to sign in', 'SignInOptionsResponse'),
            default: errorResponse,
          },
        },
      },
      '/auth/google/start': {
        get: {
          description:
            'The browser visits this to sign in with Google. Sets a 10-minute cookie that ties the trip to this browser and redirects to Google. 404 when Google sign-in is not set up.',
          parameters: [queryParam('next', false, { type: 'string' })],
          responses: { 302: { description: 'To Google' }, default: errorResponse },
        },
      },
      '/auth/google/callback': {
        get: {
          description:
            'Google sends the browser back here. Signs in to the connected account, or makes one for a verified email that has none, sets the session cookie and redirects to the page asked for. Anything else redirects to /sign-in?problem= with the reason. An account that only shares the email is never signed in to.',
          parameters: [
            queryParam('state', false, { type: 'string' }),
            queryParam('code', false, { type: 'string' }),
            queryParam('error', false, { type: 'string' }),
          ],
          responses: { 302: { description: 'To the web app' }, default: errorResponse },
        },
      },
      '/auth/logout': {
        post: {
          description: 'Revokes the presented session, if any, and clears the session cookie.',
          responses: {
            204: { description: 'Signed out' },
            default: errorResponse,
          },
        },
      },
      '/me': {
        get: {
          description: 'Returns the signed-in user.',
          security: sessionCookie,
          responses: {
            200: jsonResponse('Current user', 'MeResponse'),
            default: errorResponse,
          },
        },
        delete: {
          description: ACCOUNT_DELETION_DESCRIPTION,
          security: sessionCookie,
          requestBody: jsonBody('DeleteAccountRequest'),
          responses: {
            202: jsonResponse(
              'Deletion confirmed; the session cookie is cleared',
              'DeleteAccountResponse',
            ),
            default: errorResponse,
          },
        },
      },
      '/bible/resolve': {
        post: {
          description:
            'Resolves a typed Bible reference against an active edition: a canonical range validated against the imported corpus, book candidates for an ambiguous name, or not_reference. Never returns verse text; an invalid reference is 422, never a nearby verse.',
          security: sessionCookie,
          requestBody: jsonBody('ResolveReferenceRequest'),
          responses: {
            200: jsonResponse('Resolution outcome', 'ResolveReferenceResponse'),
            default: errorResponse,
          },
        },
      },
      '/bible/references': {
        post: {
          description:
            'Returns the shared reference for a chapter, or one verse of it, of an active edition, chosen by book code and numbers (no text parsing) and validated against the imported corpus. Without verse it is the whole chapter: the same reference POST /bible/resolve gives for that chapter. A book, chapter or verse the edition lacks is 422 with a reference error code, never a nearby one. Idempotent upsert; never returns verse text.',
          security: sessionCookie,
          requestBody: jsonBody('BibleReferenceRequest'),
          responses: {
            200: jsonResponse('The reference', 'BibleReferenceResponse'),
            default: errorResponse,
          },
        },
      },
      '/bible/anchors': {
        post: {
          description:
            "Builds a durable Scripture anchor from a reader selection: edition, book, and per verse a half-open range of Unicode code points into the stored text, plus the quote. The server checks every segment against the imported corpus (consecutive verses, offsets within the text, whole verses for kind verses, contiguous text for kind phrase, quote equal to the stored slices joined by one space) and adds each verse's text_sha256. A mismatch is 422 with an ANCHOR_* code and is never repaired; an unknown or inactive edition is 404. Also returns the shared reference for the covered verses (idempotent upsert). Persists nothing else.",
          security: sessionCookie,
          requestBody: jsonBody('AnchorSelection'),
          responses: {
            200: jsonResponse('The anchor and its reference', 'CaptureAnchorResponse'),
            default: errorResponse,
          },
        },
      },
      '/bible/anchors/resolve': {
        post: {
          description:
            'Re-checks a stored anchor against the imported corpus, including every verse checksum. resolved returns the anchor unchanged; unresolved returns it exactly as sent with the first failing reason, and the reference for its verses when they still exist in an active edition, so the reader can reselect. Never moves an anchor to other offsets or verses.',
          security: sessionCookie,
          requestBody: jsonBody('ResolveAnchorRequest'),
          responses: {
            200: jsonResponse('Resolution outcome', 'ResolveAnchorResponse'),
            default: errorResponse,
          },
        },
      },
      '/bible/search': {
        get: {
          description:
            'Searches verse text of an active edition. terms: every word must occur (whole words, case-insensitive, no stemming). phrase: the words occur consecutively with matching punctuation. Every result is verified against the stored verse text, which is returned unchanged with code-point highlight ranges. Relevance order, then canonical order; bounded, cursor-paged. A terms query that is a Bible reference with a chapter or verse (or an invalid one) is 422 SEARCH_QUERY_IS_REFERENCE; a terms query that is only a book name, abbreviation or code is searched as keywords and also returns that book as referenceSuggestion.',
          security: sessionCookie,
          parameters: [
            queryParam('q', true, {
              type: 'string',
              minLength: 1,
              maxLength: MAX_SEARCH_QUERY_LENGTH,
            }),
            queryParam('mode', false, {
              type: 'string',
              enum: [...SEARCH_MODES],
              default: 'terms',
            }),
            queryParam('editionId', true, { type: 'string', format: 'uuid' }),
            queryParam('book', false, { type: 'string', pattern: '^[1-4A-Z][A-Z0-9]{2}$' }),
            queryParam('cursor', false, {
              type: 'string',
              maxLength: MAX_SEARCH_CURSOR_LENGTH,
              pattern: '^[A-Za-z0-9_-]+$',
            }),
            queryParam('limit', false, {
              type: 'integer',
              minimum: 1,
              maximum: MAX_SEARCH_LIMIT,
              default: DEFAULT_SEARCH_LIMIT,
            }),
          ],
          responses: {
            200: jsonResponse('One page of verified results', 'SearchBibleResponse'),
            default: errorResponse,
          },
        },
      },
      '/studies': {
        get: {
          description:
            "Lists the signed-in user's own studies (FR-STUDY-004): pinned studies first, then the rest, each group in the chosen sort (recent: last activity, newest first; created: newest first; title: A to Z by the case-folded title in code-point order, whatever the database collation), ties broken by id. pinnedFirst=false lists every study in the chosen sort, pins ignored (Home's recent studies). q matches studies where every word (case- and width-folded, literal: no wildcards or operators) occurs in the title, the description, one of the study's tag names, or the text of one of its live notes; matchedInNotes says a word was found in a note. tag keeps studies carrying that tag; another user's or an absent tag id matches nothing. Keyset pages: nextCursor is non-null exactly when more studies follow; a cursor is opaque and encrypted, works only for the same user, filters, sort and pinnedFirst, and anything else is 400. state=trashed is the Trash view: trashed studies still inside their 30-day recovery window, each with its purgeAt. No totals.",
          security: sessionCookie,
          parameters: [
            queryParam('q', false, {
              type: 'string',
              minLength: 1,
              maxLength: MAX_LIBRARY_QUERY_LENGTH,
            }),
            queryParam('tag', false, { type: 'string', format: 'uuid' }),
            queryParam('state', false, {
              type: 'string',
              enum: [...LIBRARY_STATES],
              default: 'active',
            }),
            queryParam('sort', false, {
              type: 'string',
              enum: [...STUDY_SORTS],
              default: 'recent',
            }),
            queryParam('pinnedFirst', false, { type: 'boolean', default: true }),
            queryParam('cursor', false, {
              type: 'string',
              maxLength: MAX_LIBRARY_CURSOR_LENGTH,
              pattern: '^[A-Za-z0-9_-]+$',
            }),
            queryParam('limit', false, {
              type: 'integer',
              minimum: 1,
              maximum: MAX_LIBRARY_LIMIT,
              default: DEFAULT_LIBRARY_LIMIT,
            }),
          ],
          responses: {
            200: jsonResponse("One page of the owner's studies", 'StudyListResponse'),
            default: errorResponse,
          },
        },
        post: {
          description:
            'Creates a study for the signed-in user in one transaction: the study (revision 1, content revision 1), a Scripture root node for startingReferenceId, a Question node for question, the initial branch (rooted at the question, else the passage), and one study_created event (sequence 1). Needs a question or a starting reference, or blank: true for an untitled empty study. The title, when omitted, is derived from the reference label, else the question. No expectedRevision (nothing exists yet). Send an Idempotency-Key: a retry with the same key and body replays the original 201 (Idempotent-Replayed: true) and never creates a second study; the same key with a different body is 422 IDEMPOTENCY_KEY_REUSED. An unknown reference, or one whose edition is not active, is 422 REFERENCE_NOT_FOUND and nothing is written.',
          security: sessionCookie,
          parameters: [idempotencyKeyHeader],
          requestBody: jsonBody('CreateStudyRequest'),
          responses: {
            201: jsonResponse('The created study', 'CreateStudyResponse'),
            default: errorResponse,
          },
        },
      },
      '/studies/{studyId}': {
        get: {
          description:
            "Returns one of the signed-in user's studies: title, description, lifecycle, pin, revisions, starting reference, main and original questions, tags, initial branch, and purgeAt for a trashed study. Archived and trashed studies stay readable by their owner. Another user's, an absent, a malformed id, and a study trashed 30 or more days ago are the same 404.",
          security: sessionCookie,
          parameters: [
            {
              name: 'studyId',
              in: 'path',
              required: true,
              schema: { type: 'string', format: 'uuid' },
            },
          ],
          responses: {
            200: jsonResponse('The study', 'StudyResponse'),
            default: errorResponse,
          },
        },
        patch: {
          description:
            "Edits one of the signed-in user's studies (FR-STUDY-003): title, description (null clears it), main question ({text} creates a new open Question node and makes it main; {nodeId} makes an existing live Question node of the study main), pin, and tags as deltas (tags.add: names, reusing the owner's tag with the same normalized key; tags.remove: ids of the study's tags; an item that is already applied is a no-op, and a tag no study uses any more is deleted). The original question is never rewritten; a study that had none gets the first main question as its original. A new Question node counts toward the 2,000 live-node cap (422 NODE_LIMIT_EXCEEDED), and a study without a branch gets its initial branch, rooted at its first question, on any main question change. expectedRevision is the study's revision and covers every field: missing is 428, stale is 409 with currentRevision. One StudyEvent per real change (study_renamed, study_description_changed, question_created, main_question_changed, study_pinned/study_unpinned, study_tags_changed; ids only) commits with the edit; contentRevision moves only for title, description or main question changes. An edit that changes nothing is 422 STUDY_UNCHANGED; more than 20 tags after applying the change is 422 TAG_LIMIT_EXCEEDED; a nodeId that is not a live question of this study is 422 QUESTION_NOT_FOUND. An archived study is 422 STUDY_ARCHIVED and a trashed one 422 STUDY_TRASHED, with nothing written. Send an Idempotency-Key: a retry with the same key and body replays the original 200. Another user's, an absent, a malformed id, and a study trashed 30 or more days ago are the same 404.",
          security: sessionCookie,
          parameters: [
            idempotencyKeyHeader,
            {
              name: 'studyId',
              in: 'path',
              required: true,
              schema: { type: 'string', format: 'uuid' },
            },
          ],
          requestBody: jsonBody('UpdateStudyRequest'),
          responses: {
            200: jsonResponse('The study as edited', 'UpdateStudyResponse'),
            default: errorResponse,
          },
        },
        delete: lifecycleOperation(
          'Moves an active or archived study to the trash (FR-STUDY-006) with everything in it; nothing is deleted yet. It stays readable and restorable for 30 days (purgeAt), then reads as absent and is permanently deleted. study_trashed.',
        ),
      },
      '/studies/{studyId}/archive': {
        post: lifecycleOperation(
          'Archives an active study (FR-STUDY-005): it leaves the active library, stays readable and listed under state=archived, and every other change is 422 STUDY_ARCHIVED until it is unarchived. study_archived.',
        ),
      },
      '/studies/{studyId}/unarchive': {
        post: lifecycleOperation(
          'Makes an archived study active and editable again. study_unarchived.',
        ),
      },
      '/studies/{studyId}/restore': {
        post: lifecycleOperation(
          'Restores a trashed study inside its recovery window to the state it was trashed from (archived if it was archived, else active), with its nodes, events and branches intact. study_restored.',
        ),
      },
      '/studies/{studyId}/duplicate': {
        post: {
          description: DUPLICATE_STUDY_DESCRIPTION,
          security: sessionCookie,
          parameters: [
            idempotencyKeyHeader,
            {
              name: 'studyId',
              in: 'path',
              required: true,
              schema: { type: 'string', format: 'uuid' },
            },
          ],
          requestBody: jsonBody('DuplicateStudyRequest'),
          responses: {
            201: jsonResponse('The copy', 'DuplicateStudyResponse'),
            default: errorResponse,
          },
        },
      },
      '/studies/{studyId}/notes': {
        post: {
          description: `Creates a note on the study, on one of its live nodes (targetNodeId; anything else is 422 NOTE_TARGET_NOT_FOUND), or on a Scripture range or phrase (targetAnchor, from POST /bible/anchors, re-checked against the corpus: a mismatch is 422 with the ANCHOR_* code; not together with targetNodeId), with version 1 (FR-NOTE-001). Creating a note is a study change: expectedRevision is the study's revision, which the creation bumps (studyRevision in the response); contentRevision moves. note_created. At most ${MAX_NOTES_PER_STUDY.toLocaleString('en-US')} live notes per study (422 NOTE_LIMIT_EXCEEDED); notes in the note trash do not count. The response carries no content. ${NOTE_DOCUMENT_RULES} ${NOTE_MUTATION_RULES}`,
          security: sessionCookie,
          parameters: [idempotencyKeyHeader, studyIdParam],
          requestBody: jsonBody('CreateNoteRequest'),
          responses: {
            201: jsonResponse('The new note, without its content', 'CreateNoteResponse'),
            default: errorResponse,
          },
        },
        get: {
          description: `Lists the study's notes, most recently updated first: state=active (default) the live notes, state=trashed the note trash (its ${MAX_NOTES_PER_STUDY.toLocaleString('en-US')} most recently trashed notes). Each has a plain-text preview and its target node (deleted: true marks a note whose node was deleted, kept for orphaned-note review, FR-NOTE-002). Archived and trashed studies stay readable. ${NOTE_OWNERSHIP}`,
          security: sessionCookie,
          parameters: [
            studyIdParam,
            queryParam('state', false, { type: 'string', enum: [...NOTE_LIST_STATES] }),
          ],
          responses: {
            200: jsonResponse("The study's notes", 'NoteListResponse'),
            default: errorResponse,
          },
        },
      },
      '/studies/{studyId}/notes/{noteId}': {
        get: {
          description: `Returns one note with its content and target, live or in the note trash. ${NOTE_OWNERSHIP}`,
          security: sessionCookie,
          parameters: [studyIdParam, uuidPathParam('noteId')],
          responses: {
            200: jsonResponse('The note', 'NoteResponse'),
            default: errorResponse,
          },
        },
        patch: {
          description: `Saves new content (an autosave) and/or a checkpoint. expectedRevision is the note's. A version is written for checkpoint: true, or when the content changed and the newest version is at least ${NOTE_CHECKPOINT_INTERVAL_SECONDS} seconds old by the database clock, never as a copy of the newest version; only the newest ${MAX_NOTE_VERSIONS} versions are kept. contentRevision moves only when a version is written. note_autosaved {noteId, versionId}. resolution (keep_mine | combined) marks a save that resolves a revision conflict by the user's explicit choice: it needs content, always asks for a version, and is logged as note_conflict_resolved {noteId, versionId, resolution} instead. Nothing to change is 422 NOTE_UNCHANGED; a note in the trash is 422 NOTE_TRASHED. The response carries no content. ${NOTE_DOCUMENT_RULES} ${NOTE_MUTATION_RULES}`,
          security: sessionCookie,
          parameters: [idempotencyKeyHeader, studyIdParam, uuidPathParam('noteId')],
          requestBody: jsonBody('UpdateNoteRequest'),
          responses: {
            200: jsonResponse('The note as saved, without its content', 'NoteMutationResponse'),
            default: errorResponse,
          },
        },
        delete: {
          description: `Moves the note to the note trash (reversible with restore); it stays readable. A note already in the trash is 422 NOTE_TRASHED. note_trashed. ${NOTE_MUTATION_RULES}`,
          security: sessionCookie,
          parameters: [idempotencyKeyHeader, studyIdParam, uuidPathParam('noteId')],
          requestBody: jsonBody('NoteStateRequest'),
          responses: {
            200: jsonResponse('The note in the trash', 'NoteMutationResponse'),
            default: errorResponse,
          },
        },
      },
      '/studies/{studyId}/notes/{noteId}/restore': {
        post: {
          description: `Restores a note from the note trash with its content and versions. A live note is 422 NOTE_NOT_TRASHED; when the study already has ${MAX_NOTES_PER_STUDY.toLocaleString('en-US')} live notes, 422 NOTE_LIMIT_EXCEEDED. note_restored. ${NOTE_MUTATION_RULES}`,
          security: sessionCookie,
          parameters: [idempotencyKeyHeader, studyIdParam, uuidPathParam('noteId')],
          requestBody: jsonBody('NoteStateRequest'),
          responses: {
            200: jsonResponse('The restored note', 'NoteMutationResponse'),
            default: errorResponse,
          },
        },
      },
      '/studies/{studyId}/notes/{noteId}/versions': {
        get: {
          description: `Lists the note's kept versions, newest first, with previews. ${NOTE_OWNERSHIP}`,
          security: sessionCookie,
          parameters: [studyIdParam, uuidPathParam('noteId')],
          responses: {
            200: jsonResponse('The versions', 'NoteVersionListResponse'),
            default: errorResponse,
          },
        },
      },
      '/studies/{studyId}/notes/{noteId}/versions/{versionId}': {
        get: {
          description: `Returns one version of the note with its content. Restoring it is a PATCH of that content with checkpoint: true. ${NOTE_OWNERSHIP}`,
          security: sessionCookie,
          parameters: [studyIdParam, uuidPathParam('noteId'), uuidPathParam('versionId')],
          responses: {
            200: jsonResponse('The version', 'NoteVersionResponse'),
            default: errorResponse,
          },
        },
      },
      '/studies/{studyId}/annotations': {
        post: {
          description: `Saves a highlight (FR-BIBLE-006): an anchor from POST /bible/anchors, re-checked against the stored corpus text (checksums, offsets and quote; a mismatch is 422 with the ANCHOR_* code, never adjusted) and stored unchanged, bound to its edition. colorToken is one of ${HIGHLIGHT_COLORS.join(', ')}; label is optional (at most ${MAX_HIGHLIGHT_LABEL_LENGTH} characters, trimmed; empty means none). Creating a highlight is a study change: expectedRevision is the study's revision (studyRevision in the response); contentRevision moves. highlight_created {annotationId, referenceId, colorToken}. At most ${MAX_ANNOTATIONS_PER_STUDY.toLocaleString('en-US')} live highlights per study (422 ANNOTATION_LIMIT_EXCEEDED). The response carries no anchor or label. ${NOTE_MUTATION_RULES}`,
          security: sessionCookie,
          parameters: [idempotencyKeyHeader, studyIdParam],
          requestBody: jsonBody('CreateAnnotationRequest'),
          responses: {
            201: jsonResponse(
              'The new highlight, without its anchor or label',
              'CreateAnnotationResponse',
            ),
            default: errorResponse,
          },
        },
        get: {
          description: `Lists the study's highlights on the chapter the reader shows for referenceId (its first chapter), in that reference's edition and book, oldest first. Each anchor is re-checked against the corpus on this read: resolved, or unresolved with the reason and the anchor exactly as stored (never moved). An unknown reference is 404. Archived and trashed studies stay readable. ${NOTE_OWNERSHIP}`,
          security: sessionCookie,
          parameters: [
            studyIdParam,
            queryParam('referenceId', true, { type: 'string', format: 'uuid' }),
          ],
          responses: {
            200: jsonResponse('The highlights', 'AnnotationListResponse'),
            default: errorResponse,
          },
        },
      },
      '/studies/{studyId}/annotations/{annotationId}': {
        patch: {
          description: `Changes a highlight's color and/or label. expectedRevision is the highlight's. contentRevision does not move (PRD section 17). highlight_updated {annotationId, colorToken}. Nothing to change is 422 ANNOTATION_UNCHANGED. ${NOTE_MUTATION_RULES}`,
          security: sessionCookie,
          parameters: [idempotencyKeyHeader, studyIdParam, uuidPathParam('annotationId')],
          requestBody: jsonBody('UpdateAnnotationRequest'),
          responses: {
            200: jsonResponse('The highlight as saved', 'AnnotationMutationResponse'),
            default: errorResponse,
          },
        },
        delete: {
          description: `Deletes a highlight; it is then absent (404). expectedRevision is the highlight's. contentRevision moves. highlight_deleted {annotationId}. ${NOTE_MUTATION_RULES}`,
          security: sessionCookie,
          parameters: [idempotencyKeyHeader, studyIdParam, uuidPathParam('annotationId')],
          requestBody: jsonBody('AnnotationStateRequest'),
          responses: {
            200: jsonResponse('The deleted highlight', 'AnnotationMutationResponse'),
            default: errorResponse,
          },
        },
      },
      '/studies/{studyId}/nodes': {
        post: {
          description: `Creates a typed graph node (FR-GRAPH-001): scripture {referenceId, duplicatePolicy?} (from POST /bible/resolve; unknown or in an inactive edition is 422 REFERENCE_NOT_FOUND, never another passage; FR-GRAPH-002/003: a study keeps one live canonical node per exact reference, so when one exists the default duplicatePolicy focus_existing answers 200 with outcome focused_existing and that node, creates nothing, leaves contentRevision unchanged and records one scripture_revisited event, while explicit_duplicate creates a labeled copy, 201 outcome explicit_duplicate with canonicalNodeId naming the canonical node; with none, either policy creates it, 201 outcome created), question {text} (status open; a study without a branch, a blank one, gets its initial branch rooted at its first question, reported as question_created's branchId), observation {text, observationKind, derivedFromNoteId?}, thought {text, derivedFromNoteId?} (BIB-57: derivedFromNoteId names a note of this study the text was taken from, stored as provenance and in the created event; the note is not changed; another study's, another owner's or an absent note is 404, a note in the note trash 422 NOTE_TRASHED), conclusion {text} (status tentative) or source {source} (a manual citation: title, kind, optional author, workTitle, publicationDetails, an http/https url that is stored and never fetched, locator, excerpt with excerptKind; a url or a locator is required). Statements are at most 4,000 characters, observation and thought text ${MAX_NODE_TEXT_LENGTH.toLocaleString('en-US')}. The server sets origin (scripture, external for a source, else user); a client cannot send origin, status or any other field (400). Creating a node is a study change: expectedRevision is the study's revision (studyRevision in the response); contentRevision moves when a node is created. One event: scripture_added_to_graph (with duplicateOfNodeId), scripture_revisited, question_created, observation_created, thought_created, conclusion_created or source_created (ids and enums only). At most ${MAX_NODES_PER_STUDY.toLocaleString('en-US')} live nodes per study (422 NODE_LIMIT_EXCEEDED). The response carries no text. ${NODE_MUTATION_RULES}`,
          security: sessionCookie,
          parameters: [idempotencyKeyHeader, studyIdParam],
          requestBody: jsonBody('CreateNodeRequest'),
          responses: {
            200: jsonResponse(
              'focused_existing: the existing canonical Scripture node, without its text',
              'CreateNodeResponse',
            ),
            201: jsonResponse('The new node, without its text', 'CreateNodeResponse'),
            default: errorResponse,
          },
        },
        get: {
          description: `Lists every live node of the study (state=live, the default), oldest first, unpaginated and never truncated, each with its type, origin, status or observation kind and a label (at most 160 characters of its statement, text or source title; a Scripture node's reference label). state=deleted (BIB-31) lists the deleted nodes instead, newest deletion first, each with deletedAt (DeletedNodeListResponse). Archived and trashed studies stay readable. ${NODE_OWNERSHIP}`,
          security: sessionCookie,
          parameters: [
            studyIdParam,
            queryParam('state', false, { type: 'string', enum: [...NODE_LIST_STATES] }),
          ],
          responses: {
            200: jsonResponse(
              "The study's nodes (DeletedNodeListResponse for state=deleted)",
              'NodeListResponse',
            ),
            default: errorResponse,
          },
        },
      },
      '/studies/{studyId}/nodes/{nodeId}/duplicate': {
        post: {
          description: `Duplicates an Observation, Thought, Question, Conclusion or Source (BIB-61; PRD section 12) into a new node of the same type with the source's current content and origin, and nothing else: no relationships, notes, position, branch membership or "Established by me". A Question copy starts open; a Conclusion copy starts tentative with its own version 1. A Scripture node is 422 NODE_NOT_DUPLICABLE (use POST /nodes with duplicatePolicy explicit_duplicate). A duplicate is a study change: expectedRevision is the study's revision (studyRevision in the response); contentRevision moves; the node cap applies (422 NODE_LIMIT_EXCEEDED). One created event (observation_created, thought_created, question_created, conclusion_created or source_created) with duplicateOfNodeId. The response carries no text. ${NODE_MUTATION_RULES}`,
          security: sessionCookie,
          parameters: [idempotencyKeyHeader, studyIdParam, uuidPathParam('nodeId')],
          requestBody: jsonBody('DuplicateNodeRequest'),
          responses: {
            201: jsonResponse('The new node, without its text', 'DuplicateNodeResponse'),
            default: errorResponse,
          },
        },
      },
      '/studies/{studyId}/nodes/{nodeId}/convert': {
        post: {
          description: `Changes a node into another type (PRD section 12: a type never changes in place; "conversion creates a new node with a derived-from link"). to is the new type with its content, as for a create: scripture {referenceId}, question {text}, observation {text, observationKind}, thought {text}, conclusion {text} or source {source}. keepOriginal false: the original is deleted as DELETE does (original.deleted true, removedEdges, mainQuestionCleared) and the new node takes its place with its relationships (type, direction, note and AI provenance kept; movedEdgeCount), notes (movedNoteCount), canvas position and branches; an answers or raises_question relationship pointing at it is dropped when the new node is not a question (droppedEdges); a removed derived_from link comes back if the original is restored. keepOriginal true: the original keeps everything and the new node is connected to it as derived_from. The new node starts with its type's first status (open, tentative) and no "Established by me", keeps an ai origin, and is a separate copy when the study already holds the passage (canonicalNodeId). Undo with POST /nodes/{nodeId}/restore on the original, inPlaceOf the new node. expectedRevision is the original's; the study's revision moves (studyRevision). The same type is 422 NODE_TYPE_UNCHANGED, an unknown passage 422 REFERENCE_NOT_FOUND, a study at the node cap (keepOriginal true) 422 NODE_LIMIT_EXCEEDED. contentRevision moves. One created event of the new type, with convertedFromNodeId, convertedFromType, originalKept and counts. The response carries no text. ${NODE_MUTATION_RULES}`,
          security: sessionCookie,
          parameters: [idempotencyKeyHeader, studyIdParam, uuidPathParam('nodeId')],
          requestBody: jsonBody('ConvertNodeRequest'),
          responses: {
            201: jsonResponse('The new node, without its text', 'ConvertNodeResponse'),
            default: errorResponse,
          },
        },
      },
      '/studies/{studyId}/nodes/{nodeId}/restore': {
        post: {
          description: `Restores a deleted node (BIB-31) with the relationships its deletion removed, under their original ids, when the other end is live, no identical live relationship exists and the study is under the relationship cap; each one not restored is reported in skippedEdges with its reason and revision, and restoredEdges gives each restored one's new revision. A relationship skipped as duplicate or limit stays deleted but recoverable: POST /edges/{edgeId}/restore brings it back once the identical live relationship is gone or there is room, and the node's next delete and restore retries it; endpoint_deleted hands it to the other end, whose restore brings it back. A Scripture node whose passage already has a live canonical node comes back as its duplicate (canonicalNodeId). An established conclusion left without live support loses "Established by me" (establishmentClearedNodeIds); restore never sets a marker, a status or the main question. With inPlaceOf {nodeId, expectedRevision} (how a type change is undone and redone) that live node is deleted in the same transaction and its notes move to the restored one (replaced gives its new revision and removedEdges; absent or deleted 404, stale 409; node_deleted comes before node_restored). expectedRevision is the deleted node's. A live node is 422 NODE_NOT_DELETED; a study at the node cap 422 NODE_LIMIT_EXCEEDED. contentRevision moves. node_restored. ${NODE_MUTATION_RULES}`,
          security: sessionCookie,
          parameters: [idempotencyKeyHeader, studyIdParam, uuidPathParam('nodeId')],
          requestBody: jsonBody('RestoreNodeRequest'),
          responses: {
            200: jsonResponse('The restored node, without its text', 'NodeRestoreResponse'),
            default: errorResponse,
          },
        },
      },
      '/studies/{studyId}/nodes/{nodeId}': {
        get: {
          description: `Returns one live node with its full typed content: a Scripture node's reference (never verse text), a statement or text with its status or kind (an Observation or Thought also carries derivedFromNote {id, trashed} or null, BIB-57: never the note's text), or a source citation. ${NODE_OWNERSHIP}`,
          security: sessionCookie,
          parameters: [studyIdParam, uuidPathParam('nodeId')],
          responses: {
            200: jsonResponse('The node', 'NodeResponse'),
            default: errorResponse,
          },
        },
        patch: {
          description: `Edits or acts on a node. Observation: text and/or observationKind, or (BIB-62) establishment set or clear sent alone (no evidence needed; with an edit it is 400; set on an established one or clear on one that is not is 422 NODE_UNCHANGED; observation_established on set). Editing an established observation clears its marker in the same write (warnings: establishment_cleared); thought: text; source: source (replaced whole); one observation_updated, thought_updated or source_updated event. Question (BIB-30): status (open, partially_answered, answered, deferred) is the only change, and only this explicit request ever changes it (an answers relationship never does); one question_status_changed event. Conclusion: text revises the statement (status becomes revised, marker cleared, changeReason required); status (tentative, supported, challenged, abandoned; abandoned needs changeReason); establishment set or clear marks it "Established by me" (needs live supporting evidence: an incoming supports or an outgoing inference_from relationship, else 422 CONCLUSION_EVIDENCE_REQUIRED; not supported 422 CONCLUSION_NOT_SUPPORTED). Challenging, revising, abandoning or setting tentative clears the marker (warnings: establishment_cleared). Every conclusion change writes one immutable version (statement, status, marker, reason, and a server-computed snapshot of the live evidence relationships; the client never sends evidence ids) and one event: conclusion_updated, conclusion_challenged, conclusion_abandoned or conclusion_established (ids and enums only), with versionId and previousVersionId in the response. expectedRevision is the node's. A node's type never changes (type is not accepted, 400). Checked in order: an archived or trashed study is 422 STUDY_ARCHIVED or STUDY_TRASHED (before the node is looked up), then an absent node is 404, a stale revision 409, a Scripture node or a field of another type 422 NODE_NOT_EDITABLE (a status of the wrong kind or a conclusion statement over 4,000 characters is 400), nothing to change 422 NODE_UNCHANGED, then the evidence rules. contentRevision moves. The response carries no text or reason. ${NODE_MUTATION_RULES}`,
          security: sessionCookie,
          parameters: [idempotencyKeyHeader, studyIdParam, uuidPathParam('nodeId')],
          requestBody: jsonBody('UpdateNodeRequest'),
          responses: {
            200: jsonResponse('The node as saved, without its text', 'NodeMutationResponse'),
            default: errorResponse,
          },
        },
        delete: {
          description: `Deletes a node of any type (BIB-31; soft delete) with every live relationship touching it, in one transaction (removedEdges gives each one's new revision). A canonical Scripture node's oldest live duplicate becomes canonical (promotedCanonicalNodeId); the main question pointer is cleared (mainQuestionCleared); an established conclusion left without live supporting evidence loses "Established by me" (its status is kept; establishmentClearedNodeIds). Notes, positions, branches, versions and events stay. expectedRevision is the node's. contentRevision moves. node_deleted. ${NODE_MUTATION_RULES}`,
          security: sessionCookie,
          parameters: [idempotencyKeyHeader, studyIdParam, uuidPathParam('nodeId')],
          requestBody: jsonBody('NodeStateRequest'),
          responses: {
            200: jsonResponse('What the deletion did', 'NodeDeleteResponse'),
            default: errorResponse,
          },
        },
      },
      '/studies/{studyId}/nodes/{nodeId}/versions': {
        get: {
          description: `Returns a conclusion's immutable versions, newest first, unpaginated (BIB-30; FR-CONCLUSION-001/005): each with its statement, status, "Established by me" flag, reason and the evidence relationships live when it was written (edge type, role, the other node's current label, its revision then, and whether the relationship and node are still live or the node has changed since). A node that is not a conclusion has none ({ items: [] }). Archived and trashed studies stay readable. ${NODE_OWNERSHIP}`,
          security: sessionCookie,
          parameters: [studyIdParam, uuidPathParam('nodeId')],
          responses: {
            200: jsonResponse("The conclusion's versions", 'NodeVersionListResponse'),
            default: errorResponse,
          },
        },
      },
      '/studies/{studyId}/edges': {
        post: {
          description: `Connects two live nodes of the study with a typed relationship (FR-GRAPH-004/005/006): sourceNodeId, targetNodeId, type (one of 15; parallels and related_to are two-way and stored with the lower node id as source) and an optional plain-text note (at most ${MAX_EDGE_NOTE_LENGTH.toLocaleString('en-US')} characters; blank is none). A self-edge is 400; an endpoint that is not a live node of this study is 404; answers and raises_question need a Question target (422 EDGE_TARGET_NOT_QUESTION); at most ${MAX_EDGES_PER_STUDY.toLocaleString('en-US')} live edges per study (422 EDGE_LIMIT_EXCEEDED). expectedRevision is the study's. When a live edge already joins the nodes with this type (in either order for a two-way type), the answer is 200 outcome existing with that edge: nothing is written (no event, no revision change, the note is not applied), and it is found before the revision check, so it never conflicts. Otherwise 201 outcome created, studyRevision moved, contentRevision moves, one node_connected event. For inference_from, the source is a conclusion inferred from the target. The client never sends origin (always user). ${EDGE_MUTATION_RULES}`,
          security: sessionCookie,
          parameters: [idempotencyKeyHeader, studyIdParam],
          requestBody: jsonBody('CreateEdgeRequest'),
          responses: {
            200: jsonResponse(
              'existing: the live edge already there, without its note',
              'CreateEdgeResponse',
            ),
            201: jsonResponse('The new edge, without its note', 'CreateEdgeResponse'),
            default: errorResponse,
          },
        },
        get: {
          description: `Lists the live edges where the live node nodeId is the source or the target, oldest first, unpaginated (bounded by the edge cap), with their notes. nodeId is required (400 when missing). Archived and trashed studies stay readable. ${EDGE_OWNERSHIP}`,
          security: sessionCookie,
          parameters: [
            studyIdParam,
            queryParam('nodeId', true, { type: 'string', format: 'uuid' }),
          ],
          responses: {
            200: jsonResponse("The node's relationships", 'EdgeListResponse'),
            default: errorResponse,
          },
        },
      },
      '/studies/{studyId}/edges/{edgeId}': {
        patch: {
          description: `Changes an edge's type and/or note (null clears it). Endpoints and direction never change. expectedRevision is the edge's. Checked in order: 422 lifecycle, 404, 409, then 422 EDGE_TYPE_CHANGE_NOT_ALLOWED (directed and two-way types do not mix), EDGE_TARGET_NOT_QUESTION, EDGE_EXISTS (another live edge between the same nodes has that type) and EDGE_UNCHANGED. contentRevision moves. edge_updated with the previous type. When the new type means a conclusion this edge supported (an incoming supports, or an outgoing inference_from) no longer has any live supporting evidence and it was marked "Established by me", the marker is cleared in the same transaction (its status is kept; a version and a conclusion_establishment_cleared event are written) and its id is listed in establishmentClearedNodeIds. ${EDGE_MUTATION_RULES}`,
          security: sessionCookie,
          parameters: [idempotencyKeyHeader, studyIdParam, uuidPathParam('edgeId')],
          requestBody: jsonBody('UpdateEdgeRequest'),
          responses: {
            200: jsonResponse('The edge as saved, without its note', 'EdgeMutationResponse'),
            default: errorResponse,
          },
        },
        delete: {
          description: `Removes an edge (soft delete); both nodes and every other edge stay. expectedRevision is the edge's. contentRevision moves. edge_removed. Removing the last live supporting evidence of a conclusion marked "Established by me" clears the marker in the same transaction, as a retype does (establishmentClearedNodeIds). ${EDGE_MUTATION_RULES}`,
          security: sessionCookie,
          parameters: [idempotencyKeyHeader, studyIdParam, uuidPathParam('edgeId')],
          requestBody: jsonBody('EdgeStateRequest'),
          responses: {
            200: jsonResponse('The removed edge', 'EdgeMutationResponse'),
            default: errorResponse,
          },
        },
      },
      '/studies/{studyId}/edges/{edgeId}/restore': {
        post: {
          description: `Restores a removed edge under its own id (BIB-63: undo of a removal), with its type and note. expectedRevision is the removed edge's. Checked in order: 422 lifecycle, 404, 409, then 422 EDGE_NOT_REMOVED (the edge is live), EDGE_ENDPOINT_DELETED (restore the deleted node instead), EDGE_EXISTS (an identical live edge exists) and EDGE_LIMIT_EXCEEDED. contentRevision moves. edge_restored. Restoring evidence never sets "Established by me" again (establishmentClearedNodeIds is always empty). ${EDGE_MUTATION_RULES}`,
          security: sessionCookie,
          parameters: [idempotencyKeyHeader, studyIdParam, uuidPathParam('edgeId')],
          requestBody: jsonBody('EdgeStateRequest'),
          responses: {
            200: jsonResponse('The restored edge', 'EdgeMutationResponse'),
            default: errorResponse,
          },
        },
      },
      '/studies/{studyId}/branches': {
        post: {
          description: `Starts a branch (PRD section 8: a navigation grouping rooted in a question or passage) at rootNodeId, a live Question or Scripture node of the study: any other type is 422 BRANCH_ROOT_TYPE_NOT_ALLOWED, and a node that already roots a branch (the study's initial branch included) is 422 BRANCH_EXISTS. The branch starts with no members at revision 1 and has no label: it is named by its root. Starting a branch is a study change: expectedRevision is the study's revision (studyRevision in the response). One thread-visible branch_created event. ${BRANCH_MUTATION_RULES}`,
          security: sessionCookie,
          parameters: [idempotencyKeyHeader, studyIdParam],
          requestBody: jsonBody('CreateBranchRequest'),
          responses: {
            201: jsonResponse('The new branch', 'CreateBranchResponse'),
            default: errorResponse,
          },
        },
      },
      '/studies/{studyId}/branches/{branchId}/members': {
        patch: {
          description: `Adds and/or removes member nodes of a branch: add and remove each hold at most ${MAX_BRANCH_MEMBER_CHANGES} live nodes of the study, no node twice in a list and none in both, at least one id overall (400). A node can belong to many branches; membership never adds, removes or implies a relationship. Adding the root or a member, and removing a non-member or the root, change nothing; when nothing changes at all the answer is 422 BRANCH_UNCHANGED with nothing written. expectedRevision is the branch's revision: the study revision never moves, so a membership change never conflicts with a node or relationship edit. Answers the branch with its full live member list. One internal branch_members_changed event listing the net change. ${BRANCH_MUTATION_RULES}`,
          security: sessionCookie,
          parameters: [idempotencyKeyHeader, studyIdParam, uuidPathParam('branchId')],
          requestBody: jsonBody('UpdateBranchMembersRequest'),
          responses: {
            200: jsonResponse('The branch as changed', 'BranchMutationResponse'),
            default: errorResponse,
          },
        },
      },
      '/studies/{studyId}/graph': {
        get: {
          description: `Returns one consistent snapshot of the study's graph, read in one transaction: every live node (exactly the GET /nodes items), every live edge between live nodes without its note, the study's branches (id, root, revision and live member node ids, oldest membership first), the stored positions and chosen pictures of live nodes, contentRevision and viewRevision (the layout's revision, 1 before the first position save). Library-independent metadata only. Archived and trashed studies stay readable. ${NODE_OWNERSHIP}`,
          security: sessionCookie,
          parameters: [studyIdParam],
          responses: {
            200: jsonResponse("The study's graph", 'GraphResponse'),
            default: errorResponse,
          },
        },
      },
      '/studies/{studyId}/limits': {
        get: {
          description: `Returns the study's usage against the safety caps (NFR-SCALE-002): live nodes (cap ${MAX_NODES_PER_STUDY.toLocaleString('en-US')}), live edges (cap ${MAX_EDGES_PER_STUDY.toLocaleString('en-US')}), events (cap ${MAX_EVENTS_PER_STUDY.toLocaleString('en-US')}), and the account's derived storage in bytes, excluding the Bible text and studies in the trash (cap ${MAX_ACCOUNT_STORAGE_BYTES / 1024 / 1024} MB, measured at most a minute ago). Each has state warning from ${LIMIT_WARNING_RATIO * 100}% and reached at the cap. At the event cap a change to the study is 422 STUDY_EVENT_LIMIT_REACHED, and at the storage cap any addition is 422 STORAGE_LIMIT_REACHED; reading, exporting, archiving, trashing and removing nodes, relationships, notes and highlights stay available. Counts only. Archived and trashed studies stay readable. ${NODE_OWNERSHIP}`,
          security: sessionCookie,
          parameters: [studyIdParam],
          responses: {
            200: jsonResponse('Usage against the safety caps', 'StudyLimitsResponse'),
            default: errorResponse,
          },
        },
      },
      '/studies/{studyId}/positions': {
        patch: {
          description: `Saves the canvas positions of 1-${MAX_POSITIONS_PER_REQUEST} live nodes of the study, each node once, coordinates finite and within ±1,000,000. expectedRevision is the view revision from GET /graph or the last save (missing 428, stale 409 with currentRevision): positions are presentation, so the study revision and contentRevision never move and a content edit never conflicts with a layout save. Only the sent nodes change. A node that is not a live node of this study is 404 with nothing written. One internal node_position_saved event (ids and counts only). An archived study is 422 STUDY_ARCHIVED and a trashed one 422 STUDY_TRASHED. Send an Idempotency-Key: a retry with the same key and body replays the original response. ${NODE_OWNERSHIP}`,
          security: sessionCookie,
          parameters: [idempotencyKeyHeader, studyIdParam],
          requestBody: jsonBody('SavePositionsRequest'),
          responses: {
            200: jsonResponse('The new view revision', 'SavePositionsResponse'),
            default: errorResponse,
          },
        },
      },
      '/studies/{studyId}/nodes/{nodeId}/picture': {
        put: {
          description: `Sets the picture on a live Scripture node's block in the study scene, or removes it with null (the default picture shows again). Presentation, like a position: expectedRevision is the view revision (missing 428, stale 409 with currentRevision), and the study revision and contentRevision never move. A node that is not a live Scripture node of this study is 404 with nothing written. One internal node_picture_saved event. An archived study is 422 STUDY_ARCHIVED and a trashed one 422 STUDY_TRASHED. Send an Idempotency-Key: a retry with the same key and body replays the original response. ${NODE_OWNERSHIP}`,
          security: sessionCookie,
          parameters: [idempotencyKeyHeader, studyIdParam, uuidPathParam('nodeId')],
          requestBody: jsonBody('SaveNodePictureRequest'),
          responses: {
            200: jsonResponse(
              'The stored picture and the new view revision',
              'SaveNodePictureResponse',
            ),
            default: errorResponse,
          },
        },
      },
      '/bible/translations': {
        get: {
          description:
            "Lists the active Bible editions with their attribution and books (canon order, chapter counts), for the reader's translation and book/chapter selectors.",
          security: sessionCookie,
          responses: {
            200: jsonResponse('Active editions', 'BibleTranslationsResponse'),
            default: errorResponse,
          },
        },
      },
      '/bible/passages': {
        get: {
          description:
            "Returns one chapter of an active edition, the reading context: every verse exactly as stored (a verse the edition gives no text for has empty text), the publisher's superscriptions separately, the edition attribution, and the neighboring chapters across books, each with its whole-chapter referenceId. The chapter is the one holding the reference's start, and the reference fixes the edition (reach a chapter or verse with POST /bible/resolve or POST /bible/references first), so only opaque IDs travel in the URL. editionId is optional; an unknown reference, or an editionId that is not the reference's edition, is 404.",
          security: sessionCookie,
          parameters: [
            queryParam('referenceId', true, { type: 'string', format: 'uuid' }),
            queryParam('editionId', false, { type: 'string', format: 'uuid' }),
          ],
          responses: {
            200: jsonResponse('One chapter', 'BiblePassageResponse'),
            default: errorResponse,
          },
        },
      },
      ...accountPaths(),
      ...exportPaths(),
      ...publicationPaths(),
    },
    components: {
      securitySchemes: {
        sessionCookie: { type: 'apiKey', in: 'cookie', name: 'ba_session' },
      },
      schemas: {
        HealthResponse: toSchema(healthResponseSchema),
        LivenessResponse: toSchema(livenessResponseSchema),
        ErrorEnvelope: toSchema(errorEnvelopeSchema),
        PasswordSignUpRequest: toSchema(passwordSignUpRequestSchema),
        PasswordSignInRequest: toSchema(passwordSignInRequestSchema),
        PasswordResetRequest: toSchema(passwordResetRequestSchema),
        OtpStartRequest: toSchema(otpStartRequestSchema),
        OtpStartResponse: toSchema(otpStartResponseSchema),
        MeResponse: toSchema(meResponseSchema),
        AccountSecurityResponse: toSchema(accountSecurityResponseSchema),
        ChangePasswordRequest: toSchema(changePasswordRequestSchema),
        StartEmailChangeRequest: toSchema(startEmailChangeRequestSchema),
        ChangeEmailRequest: toSchema(changeEmailRequestSchema),
        ConfirmEmailRequest: toSchema(confirmEmailRequestSchema),
        StartTwoStepRequest: toSchema(startTwoStepRequestSchema),
        StartTwoStepResponse: toSchema(startTwoStepResponseSchema),
        EnableTwoStepRequest: toSchema(enableTwoStepRequestSchema),
        TwoStepProofRequest: toSchema(twoStepProofRequestSchema),
        RecoveryCodesResponse: toSchema(recoveryCodesResponseSchema),
        AboutResponse: toSchema(aboutResponseSchema),
        SignInOptionsResponse: toSchema(signInOptionsResponseSchema),
        ConnectGoogleRequest: toSchema(connectGoogleRequestSchema),
        StartGoogleResponse: toSchema(startGoogleResponseSchema),
        DisconnectGoogleRequest: toSchema(disconnectGoogleRequestSchema),
        PreferencesResponse: toSchema(preferencesResponseSchema),
        ClaudeConnection: toSchema(claudeConnectionSchema),
        ConnectClaudeResponse: toSchema(connectClaudeResponseSchema),
        UpdatePreferencesRequest: toSchema(updatePreferencesRequestSchema),
        ResolveReferenceRequest: toSchema(resolveReferenceRequestSchema),
        ResolveReferenceResponse: toSchema(resolveReferenceResponseSchema),
        SearchBibleResponse: toSchema(searchBibleResponseSchema),
        BibleTranslationsResponse: toSchema(bibleTranslationsResponseSchema),
        BiblePassageResponse: toSchema(biblePassageResponseSchema),
        BibleReferenceRequest: toSchema(bibleReferenceRequestSchema),
        BibleReferenceResponse: toSchema(bibleReferenceResponseSchema),
        AnchorSelection: toSchema(anchorSelectionSchema),
        CaptureAnchorResponse: toSchema(captureAnchorResponseSchema),
        ResolveAnchorRequest: toSchema(resolveAnchorRequestSchema),
        ResolveAnchorResponse: toSchema(resolveAnchorResponseSchema),
        CreateStudyRequest: toSchema(createStudyRequestSchema),
        CreateStudyResponse: toSchema(createStudyResponseSchema),
        StudyResponse: toSchema(studyResponseSchema),
        StudyListResponse: toSchema(studyListResponseSchema),
        UpdateStudyRequest: toInputSchema(updateStudyRequestSchema),
        UpdateStudyResponse: toSchema(updateStudyResponseSchema),
        StudyLifecycleRequest: toSchema(studyLifecycleRequestSchema),
        DuplicateStudyRequest: toSchema(duplicateStudyRequestSchema),
        DuplicateStudyResponse: toSchema(duplicateStudyResponseSchema),
        CreateNoteRequest: toSchema(createNoteRequestSchema),
        CreateNoteResponse: toSchema(createNoteResponseSchema),
        UpdateNoteRequest: toSchema(updateNoteRequestSchema),
        NoteStateRequest: toSchema(noteStateRequestSchema),
        NoteMutationResponse: toSchema(noteMutationResponseSchema),
        NoteResponse: toSchema(noteResponseSchema),
        NoteListResponse: toSchema(noteListResponseSchema),
        NoteVersionListResponse: toSchema(noteVersionListResponseSchema),
        NoteVersionResponse: toSchema(noteVersionResponseSchema),
        CreateAnnotationRequest: toInputSchema(createAnnotationRequestSchema),
        CreateAnnotationResponse: toSchema(createAnnotationResponseSchema),
        UpdateAnnotationRequest: toInputSchema(updateAnnotationRequestSchema),
        AnnotationStateRequest: toSchema(annotationStateRequestSchema),
        AnnotationMutationResponse: toSchema(annotationMutationResponseSchema),
        AnnotationListResponse: toSchema(annotationListResponseSchema),
        CreateNodeRequest: toInputSchema(createNodeRequestSchema),
        CreateNodeResponse: toSchema(createNodeResponseSchema),
        UpdateNodeRequest: toInputSchema(updateNodeRequestSchema),
        NodeMutationResponse: toSchema(nodeMutationResponseSchema),
        NodeListResponse: toSchema(nodeListResponseSchema),
        NodeResponse: toSchema(nodeResponseSchema),
        NodeVersionListResponse: toSchema(nodeVersionListResponseSchema),
        DuplicateNodeRequest: toSchema(duplicateNodeRequestSchema),
        DuplicateNodeResponse: toSchema(duplicateNodeResponseSchema),
        ConvertNodeRequest: toInputSchema(convertNodeRequestSchema),
        ConvertNodeResponse: toSchema(convertNodeResponseSchema),
        NodeStateRequest: toSchema(nodeStateRequestSchema),
        RestoreNodeRequest: toSchema(restoreNodeRequestSchema),
        NodeDeleteResponse: toSchema(nodeDeleteResponseSchema),
        NodeRestoreResponse: toSchema(nodeRestoreResponseSchema),
        DeletedNodeListResponse: toSchema(deletedNodeListResponseSchema),
        CreateEdgeRequest: toInputSchema(createEdgeRequestSchema),
        CreateEdgeResponse: toSchema(createEdgeResponseSchema),
        UpdateEdgeRequest: toInputSchema(updateEdgeRequestSchema),
        EdgeStateRequest: toInputSchema(edgeStateRequestSchema),
        EdgeMutationResponse: toSchema(edgeMutationResponseSchema),
        EdgeListResponse: toSchema(edgeListResponseSchema),
        CreateBranchRequest: toInputSchema(createBranchRequestSchema),
        CreateBranchResponse: toSchema(createBranchResponseSchema),
        UpdateBranchMembersRequest: toInputSchema(updateBranchMembersRequestSchema),
        BranchMutationResponse: toSchema(branchMutationResponseSchema),
        GraphResponse: toSchema(graphResponseSchema),
        SavePositionsRequest: toInputSchema(savePositionsRequestSchema),
        SavePositionsResponse: toSchema(savePositionsResponseSchema),
        SaveNodePictureRequest: toInputSchema(saveNodePictureRequestSchema),
        SaveNodePictureResponse: toSchema(saveNodePictureResponseSchema),
        StudyLimitsResponse: toSchema(studyLimitsResponseSchema),
        CreateExportRequest: toSchema(createExportRequestSchema),
        ExportResponse: toSchema(exportResponseSchema),
        PublicationResponse: toSchema(publicationResponseSchema),
        SavePublicationRequest: toInputSchema(savePublicationRequestSchema),
        PublishStudyRequest: toInputSchema(publishStudyRequestSchema),
        UnpublishStudyRequest: toInputSchema(unpublishStudyRequestSchema),
        PublicationMutationResponse: toSchema(publicationMutationResponseSchema),
        PublicationPreview: toSchema(publicationPreviewSchema),
        PublishedStudy: toSchema(publishedStudySchema),
        DeleteAccountRequest: toInputSchema(deleteAccountRequestSchema),
        DeleteAccountResponse: toSchema(deleteAccountResponseSchema),
        // Filled while the entries above were converted.
        ...hoisted,
      },
    },
  };
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

let cached: OpenApiDocument | undefined;

/**
 * OpenAPI generation for /v1, built directly from the shared Zod schemas. Kept out of the main
 * barrel (`@bible-artisan/contracts`) so apps/web never bundles it; only apps/api imports this
 * subpath (`@bible-artisan/contracts/openapi`). The schemas are static, so the document is built
 * once on first use and the same deep-frozen object is returned afterwards.
 */
export function buildOpenApiDocument(): OpenApiDocument {
  cached ??= deepFreeze(buildDocument());
  return cached;
}
