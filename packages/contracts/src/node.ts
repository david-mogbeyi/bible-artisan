import { z } from 'zod';
import { scriptureReferenceSchema } from './bible';
import { eventSequenceSchema, expectedRevisionSchema } from './mutation';
import { EDGE_TYPES } from './edge';
import { MAX_QUESTION_LENGTH, QUESTION_STATUSES, STUDY_NODE_TYPES } from './study';
import { httpUrlSchema } from './url';
import { userTextSchema } from './user-text';

/**
 * Typed graph nodes (BIB-25; PRD sections 8, 12, 15, 16, 23, 24; FR-GRAPH-001). Six types, each
 * with its own strict shape. A node's `type` never changes, and its `origin` (who or what the
 * content comes from) is set by the server from how the node was made, never by the client, and
 * is shown separately from its status. Graph DTOs stay independent of any canvas library.
 */

export type StudyNodeType = (typeof STUDY_NODE_TYPES)[number];

/** PRD section 23 `origin`. `ai` is reserved for Epic 7's accept flow; nothing writes it yet. */
export const NODE_ORIGINS = ['user', 'ai', 'external', 'scripture'] as const;
export type NodeOrigin = (typeof NODE_ORIGINS)[number];

export const OBSERVATION_KINDS = ['textual_observation', 'interpretation'] as const;
export type ObservationKind = (typeof OBSERVATION_KINDS)[number];

/** PRD section 12. Conclusions start `tentative`; the owner's PATCH moves them (BIB-30). */
export const CONCLUSION_STATUSES = [
  'tentative',
  'supported',
  'challenged',
  'revised',
  'abandoned',
] as const;
export type ConclusionStatus = (typeof CONCLUSION_STATUSES)[number];
export type QuestionStatus = (typeof QUESTION_STATUSES)[number];

/** PRD section 23 `Source.kind`. */
export const SOURCE_KINDS = [
  'lexicon',
  'commentary',
  'church_father',
  'article',
  'book',
  'web',
  'manual',
] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

/** A source excerpt is either quoted exactly or paraphrased (PRD section 16). */
export const EXCERPT_KINDS = ['quotation', 'paraphrase'] as const;
export type ExcerptKind = (typeof EXCERPT_KINDS)[number];

/** Observation and Thought text (PRD section 15). Statements use `MAX_QUESTION_LENGTH`. */
export const MAX_NODE_TEXT_LENGTH = 10_000;
export const MAX_SOURCE_TITLE_LENGTH = 200;
export const MAX_SOURCE_AUTHOR_LENGTH = 200;
export const MAX_SOURCE_WORK_TITLE_LENGTH = 200;
export const MAX_SOURCE_PUBLICATION_LENGTH = 500;
export const MAX_SOURCE_LOCATOR_LENGTH = 200;
export const MAX_SOURCE_EXCERPT_LENGTH = 10_000;
/** NFR-SCALE-002: live nodes one study may hold. */
export const MAX_NODES_PER_STUDY = 2000;
/** PRD section 11: "previews show at most 160 characters". */
export const NODE_PREVIEW_LENGTH = 160;

/** 422: the study already holds `MAX_NODES_PER_STUDY` live nodes. */
export const NODE_LIMIT_EXCEEDED = 'NODE_LIMIT_EXCEEDED';
/** 422: this node type, or this field on it, cannot be edited here. */
export const NODE_NOT_EDITABLE = 'NODE_NOT_EDITABLE';
/** 422: the edit changes nothing. */
export const NODE_UNCHANGED = 'NODE_UNCHANGED';

/** 422: marking a conclusion supported or established needs live supporting evidence. */
export const CONCLUSION_EVIDENCE_REQUIRED = 'CONCLUSION_EVIDENCE_REQUIRED';
/** 422: only a supported conclusion can be marked established. */
export const CONCLUSION_NOT_SUPPORTED = 'CONCLUSION_NOT_SUPPORTED';
/** 422: a Scripture node is duplicated through `POST /nodes` `explicit_duplicate` (BIB-61). */
export const NODE_NOT_DUPLICABLE = 'NODE_NOT_DUPLICABLE';
/** 422: restoring a node that is not deleted (BIB-31). */
export const NODE_NOT_DELETED = 'NODE_NOT_DELETED';
/** 422: changing a node to the type it already has. */
export const NODE_TYPE_UNCHANGED = 'NODE_TYPE_UNCHANGED';

export const NODE_ERROR_CODES = [
  NODE_LIMIT_EXCEEDED,
  NODE_NOT_EDITABLE,
  NODE_UNCHANGED,
  CONCLUSION_EVIDENCE_REQUIRED,
  CONCLUSION_NOT_SUPPORTED,
  NODE_NOT_DUPLICABLE,
  NODE_NOT_DELETED,
  NODE_TYPE_UNCHANGED,
] as const;
export type NodeErrorCode = (typeof NODE_ERROR_CODES)[number];

/** Fixed messages: never a node's text, a label or a reference. */
export const NODE_ERROR_MESSAGES: Record<NodeErrorCode, string> = {
  [NODE_LIMIT_EXCEEDED]: `A study can hold at most ${MAX_NODES_PER_STUDY.toLocaleString('en-US')} nodes`,
  [NODE_NOT_EDITABLE]: 'This node cannot be edited this way',
  [NODE_UNCHANGED]: 'The node already has these values',
  [CONCLUSION_EVIDENCE_REQUIRED]:
    'Connect supporting evidence first: a relationship that supports this conclusion, or one this conclusion is inferred from.',
  [CONCLUSION_NOT_SUPPORTED]: 'Only a supported conclusion can be marked established',
  [NODE_NOT_DUPLICABLE]: 'Use Add a separate copy to duplicate a passage.',
  [NODE_NOT_DELETED]: "This node isn't deleted.",
  [NODE_TYPE_UNCHANGED]: 'This node already has that type',
};

/** The most characters of a conclusion's reason for a change (an assumption: the PRD sets none). */
export const MAX_CHANGE_REASON_LENGTH = 2000;

/** What a conclusion version records as the reason it exists (PRD section 23). */
export const CONCLUSION_ACTIONS = [
  'created',
  'revised',
  'challenged',
  'abandoned',
  'established',
  'updated',
  'evidence_removed',
] as const;
export type ConclusionAction = (typeof CONCLUSION_ACTIONS)[number];

/** Set or clear "Established by me" (PRD sections 8, 12): only the owner's explicit action. */
export const ESTABLISHMENT_ACTIONS = ['set', 'clear'] as const;
export type EstablishmentAction = (typeof ESTABLISHMENT_ACTIONS)[number];

/** `warnings` of a node mutation: this change cleared "Established by me". */
export const NODE_WARNINGS = ['establishment_cleared'] as const;
export type NodeWarning = (typeof NODE_WARNINGS)[number];

/** Field-error copy (400) for the conclusion actions. */
export const CHANGE_REASON_REQUIRED = 'Say why you are making this change';
export const CONCLUSION_REVISED_NEEDS_TEXT = 'A revised conclusion needs its new statement';
export const CONCLUSION_TEXT_NEEDS_REVISED = 'A new statement makes the conclusion Revised';
export const ESTABLISHMENT_NEEDS_SUPPORTED = 'Only a supported conclusion can be established';
export const STATUS_NOT_FOR_NODE_TYPE = 'This status does not belong to this kind of node';
/** BIB-62: an observation's marker is set or removed on its own, never with an edit. */
export const ESTABLISHMENT_ALONE = "Mark or remove 'Established by me' separately from an edit.";
export const CONCLUSION_TEXT_TOO_LONG = `Use at most ${MAX_QUESTION_LENGTH.toLocaleString('en-US')} characters`;

/**
 * Adding a Scripture reference the study already holds as a live canonical node (BIB-26; PRD
 * sections 12, 24; FR-GRAPH-002/003). `focus_existing`, the default, records the deliberate
 * return as a visit and creates nothing; `explicit_duplicate` creates a labeled noncanonical copy
 * linked to the canonical node. With no canonical node, both simply create it.
 */
export const DUPLICATE_POLICIES = ['focus_existing', 'explicit_duplicate'] as const;
export type DuplicatePolicy = (typeof DUPLICATE_POLICIES)[number];

/**
 * What `POST /nodes` did: `created` (201, a new canonical node, and every non-Scripture create),
 * `focused_existing` (200, the existing canonical node; no node written, contentRevision
 * unchanged) or `explicit_duplicate` (201, a new copy whose `canonicalNodeId` names the original).
 */
export const NODE_CREATE_OUTCOMES = ['created', 'focused_existing', 'explicit_duplicate'] as const;
export type NodeCreateOutcome = (typeof NODE_CREATE_OUTCOMES)[number];

/** What the UI calls each type, origin, status and kind: text, never color alone (WCAG). */
export const NODE_TYPE_NAMES: Record<StudyNodeType, string> = {
  scripture: 'Scripture',
  question: 'Question',
  observation: 'Observation',
  thought: 'Thought',
  conclusion: 'Conclusion',
  source: 'Source',
};

/** PRD section 16's source badges. */
export const NODE_ORIGIN_NAMES: Record<NodeOrigin, string> = {
  user: 'You',
  ai: 'AI Suggested',
  external: 'External Source',
  scripture: 'Scripture Text',
};

export const NODE_STATUS_NAMES: Record<QuestionStatus | ConclusionStatus, string> = {
  open: 'Open',
  partially_answered: 'Partially answered',
  answered: 'Answered',
  deferred: 'Deferred',
  tentative: 'Tentative',
  supported: 'Supported',
  challenged: 'Challenged',
  revised: 'Revised',
  abandoned: 'Abandoned',
};

export const OBSERVATION_KIND_NAMES: Record<ObservationKind, string> = {
  textual_observation: 'Textual observation',
  interpretation: 'Interpretation',
};

export const SOURCE_KIND_NAMES: Record<SourceKind, string> = {
  lexicon: 'Lexicon',
  commentary: 'Commentary',
  church_father: 'Church father',
  article: 'Article',
  book: 'Book',
  web: 'Web page',
  manual: 'Other',
};

export const EXCERPT_KIND_NAMES: Record<ExcerptKind, string> = {
  quotation: 'Quotation',
  paraphrase: 'Paraphrase',
};

/**
 * A node's label as every list shows it (the node list, a note's target, the Notes "Attach to"
 * select): whitespace runs collapsed, trimmed, the first `NODE_PREVIEW_LENGTH` code points. A
 * Scripture node's label is its reference label instead. Mirrors `notePreview`.
 */
export function nodePreview(text: string): string {
  return Array.from(text.replace(/\s+/gu, ' ').trim()).slice(0, NODE_PREVIEW_LENGTH).join('');
}

/** A Scripture node's label when its edition is no longer active (no label can be derived). */
export const SCRIPTURE_LABEL_UNAVAILABLE = 'Passage (translation unavailable)';

/** The stored fields a node's label comes from. */
export interface NodeLabelSource {
  title: string | null;
  body: string | null;
  scriptureReferenceId: string | null;
}

/**
 * A node's label, the one rule for every place that names a node (the node list, a note's
 * target): a Scripture node's reference label from `references` (keyed by reference id, holding
 * only references of active editions), or `SCRIPTURE_LABEL_UNAVAILABLE` when its edition is no
 * longer active; otherwise the `nodePreview` of its statement, text or source title.
 */
export function nodeLabel(
  node: NodeLabelSource,
  references: ReadonlyMap<string, { label: string }>,
): string {
  if (node.scriptureReferenceId !== null) {
    return references.get(node.scriptureReferenceId)?.label ?? SCRIPTURE_LABEL_UNAVAILABLE;
  }
  return nodePreview(node.title ?? node.body ?? '');
}

export const SOURCE_LOCATION_REQUIRED = 'Add a URL or a locator';
export const SOURCE_EXCERPT_KIND_REQUIRED =
  'Say whether the excerpt is a quotation or a paraphrase';
export const SOURCE_EXCERPT_REQUIRED = 'Add the excerpt, or leave its kind unset';
export const NODE_EDIT_EMPTY = 'Send a field to change';

/** An optional citation field: trimmed; empty means absent. */
const optionalText = (max: number) =>
  userTextSchema({ min: 0, max })
    .transform((text) => (text === '' ? undefined : text))
    .optional();

/**
 * A manual source citation (PRD section 23 `Source`, BIB-25). Strict: an unknown key is a 400.
 * Optional strings are trimmed and an empty one is absent. `url` passes `httpUrlSchema` (http or
 * https only, no credentials); the server stores it and never fetches it. At least one of `url`
 * and `locator`; `excerpt` and `excerptKind` together or not at all.
 */
export const sourceSchema = z
  .strictObject({
    title: userTextSchema({ max: MAX_SOURCE_TITLE_LENGTH }),
    kind: z.enum(SOURCE_KINDS),
    author: optionalText(MAX_SOURCE_AUTHOR_LENGTH),
    workTitle: optionalText(MAX_SOURCE_WORK_TITLE_LENGTH),
    publicationDetails: optionalText(MAX_SOURCE_PUBLICATION_LENGTH),
    url: z
      .preprocess(
        (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
        httpUrlSchema.optional(),
      )
      .optional(),
    locator: optionalText(MAX_SOURCE_LOCATOR_LENGTH),
    excerpt: optionalText(MAX_SOURCE_EXCERPT_LENGTH),
    excerptKind: z.enum(EXCERPT_KINDS).optional(),
  })
  .superRefine((source, ctx) => {
    if (source.url === undefined && source.locator === undefined) {
      ctx.addIssue({ code: 'custom', path: ['locator'], message: SOURCE_LOCATION_REQUIRED });
    }
    if (source.excerpt !== undefined && source.excerptKind === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['excerptKind'],
        message: SOURCE_EXCERPT_KIND_REQUIRED,
      });
    }
    if (source.excerpt === undefined && source.excerptKind !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['excerpt'], message: SOURCE_EXCERPT_REQUIRED });
    }
  })
  // Only the fields present, so the stored citation and an edit's comparison hold no empty keys.
  .transform(
    (source) =>
      Object.fromEntries(
        Object.entries(source).filter(([, value]) => value !== undefined),
      ) as typeof source,
  );

export type SourceInput = z.input<typeof sourceSchema>;
/** A validated citation: only the fields present, as stored in `payload_json`. */
export type SourceCitation = z.output<typeof sourceSchema>;

/** A citation as read back: every field, null when absent. */
export const sourceResponseSchema = z.object({
  title: z.string(),
  kind: z.enum(SOURCE_KINDS),
  author: z.string().nullable(),
  workTitle: z.string().nullable(),
  publicationDetails: z.string().nullable(),
  url: z.string().nullable(),
  locator: z.string().nullable(),
  excerpt: z.string().nullable(),
  excerptKind: z.enum(EXCERPT_KINDS).nullable(),
});

export type Source = z.infer<typeof sourceResponseSchema>;

const statementSchema = userTextSchema({ max: MAX_QUESTION_LENGTH });
const nodeTextSchema = userTextSchema({ max: MAX_NODE_TEXT_LENGTH });

/**
 * `POST /v1/studies/:studyId/nodes`: one strict branch per type. Creating a node is a study
 * change, so `expectedRevision` is the study's. The client never sends an origin, a status, an
 * owner, a study or a revision: each is an unknown key (400).
 */
export const createNodeRequestSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('scripture'),
    expectedRevision: expectedRevisionSchema,
    referenceId: z.uuid(),
    /** Omitted means `focus_existing`. The client never names the canonical node. */
    duplicatePolicy: z.enum(DUPLICATE_POLICIES).optional(),
  }),
  z.strictObject({
    type: z.literal('question'),
    expectedRevision: expectedRevisionSchema,
    text: statementSchema,
  }),
  z.strictObject({
    type: z.literal('observation'),
    expectedRevision: expectedRevisionSchema,
    text: nodeTextSchema,
    observationKind: z.enum(OBSERVATION_KINDS),
    /** BIB-57: the note this text was taken from. Provenance only; the note is not changed. */
    derivedFromNoteId: z.uuid().optional(),
  }),
  z.strictObject({
    type: z.literal('thought'),
    expectedRevision: expectedRevisionSchema,
    text: nodeTextSchema,
    derivedFromNoteId: z.uuid().optional(),
  }),
  z.strictObject({
    type: z.literal('conclusion'),
    expectedRevision: expectedRevisionSchema,
    text: statementSchema,
  }),
  z.strictObject({
    type: z.literal('source'),
    expectedRevision: expectedRevisionSchema,
    source: sourceSchema,
  }),
]);

export type CreateNodeRequest = z.input<typeof createNodeRequestSchema>;

/** Every status a PATCH can name: a Question's four, or a Conclusion's five. */
export const NODE_STATUS_VALUES = [...QUESTION_STATUSES, ...CONCLUSION_STATUSES] as const;

/** A reason for a change: trimmed, 1-2,000 characters; empty is absent. */
const changeReasonSchema = userTextSchema({ min: 0, max: MAX_CHANGE_REASON_LENGTH })
  .transform((text) => (text === '' ? undefined : text))
  .optional();

/**
 * `PATCH /v1/studies/:studyId/nodes/:nodeId`: the node's revision and new content or an explicit
 * action. Observation (`text`, `observationKind`), Thought (`text`), Source (`source`, replaced
 * whole); Question (`status`, BIB-30); Conclusion (`text` revises the statement, `status`,
 * `establishment`, with `changeReason`, BIB-30). No `type`, `origin`, version number or evidence
 * ids: a node's type never changes and the server computes the rest. A field that does not belong
 * to the node's type, or any edit of a Scripture node, is 422 `NODE_NOT_EDITABLE`.
 *
 * The refinements below hold whatever the node's type; the ones that need it (a reason for a new
 * statement, the conclusion statement length, which statuses fit) are the server's, as 400s.
 */
export const updateNodeRequestSchema = z
  .strictObject({
    expectedRevision: expectedRevisionSchema,
    text: nodeTextSchema.optional(),
    observationKind: z.enum(OBSERVATION_KINDS).optional(),
    source: sourceSchema.optional(),
    status: z.enum(NODE_STATUS_VALUES).optional(),
    establishment: z.enum(ESTABLISHMENT_ACTIONS).optional(),
    changeReason: changeReasonSchema,
  })
  .superRefine((body, ctx) => {
    if (
      body.text === undefined &&
      body.observationKind === undefined &&
      body.source === undefined &&
      body.status === undefined &&
      body.establishment === undefined
    ) {
      ctx.addIssue({ code: 'custom', message: NODE_EDIT_EMPTY });
    }
    if (body.status === 'revised' && body.text === undefined) {
      ctx.addIssue({ code: 'custom', path: ['text'], message: CONCLUSION_REVISED_NEEDS_TEXT });
    }
    if (body.text !== undefined && body.status !== undefined && body.status !== 'revised') {
      ctx.addIssue({ code: 'custom', path: ['status'], message: CONCLUSION_TEXT_NEEDS_REVISED });
    }
    if (
      body.establishment === 'set' &&
      (body.text !== undefined || (body.status !== undefined && body.status !== 'supported'))
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['establishment'],
        message: ESTABLISHMENT_NEEDS_SUPPORTED,
      });
    }
    if (body.status === 'abandoned' && body.changeReason === undefined) {
      ctx.addIssue({ code: 'custom', path: ['changeReason'], message: CHANGE_REASON_REQUIRED });
    }
  });

export type UpdateNodeRequest = z.input<typeof updateNodeRequestSchema>;

/**
 * 200 from `PATCH`: the node's new state without its text or any reason. Every mutation response is stored on
 * its Idempotency-Key receipt, so private text never reaches `mutation_receipt`; the client
 * refetches the node.
 */
export const nodeMutationResponseSchema = z.object({
  id: z.uuid(),
  studyId: z.uuid(),
  type: z.enum(STUDY_NODE_TYPES),
  origin: z.enum(NODE_ORIGINS),
  revision: z.number().int().positive(),
  /** A Scripture node's reference, else null. */
  referenceId: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  lastEventSequence: eventSequenceSchema,
  /** The conclusion version this change wrote (BIB-30), else null. */
  versionId: z.uuid().nullable(),
  /** The conclusion version before it, else null (also null for version 1). */
  previousVersionId: z.uuid().nullable(),
  /** `establishment_cleared` when this change cleared "Established by me". */
  warnings: z.array(z.enum(NODE_WARNINGS)),
});

export type NodeMutationResponse = z.infer<typeof nodeMutationResponseSchema>;

/**
 * From `POST`: as above (the new node's, or for `focused_existing` the existing canonical node's,
 * fields), plus the study revision the request moved to, what it did, and the canonical node a
 * new duplicate copies (else null).
 */
export const createNodeResponseSchema = nodeMutationResponseSchema.extend({
  studyRevision: z.number().int().positive(),
  outcome: z.enum(NODE_CREATE_OUTCOMES),
  canonicalNodeId: z.uuid().nullable(),
});

export type CreateNodeResponse = z.infer<typeof createNodeResponseSchema>;

/**
 * `POST /v1/studies/:studyId/nodes/:nodeId/duplicate` (BIB-61): the study's revision, as for every
 * node create. The copy's content is the source's as stored; the client sends nothing else.
 */
export const duplicateNodeRequestSchema = z.strictObject({
  expectedRevision: expectedRevisionSchema,
});

export type DuplicateNodeRequest = z.input<typeof duplicateNodeRequestSchema>;

/** 201 from a duplicate: the new node's fields, the study revision, and the source node's id. */
export const duplicateNodeResponseSchema = nodeMutationResponseSchema.extend({
  studyRevision: z.number().int().positive(),
  duplicateOfNodeId: z.uuid(),
});

export type DuplicateNodeResponse = z.infer<typeof duplicateNodeResponseSchema>;

/** `DELETE /nodes/:nodeId` (BIB-31): the node's revision. */
export const nodeStateRequestSchema = z.strictObject({ expectedRevision: expectedRevisionSchema });

export type NodeStateRequest = z.input<typeof nodeStateRequestSchema>;

/**
 * `POST /nodes/:nodeId/restore` (BIB-31): the deleted node's revision. `inPlaceOf` names a live
 * node this one takes the place of: that node is deleted and its notes move here, in the same
 * transaction. It is how a type change is undone and redone.
 */
export const restoreNodeRequestSchema = z.strictObject({
  expectedRevision: expectedRevisionSchema,
  inPlaceOf: z
    .strictObject({ nodeId: z.uuid(), expectedRevision: expectedRevisionSchema })
    .optional(),
});

export type RestoreNodeRequest = z.input<typeof restoreNodeRequestSchema>;

/** A relationship seen from one of its nodes. */
const nodeEdgeSchema = z.object({
  edgeId: z.uuid(),
  type: z.enum(EDGE_TYPES),
  otherNodeId: z.uuid(),
});

/** A relationship a node delete or restore changed, with its new revision (for undo, BIB-63). */
export const edgeRevisionSchema = z.object({
  edgeId: z.uuid(),
  revision: z.number().int().positive(),
});

export type EdgeRevision = z.infer<typeof edgeRevisionSchema>;

/** 200 from a node delete: what the deletion did, ids and counts only (stored on the receipt). */
export const nodeDeleteResponseSchema = z.object({
  id: z.uuid(),
  studyId: z.uuid(),
  type: z.enum(STUDY_NODE_TYPES),
  revision: z.number().int().positive(),
  removedEdgeCount: z.number().int().nonnegative(),
  /** Each relationship the deletion removed, with its new revision. */
  removedEdges: z.array(edgeRevisionSchema),
  /** The duplicate that became the passage's canonical node, when the deleted node was it. */
  promotedCanonicalNodeId: z.uuid().nullable(),
  mainQuestionCleared: z.boolean(),
  /** Conclusions whose "Established by me" was cleared because they lost their last evidence. */
  establishmentClearedNodeIds: z.array(z.uuid()),
  lastEventSequence: eventSequenceSchema,
});

export type NodeDeleteResponse = z.infer<typeof nodeDeleteResponseSchema>;

/** Why a relationship deleted with a node did not come back with it (BIB-31). */
export const SKIPPED_EDGE_REASONS = ['endpoint_deleted', 'duplicate', 'limit'] as const;
export type SkippedEdgeReason = (typeof SKIPPED_EDGE_REASONS)[number];

/** 200 from a node restore. */
export const nodeRestoreResponseSchema = nodeMutationResponseSchema.extend({
  /** The live canonical node it was restored as a duplicate of, else null. */
  canonicalNodeId: z.uuid().nullable(),
  restoredEdgeIds: z.array(z.uuid()),
  /** `restoredEdgeIds` with each relationship's new revision. */
  restoredEdges: z.array(edgeRevisionSchema),
  /**
   * Each relationship that stayed deleted, with its reason and current revision. A `duplicate` or
   * `limit` one stays recoverable: `POST /edges/:edgeId/restore` brings it back once the identical
   * live relationship is removed or there is room, and the node's next delete and restore retries it.
   */
  skippedEdges: z.array(
    edgeRevisionSchema.extend({
      reason: z.enum(SKIPPED_EDGE_REASONS),
      sourceNodeId: z.uuid(),
      targetNodeId: z.uuid(),
      type: z.enum(EDGE_TYPES),
    }),
  ),
  establishmentClearedNodeIds: z.array(z.uuid()),
  /** Only for a restore `inPlaceOf` a node: that node, now deleted, and its relationships. */
  replaced: z
    .object({
      id: z.uuid(),
      revision: z.number().int().positive(),
      removedEdges: z.array(edgeRevisionSchema),
      /** Relationships only it had that the restored node can't have (a question's, or the cap). */
      unmovedEdges: z.array(nodeEdgeSchema),
    })
    .optional(),
});

export type NodeRestoreResponse = z.infer<typeof nodeRestoreResponseSchema>;

/**
 * What a node is changed into: the new type and its content, one strict branch per type. The
 * client sends the content (carried over and perhaps trimmed, or newly written), never an origin,
 * a status or an owner.
 */
export const convertTargetSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('scripture'), referenceId: z.uuid() }),
  z.strictObject({ type: z.literal('question'), text: statementSchema }),
  z.strictObject({
    type: z.literal('observation'),
    text: nodeTextSchema,
    observationKind: z.enum(OBSERVATION_KINDS),
  }),
  z.strictObject({ type: z.literal('thought'), text: nodeTextSchema }),
  z.strictObject({ type: z.literal('conclusion'), text: statementSchema }),
  z.strictObject({ type: z.literal('source'), source: sourceSchema }),
]);

export type ConvertTarget = z.input<typeof convertTargetSchema>;

/**
 * `POST /v1/studies/:studyId/nodes/:nodeId/convert` ("Change to…"; PRD section 12: a type never
 * changes in place, "conversion creates a new node with a derived-from link").
 * `expectedRevision` is the node's. With `keepOriginal` the original stays as it is, with its
 * relationships and notes; without, the new node takes its place and the original is deleted.
 */
export const convertNodeRequestSchema = z.strictObject({
  expectedRevision: expectedRevisionSchema,
  keepOriginal: z.boolean(),
  to: convertTargetSchema,
});

export type ConvertNodeRequest = z.input<typeof convertNodeRequestSchema>;

/** 201 from a type change: the new node, and what became of the original. Ids and counts only. */
export const convertNodeResponseSchema = nodeMutationResponseSchema.extend({
  studyRevision: z.number().int().positive(),
  /** The passage's existing node, when the new Scripture node is a separate copy of it. */
  canonicalNodeId: z.uuid().nullable(),
  original: z.object({
    id: z.uuid(),
    type: z.enum(STUDY_NODE_TYPES),
    revision: z.number().int().positive(),
    deleted: z.boolean(),
  }),
  /** The original's relationships removed with it, each with its new revision. */
  removedEdges: z.array(edgeRevisionSchema),
  movedEdgeCount: z.number().int().nonnegative(),
  /** Removed relationships the new node can't have: they must point to a question. */
  droppedEdges: z.array(nodeEdgeSchema),
  movedNoteCount: z.number().int().nonnegative(),
  mainQuestionCleared: z.boolean(),
  establishmentClearedNodeIds: z.array(z.uuid()),
});

export type ConvertNodeResponse = z.infer<typeof convertNodeResponseSchema>;

export const NODE_LIST_STATES = ['live', 'deleted'] as const;
export type NodeListState = (typeof NODE_LIST_STATES)[number];

/**
 * `GET /v1/studies/:studyId/nodes?state=`: live nodes (default) or the deleted ones (BIB-31). Other
 * query keys are ignored, as they were before `state` existed; an unknown `state` is 400.
 */
export const listNodesQuerySchema = z.object({
  state: z.enum(NODE_LIST_STATES).default('live'),
});

/** One live node in the study's list: compact, with its label and no full text. */
export const nodeSummarySchema = z.object({
  id: z.uuid(),
  type: z.enum(STUDY_NODE_TYPES),
  origin: z.enum(NODE_ORIGINS),
  label: z.string(),
  status: z.enum([...QUESTION_STATUSES, ...CONCLUSION_STATUSES]).nullable(),
  observationKind: z.enum(OBSERVATION_KINDS).nullable(),
  referenceId: z.uuid().nullable(),
  /** A duplicate Scripture node's canonical node (BIB-26), else null. */
  canonicalNodeId: z.uuid().nullable(),
  /** "Established by me": a conclusion or an observation (BIB-62) the owner established. */
  established: z.boolean(),
  /** A supported conclusion with no live supporting evidence (BIB-30). */
  evidenceIncomplete: z.boolean(),
  revision: z.number().int().positive(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export type NodeSummary = z.infer<typeof nodeSummarySchema>;

/** `GET /v1/studies/:studyId/nodes`: live nodes, oldest first (ties by id). Bounded by the cap. */
export const nodeListResponseSchema = z.object({ items: z.array(nodeSummarySchema) });

export type NodeListResponse = z.infer<typeof nodeListResponseSchema>;

/** A deleted node in `GET /nodes?state=deleted` (BIB-31), with when it was deleted. */
export const deletedNodeSummarySchema = nodeSummarySchema.extend({ deletedAt: z.iso.datetime() });

export type DeletedNodeSummary = z.infer<typeof deletedNodeSummarySchema>;

/** Newest deletion first (ties by id), unpaginated like the note trash. */
export const deletedNodeListResponseSchema = z.object({
  items: z.array(deletedNodeSummarySchema),
});

export type DeletedNodeListResponse = z.infer<typeof deletedNodeListResponseSchema>;

const derivedFromNoteSchema = z.object({ id: z.uuid(), trashed: z.boolean() }).nullable();

const nodeCommon = {
  id: z.uuid(),
  studyId: z.uuid(),
  origin: z.enum(NODE_ORIGINS),
  /** A duplicate Scripture node's canonical node (BIB-26), else null. */
  canonicalNodeId: z.uuid().nullable(),
  revision: z.number().int().positive(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
};

/**
 * `GET /v1/studies/:studyId/nodes/:nodeId`: one live node with its full typed content. A
 * Scripture node carries its reference (null only if its edition stopped being active), never
 * verse text: the reader shows the text.
 */
export const nodeResponseSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('scripture'),
    ...nodeCommon,
    reference: scriptureReferenceSchema.nullable(),
  }),
  z.object({
    type: z.literal('question'),
    ...nodeCommon,
    text: z.string(),
    status: z.enum(QUESTION_STATUSES),
  }),
  z.object({
    type: z.literal('observation'),
    ...nodeCommon,
    text: z.string(),
    observationKind: z.enum(OBSERVATION_KINDS),
    /** When the owner marked it "Established by me" (BIB-62), else null. */
    establishedAt: z.iso.datetime().nullable(),
    derivedFromNote: derivedFromNoteSchema,
  }),
  z.object({
    type: z.literal('thought'),
    ...nodeCommon,
    text: z.string(),
    derivedFromNote: derivedFromNoteSchema,
  }),
  z.object({
    type: z.literal('conclusion'),
    ...nodeCommon,
    text: z.string(),
    status: z.enum(CONCLUSION_STATUSES),
    establishedAt: z.iso.datetime().nullable(),
    evidenceIncomplete: z.boolean(),
    liveEvidenceCount: z.number().int().nonnegative(),
    version: z.object({ id: z.uuid(), number: z.number().int().positive() }),
  }),
  z.object({ type: z.literal('source'), ...nodeCommon, source: sourceResponseSchema }),
]);

export type NodeResponse = z.infer<typeof nodeResponseSchema>;

/**
 * Where an Observation or Thought was converted from (BIB-57): the note's id and whether it is in
 * the note trash now. Never the note's text or title.
 */
export type DerivedFromNote = z.infer<typeof derivedFromNoteSchema>;

/** Whether a live edge counts for or against a conclusion at a version. */
export const EVIDENCE_ROLES = ['supporting', 'challenging'] as const;
export type EvidenceRole = (typeof EVIDENCE_ROLES)[number];

/** One edge of a version's evidence snapshot, with its liveness now. */
export const nodeVersionEvidenceSchema = z.object({
  edgeId: z.uuid(),
  edgeType: z.enum(EDGE_TYPES),
  role: z.enum(EVIDENCE_ROLES),
  nodeId: z.uuid(),
  nodeType: z.enum(STUDY_NODE_TYPES),
  /** The other node's current label, deleted nodes included. */
  label: z.string(),
  /** The other node's revision when the version was written. */
  nodeRevision: z.number().int().positive(),
  /** The other node's newest version then, when it is a conclusion. */
  nodeVersionId: z.uuid().nullable(),
  edgeLive: z.boolean(),
  nodeLive: z.boolean(),
  /** The other node's current revision differs from `nodeRevision`. */
  nodeChangedSince: z.boolean(),
});

export type NodeVersionEvidence = z.infer<typeof nodeVersionEvidenceSchema>;

/** One immutable conclusion version (PRD section 23), with its evidence snapshot. */
export const nodeVersionSchema = z.object({
  id: z.uuid(),
  versionNumber: z.number().int().positive(),
  action: z.enum(CONCLUSION_ACTIONS),
  statement: z.string(),
  status: z.enum(CONCLUSION_STATUSES),
  established: z.boolean(),
  changeReason: z.string().nullable(),
  createdAt: z.iso.datetime(),
  evidence: z.array(nodeVersionEvidenceSchema),
});

export type NodeVersion = z.infer<typeof nodeVersionSchema>;

/** `GET /v1/studies/:studyId/nodes/:nodeId/versions`: newest first; empty for a non-conclusion. */
export const nodeVersionListResponseSchema = z.object({ items: z.array(nodeVersionSchema) });

export type NodeVersionListResponse = z.infer<typeof nodeVersionListResponseSchema>;
