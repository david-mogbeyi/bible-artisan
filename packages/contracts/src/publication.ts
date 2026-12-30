import { z } from 'zod';
import { EDGE_TYPES } from './edge';
import { NODE_PICTURES } from './graph';
import { expectedRevisionSchema } from './mutation';
import { CONCLUSION_STATUSES, MAX_NODES_PER_STUDY, sourceResponseSchema } from './node';
import {
  MAX_NOTES_PER_STUDY,
  noteDocumentSchema,
  noteNodeMentions,
  noteReferenceLinks,
} from './note';
import { STUDY_NODE_TYPES } from './study';
import { STEP_CHANGES } from './study-steps';
import { userTextSchema } from './user-text';

/**
 * Published studies (docs/adr/0004-published-studies.md,
 * docs/superpowers/specs/2026-12-30-published-studies-design.md).
 *
 * - `GET/PUT/POST/DELETE /v1/studies/:studyId/publication` and `…/publication/preview` are the
 *   author's, scoped by the session's owner.
 * - `GET /v1/public/studies/:publicId` takes no session and returns `publishedStudySchema`, and
 *   nothing else.
 *
 * `publishedStudySchema` is the whole of what a stranger can receive. Every object in it is strict
 * and it is checked before it is stored and again before it is served, so a field that isn't named
 * here can't be published by accident. It holds its own ids (`n1`, `l1`, `s1`), never a stored one,
 * and no dates.
 */

export const MAX_PUBLICATION_TITLE_LENGTH = 200;
export const MAX_PUBLICATION_NAME_LENGTH = 80;
/** The introduction and the closing words, each. */
export const MAX_PUBLICATION_WORDS_LENGTH = 1000;
/** "Why this matters", under a lesson step. */
export const MAX_PUBLICATION_WHY_LENGTH = 600;
/** The largest published copy, as UTF-8 JSON. */
export const MAX_PUBLISHED_BYTES = 5 * 1024 * 1024;
/** Largest JSON body the publication route accepts: a long study's choices pass 100 kB. */
export const MAX_PUBLICATION_BODY_BYTES = 1_048_576;
/** Most steps a study's choices may name. Every node has one, and a conclusion may have many. */
export const MAX_PUBLICATION_STEPS = 10_000;

/** A link id: 128 random bits, base64url. */
export const PUBLIC_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;

/** 409: publishing would serve something other than the preview the author looked at. */
export const PUBLICATION_PREVIEW_STALE = 'PUBLICATION_PREVIEW_STALE';
/** 422: no step is shared. */
export const PUBLICATION_EMPTY = 'PUBLICATION_EMPTY';
/** 422: unpublish of a study that isn't published. */
export const PUBLICATION_NOT_PUBLISHED = 'PUBLICATION_NOT_PUBLISHED';
/** 413: the published copy would be larger than `MAX_PUBLISHED_BYTES`. */
export const PUBLICATION_TOO_LARGE = 'PUBLICATION_TOO_LARGE';

export const PUBLICATION_ERROR_MESSAGES = {
  [PUBLICATION_PREVIEW_STALE]: 'The study changed since this preview. Look at it again',
  [PUBLICATION_EMPTY]: 'Share at least one step to publish',
  [PUBLICATION_NOT_PUBLISHED]: 'This study is not published',
  [PUBLICATION_TOO_LARGE]: `A published study can be at most ${MAX_PUBLISHED_BYTES / (1024 * 1024)} MB`,
} as const;
export type PublicationErrorCode = keyof typeof PUBLICATION_ERROR_MESSAGES;

export const PUBLICATION_STEP_REPEATED = 'Name each step once';

// ---------------------------------------------------------------------------------------------
// What a reader receives
// ---------------------------------------------------------------------------------------------

const nodeIdSchema = z.string().regex(/^n[1-9][0-9]*$/);
const linkIdSchema = z.string().regex(/^l[1-9][0-9]*$/);
const stepIdSchema = z.string().regex(/^s[1-9][0-9]*$/);

/** A note as published: words and formatting only. A mention or a passage link carries a real id. */
const publishedNoteSchema = noteDocumentSchema.refine(
  (doc) => noteNodeMentions(doc).length === 0 && noteReferenceLinks(doc).length === 0,
  { message: 'A published note holds no mentions or passage links' },
);

const publishedNodeCommon = {
  id: nodeIdSchema,
  fromAi: z.boolean(),
  picture: z.enum(NODE_PICTURES).nullable(),
  /** Stored canvas units, or null when the author never placed it. */
  position: z.strictObject({ x: z.number(), y: z.number() }).nullable(),
  notes: z.array(publishedNoteSchema),
};

export const publishedNodeSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('scripture'),
    ...publishedNodeCommon,
    label: z.string(),
    edition: z.strictObject({
      abbreviation: z.string(),
      name: z.string(),
      attribution: z.string(),
      noticeUrl: z.string().nullable(),
    }),
    /** The verses exactly as stored; null when the translation's rights don't allow sharing them. */
    verses: z
      .array(
        z.strictObject({
          chapter: z.number().int().positive(),
          verse: z.number().int().nonnegative(),
          text: z.string(),
        }),
      )
      .nullable(),
  }),
  z.strictObject({ type: z.literal('question'), ...publishedNodeCommon, text: z.string() }),
  z.strictObject({ type: z.literal('observation'), ...publishedNodeCommon, text: z.string() }),
  z.strictObject({ type: z.literal('thought'), ...publishedNodeCommon, text: z.string() }),
  // A conclusion's words are on its steps: each says what it said at that time.
  z.strictObject({ type: z.literal('conclusion'), ...publishedNodeCommon }),
  z.strictObject({
    type: z.literal('source'),
    ...publishedNodeCommon,
    source: z.strictObject(sourceResponseSchema.shape),
  }),
]);
export type PublishedNode = z.infer<typeof publishedNodeSchema>;

/** What a conclusion said at one step. */
export const stepConclusionSchema = z.strictObject({
  text: z.string(),
  status: z.enum(CONCLUSION_STATUSES),
  established: z.boolean(),
  reason: z.string().nullable(),
});
export type StepConclusion = z.infer<typeof stepConclusionSchema>;

export const publishedLinkSchema = z.strictObject({
  id: linkIdSchema,
  from: nodeIdSchema,
  to: nodeIdSchema,
  type: z.enum(EDGE_TYPES),
  note: z.string().nullable(),
  fromAi: z.boolean(),
});
export type PublishedLink = z.infer<typeof publishedLinkSchema>;

export const publishedStepSchema = z.strictObject({
  id: stepIdSchema,
  nodeId: nodeIdSchema,
  change: z.enum(STEP_CHANGES).nullable(),
  /** On, and only on, a conclusion's steps. */
  conclusion: stepConclusionSchema.nullable(),
});
export type PublishedStep = z.infer<typeof publishedStepSchema>;

const viewStep = {
  stepId: stepIdSchema,
  /** The links that first appear at this step of this view. */
  linkIds: z.array(linkIdSchema),
};

export const publishedStudySchema = z.strictObject({
  schemaVersion: z.literal(1),
  title: z.string(),
  authorName: z.string().nullable(),
  /** The introduction and closing words belong to the lesson: null without lesson steps. */
  introduction: z.string().nullable(),
  closingWords: z.string().nullable(),
  nodes: z.array(publishedNodeSchema),
  links: z.array(publishedLinkSchema),
  steps: z.array(publishedStepSchema),
  /** Every shared step, in the order it happened. */
  journey: z.array(z.strictObject(viewStep)),
  /** The steps the author picked, in their order; empty when they picked none. */
  lesson: z.array(z.strictObject({ ...viewStep, why: z.string().nullable() })),
});
export type PublishedStudy = z.infer<typeof publishedStudySchema>;

// ---------------------------------------------------------------------------------------------
// The author's side
// ---------------------------------------------------------------------------------------------

const optionalWords = (max: number) => userTextSchema({ min: 0, max });
const uniqueIds = (max: number) =>
  z
    .array(z.uuid())
    .max(max)
    .refine((ids) => new Set(ids).size === ids.length, { message: PUBLICATION_STEP_REPEATED });

const choices = {
  title: userTextSchema({ max: MAX_PUBLICATION_TITLE_LENGTH }),
  authorName: optionalWords(MAX_PUBLICATION_NAME_LENGTH),
  introduction: optionalWords(MAX_PUBLICATION_WORDS_LENGTH),
  closingWords: optionalWords(MAX_PUBLICATION_WORDS_LENGTH),
  privateNodeIds: uniqueIds(2 * MAX_NODES_PER_STUDY),
  /** Steps shared in the journey only. */
  journeyStepIds: uniqueIds(MAX_PUBLICATION_STEPS),
  /** Lesson steps in the author's order. They are part of the journey too. */
  lesson: z
    .array(z.strictObject({ stepId: z.uuid(), why: optionalWords(MAX_PUBLICATION_WHY_LENGTH) }))
    .max(MAX_PUBLICATION_STEPS),
  /** "Why this matters" for steps taken out of the lesson, kept for the author. Never published. */
  setAside: z
    .array(z.strictObject({ stepId: z.uuid(), why: optionalWords(MAX_PUBLICATION_WHY_LENGTH) }))
    .max(MAX_PUBLICATION_STEPS),
  includedNoteIds: uniqueIds(MAX_NOTES_PER_STUDY),
};

function eachStepOnce(
  value: {
    journeyStepIds: string[];
    lesson: { stepId: string }[];
    setAside: { stepId: string }[];
  },
  ctx: z.RefinementCtx,
): void {
  const lesson = value.lesson.map((step) => step.stepId);
  const setAside = value.setAside.map((step) => step.stepId);
  const repeats = (ids: string[]) => new Set(ids).size !== ids.length;
  if (repeats([...value.journeyStepIds, ...lesson])) {
    ctx.addIssue({ code: 'custom', path: ['lesson'], message: PUBLICATION_STEP_REPEATED });
  }
  if (repeats([...lesson, ...setAside])) {
    ctx.addIssue({ code: 'custom', path: ['setAside'], message: PUBLICATION_STEP_REPEATED });
  }
}

/** The author's working draft, as stored. Private. */
export const publicationChoicesSchema = z.strictObject(choices).superRefine(eachStepOnce);
export type PublicationChoices = z.infer<typeof publicationChoicesSchema>;

/** `PUT /v1/studies/:studyId/publication`: the whole draft. Changes nothing in public. */
export const savePublicationRequestSchema = z
  .strictObject({ expectedRevision: expectedRevisionSchema, ...choices })
  .superRefine(eachStepOnce);
export type SavePublicationRequest = z.input<typeof savePublicationRequestSchema>;

/** SHA-256 of the published copy a preview showed, base64url. */
const previewDigestSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/** `POST`: publishes the saved draft, naming the copy that was previewed. */
export const publishStudyRequestSchema = z.strictObject({
  expectedRevision: expectedRevisionSchema,
  digest: previewDigestSchema,
});
export type PublishStudyRequest = z.input<typeof publishStudyRequestSchema>;

/** `DELETE`: unpublishes and keeps the draft. */
export const unpublishStudyRequestSchema = z.strictObject({
  expectedRevision: expectedRevisionSchema,
});
export type UnpublishStudyRequest = z.input<typeof unpublishStudyRequestSchema>;

export const STEP_SETTINGS = ['lesson', 'journey', 'private'] as const;
export type StepSetting = (typeof STEP_SETTINGS)[number];

const publishedStateSchema = z
  .object({ publicId: z.string().regex(PUBLIC_ID_PATTERN), publishedAt: z.iso.datetime() })
  .nullable();

const publicationStepSchema = z.object({
  id: z.uuid(),
  nodeId: z.uuid(),
  type: z.enum(STUDY_NODE_TYPES),
  /** The node's label now, or for a conclusion what it said at this step. */
  label: z.string(),
  change: z.enum(STEP_CHANGES).nullable(),
  conclusion: stepConclusionSchema.nullable(),
  fromAi: z.boolean(),
  /** Null: added since the study was first published, and left out until the author chooses. */
  setting: z.enum(STEP_SETTINGS).nullable(),
});
export type PublicationStep = z.infer<typeof publicationStepSchema>;

const publicationNoteSchema = z.object({
  id: z.uuid(),
  nodeId: z.uuid(),
  preview: z.string(),
  included: z.boolean(),
  mentionedNodeIds: z.array(z.uuid()),
});
export type PublicationNote = z.infer<typeof publicationNoteSchema>;

export const publicationResponseSchema = z.object({
  studyId: z.uuid(),
  /** What the next change must expect. 1 until something is saved. */
  revision: z.number().int().positive(),
  /** False until the author first saves: the texts below are then only suggestions. */
  saved: z.boolean(),
  published: publishedStateSchema,
  /** Whether it was ever published: from then on a step with no setting stays out. */
  publishedBefore: z.boolean(),
  title: z.string(),
  authorName: z.string(),
  introduction: z.string(),
  closingWords: z.string(),
  /** Every step of the study, in the order it happened. */
  steps: z.array(publicationStepSchema),
  /** The lesson's order and its "Why this matters" texts. Its steps are in `steps`. */
  lesson: z.array(z.object({ stepId: z.uuid(), why: z.string() })),
  /** The words of steps that aren't in the lesson now, for when the author puts one back. */
  setAside: z.array(z.object({ stepId: z.uuid(), why: z.string() })),
  /** Which nodes are linked, for the out-of-order warning. */
  links: z.array(z.object({ from: z.uuid(), to: z.uuid() })),
  /** The live notes on live nodes. */
  notes: z.array(publicationNoteSchema),
});
export type PublicationResponse = z.infer<typeof publicationResponseSchema>;

/** Something an update would change in public. */
export const PUBLICATION_CHANGE_KINDS = [
  'details',
  'step_added',
  'step_removed',
  'wording',
  'link_added',
  'link_changed',
  'link_removed',
  'note',
  'lesson',
  'scene',
] as const;
export type PublicationChangeKind = (typeof PUBLICATION_CHANGE_KINDS)[number];

const publicationChangeSchema = z.object({
  kind: z.enum(PUBLICATION_CHANGE_KINDS),
  /** The node's label or the link in words; empty when the kind says it all. */
  text: z.string(),
});
export type PublicationChange = z.infer<typeof publicationChangeSchema>;

export const publicationPreviewSchema = z.object({
  revision: z.number().int().positive(),
  /** Names `study`: publishing is refused when it would serve anything else. */
  digest: previewDigestSchema,
  /** Exactly what publishing now would serve. */
  study: publishedStudySchema,
  /** What would change in public; null when the study isn't published. */
  changes: z.array(publicationChangeSchema).nullable(),
});
export type PublicationPreview = z.infer<typeof publicationPreviewSchema>;

/** 200 from every change: ids and numbers only, since it is stored on the receipt. */
export const publicationMutationResponseSchema = z.object({
  studyId: z.uuid(),
  revision: z.number().int().positive(),
  published: publishedStateSchema,
});
export type PublicationMutationResponse = z.infer<typeof publicationMutationResponseSchema>;
