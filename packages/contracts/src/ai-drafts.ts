import { z } from 'zod';
import { EDGE_TYPES } from './edge';
import { eventSequenceSchema } from './mutation';

/**
 * Drafts from a chat with Claude (ADR 0003). The user talks a passage through in Claude, which
 * records the points as drafts of this study over MCP: passages, questions, thoughts and the links
 * between them. A draft is a suggestion outside the study (AGENTS.md rule 7): it is drawn dashed
 * beside the study's own nodes until the user adds or dismisses it. Conclusions are never drafted.
 */

/** What Claude may draft as a node. A conclusion is the user's alone. */
export const DRAFT_NODE_TYPES = ['scripture', 'question', 'thought'] as const;
export type DraftNodeType = (typeof DRAFT_NODE_TYPES)[number];

/** Open drafts one study holds at most. */
export const MAX_OPEN_DRAFTS = 200;
/** Why Claude drew a draft, in one or two sentences. */
export const MAX_DRAFT_REASON_LENGTH = 600;

/** One end of a drafted link: a node of the study, or another open draft. */
export const draftEndSchema = z.object({ kind: z.enum(['node', 'draft']), id: z.uuid() });
export type DraftEnd = z.infer<typeof draftEndSchema>;

const draftCommon = {
  id: z.uuid(),
  revision: z.number().int().positive(),
  reason: z.string(),
  createdAt: z.iso.datetime(),
};

export const draftNodeSchema = z.object({
  ...draftCommon,
  kind: z.literal('node'),
  type: z.enum(DRAFT_NODE_TYPES),
  /** The passage's reference label (checked against the corpus), or the question or thought. */
  label: z.string(),
  /** Set exactly for a passage. */
  referenceId: z.uuid().nullable(),
});
export type DraftNode = z.infer<typeof draftNodeSchema>;

export const draftLinkSchema = z.object({
  ...draftCommon,
  kind: z.literal('link'),
  type: z.enum(EDGE_TYPES),
  source: draftEndSchema,
  target: draftEndSchema,
});
export type DraftLink = z.infer<typeof draftLinkSchema>;

/** `GET /v1/studies/:studyId/ai/drafts`: the open drafts, oldest first. */
export const draftListResponseSchema = z.object({
  /** Claude is connected to the account, so more may arrive while the page is open. */
  connected: z.boolean(),
  items: z.array(z.discriminatedUnion('kind', [draftNodeSchema, draftLinkSchema])),
});
export type DraftListResponse = z.infer<typeof draftListResponseSchema>;

/**
 * `POST /v1/studies/:studyId/ai/drafts/accept` and `…/dismiss`: a group decided together, all or
 * nothing. Each draft carries its own `expectedRevision` (missing: 428, stale: 409).
 */
export const decideDraftsRequestSchema = z.strictObject({
  drafts: z
    .array(z.strictObject({ id: z.uuid(), expectedRevision: z.number().int().positive() }))
    .min(1)
    .max(MAX_OPEN_DRAFTS),
});
export type DecideDraftsRequest = z.input<typeof decideDraftsRequestSchema>;

/** Ids and enums only: it is kept on the Idempotency-Key receipt. */
export const acceptDraftsResponseSchema = z.object({
  accepted: z.array(
    z.object({
      draftId: z.uuid(),
      /** `existing`: the study already had that passage or link (or the draft was added before). */
      outcome: z.enum(['created', 'existing']),
      nodeId: z.uuid().nullable(),
      edgeId: z.uuid().nullable(),
    }),
  ),
  lastEventSequence: eventSequenceSchema.nullable(),
});
export type AcceptDraftsResponse = z.infer<typeof acceptDraftsResponseSchema>;

export const dismissDraftsResponseSchema = z.object({
  dismissed: z.array(z.uuid()),
  lastEventSequence: eventSequenceSchema.nullable(),
});
export type DismissDraftsResponse = z.infer<typeof dismissDraftsResponseSchema>;

/** `GET /v1/me/claude`: whether a chat with Claude may read and draft in this account. */
export const claudeConnectionSchema = z.object({
  connected: z.boolean(),
  connectedAt: z.iso.datetime().nullable(),
  lastUsedAt: z.iso.datetime().nullable(),
});
export type ClaudeConnection = z.infer<typeof claudeConnectionSchema>;

/** `POST /v1/me/claude`: a new key, shown this once. It replaces the one before it. */
export const connectClaudeResponseSchema = z.object({
  key: z.string(),
  /** Where Claude reaches this server (MCP over HTTP). */
  url: z.url(),
  connectedAt: z.iso.datetime(),
});
export type ConnectClaudeResponse = z.infer<typeof connectClaudeResponseSchema>;
