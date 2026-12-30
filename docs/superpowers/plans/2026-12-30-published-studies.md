# Published studies implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The owner publishes a fixed copy of a study at `/p/<link id>`, and anyone with the link plays it as a Lesson or as the Full journey.

**Architecture:** A new API module, `publishing`, owns `study_publication` (private `choices`, public `snapshot`). One pure builder turns a study's rows and the author's choices into the snapshot, and preview, publish and the public route all use its output. The web app gets a publish screen and a read-only player made from the scene's existing blocks and wires.

**Tech Stack:** NestJS, sequelize-typescript, raw SQL migrations, Zod (`packages/contracts`), Next.js, TanStack Query, React Flow, vitest.

**Spec:** `docs/superpowers/specs/2026-12-30-published-studies-design.md`

## Global Constraints

- Limits: title 200, name 80, introduction and closing words 1,000 each, "Why this matters" 600, snapshot 5 MB.
- `public_id` is 128 random bits (`randomBytes(16)`, base64url, 22 characters).
- Never in the snapshot: study title/description/tags, any date, any real id, email, highlights, notes not added, private or deleted nodes, recorded step text.
- Logs and mutation receipts never hold titles, names, texts or the snapshot. Events hold counts only, never the link id.
- UI copy and tests say "node", never "item". Unknown links read "This study isn't available."
- Look: `docs/design/design-system.md`. One black button per panel, hairlines, no stock browser controls, no boxes in boxes.
- Commits: one concern each, plain imperative summary, no attribution lines.

## Review Focus

1. A node was Private, then "Change to…" was used, or undone, or the node was duplicated: the new or returned node must start Private. (Task 4)
2. The author publishes in one tab while the study changes in another (or through ChatGPT): 409, never an unseen publish. (Task 6)
3. A duplicated study has no history: every node still gets a step, a conclusion shows its current wording, and links still appear. (Task 4)
4. A reader opens `?step=99`, `?step=abc` or `?view=lesson` on a study without a lesson: they land on a real step. (Task 7)
5. An archived study at its history or storage limit must still be able to unpublish. (Task 6)

## Decisions the spec left open

- **Both stages share one server.** Stage 1 builds the whole API, lesson fields included. Stage 2 is only the lesson's screens, so nothing public changes shape between them.
- **Settings.** `choices` holds `privateNodeIds`, `journeyStepIds`, `lesson: [{stepId, why}]`, `includedNoteIds`. A step's setting is `lesson | journey | private | null`. Null means new: Journey only before the first publish, left out after it. The first publish writes every shared step into `choices`.
- **Family rule.** Nodes joined by "Change to…" or duplication are one family, deleted ones included. A node with no setting of its own is Private if any of its family is. Saving keeps the private ids of nodes that aren't live, so undo can't lose them.
- **Notes** count as "on a shared node" only through `note.targetNodeId`.
- **A link appears** at the first step where both ends are shown and, in the journey, not before the step it was recorded under. A link recorded after the last shared step goes on the last one.
- **A conclusion step's wording** is the version its last event names. A step with no event takes the version before the conclusion's next step, or the latest.
- **From AI** is `origin = 'ai'`, or an `ai_suggestion_accepted` event with outcome `created` naming the node or one it was changed from.
- **Rate limit:** 60 requests a minute per client address, in memory, at most 10,000 addresses. Behind a proxy every reader shares one address until the API trusts it, so ADR 0004 lists that under hosting.
- **Unplaced nodes** are placed by the player with the canvas's own `fallbackPositions`, over the whole snapshot, so a node never moves between steps.
- **The name field** starts with the account's display name, if it has one, until something is saved (`saved: false`). It is sent only by saving the form that shows it.

## Files

```
packages/contracts/src/study-steps.ts        studySteps, moved from the web
packages/contracts/src/publication.ts        every publication schema, limit and error code
apps/api/migrations/20261231090000_create_study_publication.ts
apps/api/src/database/models/study-publication.model.ts
apps/api/src/modules/publishing/
  publishing.module.ts  publication.controller.ts  public-study.controller.ts
  publication.service.ts     routes' work: get, save, preview, publish, unpublish, public read
  publication-material.ts    PublicationMaterial and the reader that fills it
  publication-settings.ts    steps + settings from material and choices (pure)
  publication-builder.ts     material + choices → snapshot and its private id map (pure)
  publication-changes.ts     what an update changes (pure)
  public-rate-limit.ts       fixed window per address
apps/api/src/modules/graph/graph-read.service.ts   rows other modules may read
apps/web/src/lib/publication.ts              API calls, query keys
apps/web/src/lib/published-view.ts           snapshot + view + step → what is shown (pure)
apps/web/src/components/player/              published-scene, published-step, published-player, published-study-page
apps/web/src/components/publishing/          publish-page, publish-steps, publish-preview, publication-draft (pure)
apps/web/src/app/p/[publicId]/page.tsx       apps/web/src/app/studies/[studyId]/publish/page.tsx
docs/adr/0004-published-studies.md
```

---

## Stage 1: the server, and the Full journey

### Task 1: One step function for both sides

**Files:** Create `packages/contracts/src/study-steps.ts`, `study-steps.test.ts`; modify `packages/contracts/src/index.ts`, `apps/web/src/lib/steps.ts`.

**Interfaces — Produces:**

```ts
export const STEP_CHANGES = ['Changed', 'Challenged', 'Established', 'Abandoned'] as const;
export type StepChange = (typeof STEP_CHANGES)[number];
export const PATH_EVENT_TYPES: readonly string[]; // thread-events.service.ts's `path` list, moved here
export interface StepNode {
  id: string;
  type: StudyNodeType;
  createdAt: string;
}
export interface StepEvent {
  id: string;
  sequence: string;
  type: string;
  nodeId: string | null;
  fromNodeId: string | null;
  text: string;
  occurredAt: string;
  recordedAt: string;
  correlationId: string | null;
}
export interface PathStep<N extends StepNode> {
  id: string;
  nodeId: string;
  node: N;
  change: StepChange | null;
  text: string;
  occurredAt: string;
  /** Every event this step stands for, oldest first; empty when none was recorded. */
  eventIds: string[];
  links: { id: string; text: string; nodeIds: string[] }[];
}
export function pathSteps<N extends StepNode>(
  nodes: readonly N[],
  events: readonly StepEvent[],
): PathStep<N>[];
```

- [ ] Test in contracts: a conclusion updated and challenged with one correlation id is one step whose `eventIds` are both ids; a node with no event has `eventIds: []`; links keep the event id. Run `pnpm --filter @bible-artisan/contracts test`: FAIL.
- [ ] Move the body. The web's `studySteps(nodes, StudyEventItem[])` keeps its signature and maps `targetRef`/`originRef` node ids into `StepEvent`. `thread-events.service.ts` uses `PATH_EVENT_TYPES`.
- [ ] Contracts and web `steps.test.ts` pass unchanged. Commit "Move the step function into contracts".

### Task 2: The publication contract

**Files:** Create `packages/contracts/src/publication.ts`, `publication.test.ts`; modify `index.ts`, `openapi.ts`.

**Interfaces — Produces:** (all `z.strictObject`)

```ts
publishedStudySchema  // v1
  { schemaVersion: 1, title, authorName|null, introduction|null, closingWords|null,
    nodes: PublishedNode[], links: { id, from, to, type, note|null, fromAi }[],
    steps: { id, nodeId, change|null, conclusion: { text, status, established, reason|null }|null }[],
    journey: { stepId, linkIds }[], lesson: { stepId, why|null, linkIds }[] }
publishedNodeSchema   // by type; common: { id, fromAi, picture|null, position: {x,y}|null, notes: NoteDocument[] }
  question|observation|thought { text } · conclusion {} · source { source } ·
  scripture { label, edition: { abbreviation, name, attribution, noticeUrl|null }, verses: {chapter,verse,text}[]|null }
publicationChoicesSchema      { title, authorName, introduction, closingWords, privateNodeIds, journeyStepIds, lesson, includedNoteIds }
savePublicationRequestSchema  choices + expectedRevision
publishStudyRequestSchema     { expectedRevision, contentRevision, viewRevision }
unpublishStudyRequestSchema   { expectedRevision }
publicationResponseSchema     { studyId, revision, saved, published: { publicId, publishedAt }|null, publishedBefore,
                                title, authorName, introduction, closingWords, lesson,
                                steps: { id, nodeId, type, label, change, conclusion, fromAi, setting }[],
                                links: { from, to }[], notes: { id, nodeId, preview, included, mentionedNodeIds }[] }
publicationPreviewSchema      { revision, contentRevision, viewRevision, study: PublishedStudy, changes: PublicationChange[]|null }
publicationChangeSchema       { kind: 'details'|'step_added'|'step_removed'|'wording'|'link_added'|'link_changed'|'link_removed'|'note'|'lesson'|'scene', text }
publicationMutationResponseSchema { studyId, revision, published }
PUBLICATION_PREVIEW_STALE (409) · PUBLICATION_EMPTY (422) · NOT_PUBLISHED (422) · PUBLICATION_TOO_LARGE (413)
PUBLIC_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/ · MAX_PUBLISHED_BYTES = 5 * 1024 * 1024 · MAX_PUBLICATION_BODY_BYTES = 1_048_576
```

Published notes use `noteDocumentSchema` refined to refuse `scriptureReference` and `nodeMention`, so a real id can't pass.

- [ ] Tests: a note holding a mention is refused; an unknown key anywhere is refused; a step in both `journeyStepIds` and `lesson` is refused; each limit is accepted at the limit and refused one over. FAIL → write → PASS. Commit.

### Task 3: The table

**Files:** Create the migration and model; modify `test/models`, `migration-reversibility`, `schema`, `account-deletion` int-specs.

`study_publication(study_id PK, owner_id, choices jsonb, snapshot jsonb NULL, snapshot_sources jsonb NULL, public_id text NULL UNIQUE, revision int default 1, published_at NULL, first_published_at NULL, created_at, updated_at)`. FK `(owner_id, study_id) → study (owner_id, id)` cascade. CHECKs: `public_id` format; snapshot, sources, public_id and published_at all set or all null; published implies `first_published_at`. `down` refuses while rows exist, as its neighbours do (`ALLOW_STUDY_DATA_DROP=1`). `updateWithExpectedRevision` needs an `id`, so the model has its own `id uuid` primary key and `study_id` is UNIQUE.

- [ ] Model tests: create through the model; another owner's study is refused; a snapshot without a public id is refused. FAIL → write → PASS, with `migration-reversibility`, `schema`, `account-deletion`. Commit.

### Task 4: Settings and the builder

**Files:** Create `publication-material.ts` (types only here), `publication-settings.ts`, `publication-builder.ts`, `publication-changes.ts` and a `.spec.ts` for each of the last three.

**Interfaces — Produces:**

```ts
interface PublicationMaterial {
  studyTitle: string; contentRevision: number; viewRevision: number;
  nodes: MaterialNode[]; edges: MaterialEdge[]; versions: MaterialVersion[]; events: MaterialEvent[];
  positions: Map<string, XY>; pictures: Map<string, NodePicture>;
  passages: Map<string, ExportScripture>; notes: { id; nodeId; content: NoteDocument }[];
}
settledSteps(material, choices, publishedBefore): SettledStep[]   // PathStep + setting, conclusion, fromAi, label
buildPublication(material, choices, publishedBefore): { study: PublishedStudy; sources: PublicationSources }
publicationChanges(before: { study; sources }, after: { study; sources }): PublicationChange[]
type PublicationSources = { nodes: string[]; links: string[]; steps: string[] }  // real ids, by position
```

- [ ] Settings tests: null is `journey` before the first publish and `null` after; a node changed from, changed back to, or duplicated from a Private one is `private` until given a setting; one Private node makes all its steps private.
- [ ] Builder tests: local ids count shared things only; a link with one private end is absent with its note; a link recorded under step 2 whose ends are shown at step 1 appears at 2 in the journey and as soon as both ends show in the lesson; a conclusion's two steps carry their own wordings, and a third unset step's wording is nowhere; mentions become the node's published label or "another node"; reference links become text; introduction and closing words are null without lesson steps; an AI-added passage has `fromAi`; a study with no events builds. Every result parses with `publishedStudySchema`.
- [ ] Changes tests: edited text, a new link, an added note, a moved block and a changed title each give one entry of their kind; no change gives `[]`.
- [ ] FAIL → write → PASS. Commit "Build the published copy of a study".

### Task 5: The mutation allowances

**Files:** Modify `mutation.service.ts`, `study-lifecycle.ts`, `test/mutation*.int-spec.ts`.

`StudyMutationSpec` gains `allowsArchived?: boolean` (the guard then accepts active and archived, never trashed) and `writesNoEvent?: boolean` (the work must revision-check, must append no event and must not bump content; counters aren't written).

- [ ] Tests: archived passes only with the flag; trashed is 422 with it; `writesNoEvent` leaves `last_event_sequence`, `revision` and `content_revision` alone; appending an event under it throws. FAIL → write → PASS. Commit.

### Task 6: Routes

**Files:** Create the rest of `modules/publishing`, `graph-read.service.ts`; modify `thread-read.service.ts` (`pathEvents(ownerId, studyId)`), `notes.service.ts` (`liveNodeNotes(ownerId, studyId)`), `studies.service.ts` (trash calls `PublicationService.unpublishForTrash(m)`), `thread-display.ts` ("Published this study", "Updated the published study", "Unpublished this study"), `bootstrap.ts` (1 MiB signed-in parser for the publication route), `domain-errors.ts`, `all-exceptions.filter.ts`, `app.module.ts`, `openapi.ts`; tests `test/publication.int-spec.ts`, `test/public-study.int-spec.ts`, `route-inventory`, `openapi`, `log-redaction`.

GET, preview and the builder read inside one REPEATABLE READ, read-only transaction. Publish reads under the study lock and answers 409 `PUBLICATION_PREVIEW_STALE` when either named revision moved. The public read is one owner-less query on `study_publication` by `public_id`, then the study (`StudyAccessService`) and the account (`identity`) are checked through exported services.

- [ ] The leak test first: publish a study holding a distinct marker in every private place the spec names, then assert that no marker, no real id, no email and no year appears in the raw public body, nor in the preview's `study`.
- [ ] Then: preview's `study` equals the public body; edits, deletes and additions change nothing public until an update, and an update leaves out unset steps; unpublish, trash and confirmed account deletion each make the next request a 404 identical to an unknown and a malformed id; restore doesn't republish; publishing again gives a new id; a stale `contentRevision` or `viewRevision` is 409 and publishes nothing; 428, 409, idempotent replay; an archived study publishes, a trashed one is 422; unpublish works at the event and storage caps; a duplicate has no publication; other user → 404 on all five routes; the 61st request in a minute is 429 with `Retry-After`; `no-store` on the public route; logs hold neither the link id nor any marker.
- [ ] FAIL → write → PASS with the affected specs. Commit per route group.

### Task 7: The player

**Files:** Create `lib/published-view.ts`, `components/player/*`, `app/p/[publicId]/page.tsx`, tests; modify `next.config.ts` (`X-Robots-Tag: noindex, nofollow` and `Referrer-Policy: no-referrer` on `/p/:path*`), `globals.css`.

**Interfaces — Produces:**

```ts
type PublishedViewName = 'lesson' | 'journey';
views(study): PublishedViewName[];                       // lesson first, only when it has steps
stepAt(study, view, raw: string | null): number;         // clamps; anything unreadable is 0
sceneAt(study, view, index): { graph: GraphContent; positions; pictures; visible: Set<string>; shownLinkIds: Set<string> };
<PublishedPlayer study view step onMove={(view, step) => void} />   // used by the page and by Preview
```

`sceneAt` makes canvas `NodeSummary` objects with a fixed old `createdAt`, so the canvas's own `toFlowNodes`, `toFlowEdges`, `NODE_TYPES` and `EDGE_TYPES` draw them.

- [ ] Tests: only steps up to the current one are drawn; Back, Next, and the left and right arrows move, but not while a field or a link's menu has focus; the outline lists and opens every step and marks the current one; "From AI" is written on nodes and links; a passage shows its verses and translation; `?step=99`, `?step=abc`, `?view=lesson` without a lesson; a 404 and a malformed id show "This study isn't available."; a failed request offers Retry; the current step is announced.
- [ ] FAIL → write → PASS. Commit.

### Task 8: The publish screen (Shared or Private)

**Files:** Create `lib/publication.ts`, `components/publishing/*`, the route, tests; modify `study-page.tsx` (a "Publish" link, absent in the trash).

Local form state lives in `publication-draft.ts` (pure): `draftFrom(response)`, `setStep(draft, stepId, setting)` (Private and back apply to every step of the node), `shareAllNew(draft)`, `toRequest(draft, revision)`, `unsharedMentions(draft, note)`. "Preview as a reader" saves first, then shows `PublishedPlayer` with the changes listed above it and the Publish or Update button. The first publish opens a confirmation dialog.

- [ ] Tests: the pure functions; the page saves then previews; Publish sends the previewed revisions; a 409 `PUBLICATION_PREVIEW_STALE` reloads the preview and says so; confirmation states the link's reach, step count, AI count and that copies can't be recalled; Unpublish asks first; new steps say "New since you published" and "Share all new steps" shares them; a mention of an unshared node is named; the quotation reminder shows when a Source is shared; keyboard-only path through the whole flow.
- [ ] FAIL → write → PASS. Commit.

### Task 9: Rules and documents; review; merge

- [ ] ADR 0004; AGENTS.md rule 1's exception; `docs/prd/PRD.md` ("no public links", route list); privacy page text and `LAST_CHANGED`; `modules/README.md`.
- [ ] Browser check on :4100/:3100 with a made-up study: desktop, 390px, keyboard only, reduced motion, dark.
- [ ] Fresh reviewer over the whole stage; fix; review again. `pnpm check:local`, affected integration specs, `git diff --check`. PR, merge.

## Stage 2: the Lesson

### Task 10: Lesson settings on the publish screen

**Files:** Modify `publication-draft.ts`, `publish-steps.tsx`, `publish-page.tsx`, tests.

Adds the Lesson choice to each step, a "Lesson" list with Move up, Move down and drag, "Why this matters", introduction and closing words, and `outOfOrder(draft, stepId): number | null` (the journey number of a linked step that comes later in the lesson but came first in the study).

- [ ] Tests: a step made Lesson joins at its journey place among lesson steps; Move up/down reorder and keep focus on the button; dragging gives the same result; the warning reads "Linked to step 7, which came first in your study" and doesn't block; with no lesson step the screen says introduction and closing words won't be published; counts read "Lesson 10 · Journey only 31 · Private 2".
- [ ] FAIL → write → PASS. Commit.

### Task 11: The Lesson in the player

**Files:** Modify `components/player/*`, tests.

- [ ] Tests: opens on Lesson; the switch shows only with both views and keeps the node in view when it can; introduction before step 1, closing words after the last; "Why this matters" only in Lesson; the address keeps view and step.
- [ ] FAIL → write → PASS. Commit.

### Task 12: Review and merge

- [ ] As Task 9's last two steps, for both views. Then migrate the owner's development database, update the main checkout, and say what to restart.
