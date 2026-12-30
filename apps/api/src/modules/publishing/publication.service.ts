import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  MAX_PUBLICATION_STEPS,
  MAX_PUBLISHED_BYTES,
  noteNodeMentions,
  notePlainText,
  notePreview,
  PUBLIC_ID_PATTERN,
  PUBLICATION_EMPTY,
  PUBLICATION_NOT_PUBLISHED,
  PUBLICATION_PREVIEW_STALE,
  PUBLICATION_TOO_LARGE,
  type PublicationChoices,
  type PublicationMutationResponse,
  type PublicationPreview,
  type PublicationResponse,
  type PublishedStudy,
  publishedStudySchema,
  publishStudyRequestSchema,
  savePublicationRequestSchema,
  unpublishStudyRequestSchema,
} from '@bible-artisan/contracts';
import { fn, Transaction } from 'sequelize';
import {
  NotFoundError,
  PublicationError,
  RevisionConflictError,
} from '../../common/errors/domain-errors';
import type { MutationRequestInfo } from '../../common/mutation/mutation-request';
import { MutationResult, MutationService } from '../../common/mutation/mutation.service';
import type { StudyMutation } from '../../common/mutation/study-mutation';
import { requireExpectedRevision } from '../../common/revision/expected-revision';
import { parseBody } from '../../common/validation/parse-body';
import type { Database } from '../../database/database';
import { DATABASE } from '../../database/database.module';
import { StudyPublication } from '../../database/models/study-publication.model';
import { ScriptureExportService } from '../bible-content/passage/scripture-export.service';
import { GraphReadService } from '../graph/graph-read.service';
import { AccountStatusService } from '../identity/account-status.service';
import { NotesService } from '../notes/notes.service';
import { StudyAccessService } from '../study/study-access.service';
import { ThreadReadService } from '../thread/thread-read.service';
import { type BuiltPublication, buildPublication } from './publication-builder';
import { publicationChanges } from './publication-changes';
import type { PublicationMaterial } from './publication-material';
import { defaultChoices, labelOf, nodesFromAi, settledSteps } from './publication-settings';

/**
 * Thread-visible, counts only (PRD section 23, NFR-PRIV-001): never a title, a name or the link
 * id, which opens the published copy to anyone.
 */
export const PUBLICATION_EVENTS = {
  published: 'study_published',
  unpublished: 'study_unpublished',
} as const;

/** What a study with nothing saved expects first. */
const INITIAL_REVISION = 1;

const newPublicId = (): string => randomBytes(16).toString('base64url');

/** Names a copy by everything in it, so a preview and what is then published can be compared. */
const digestOf = (study: PublishedStudy): string =>
  createHash('sha256').update(JSON.stringify(study)).digest('base64url');

const publishedState = (row: StudyPublication | null): PublicationResponse['published'] =>
  row?.publicId && row.publishedAt
    ? { publicId: row.publicId, publishedAt: row.publishedAt.toISOString() }
    : null;

/**
 * Publishes a study (ADR 0004): the author's sharing choices, the preview, and the fixed public
 * copy. Owns `study_publication`.
 *
 * Every copy comes from `buildPublication`, whether it is previewed or published, and a reader is
 * only ever sent the stored copy, so nothing done to the study afterwards is public until the
 * author publishes again. The row has its own revision; the study's revisions never move.
 */
@Injectable()
export class PublicationService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly mutations: MutationService,
    private readonly access: StudyAccessService,
    private readonly graph: GraphReadService,
    private readonly thread: ThreadReadService,
    private readonly notes: NotesService,
    private readonly scripture: ScriptureExportService,
    private readonly accounts: AccountStatusService,
  ) {}

  /** `GET /studies/:studyId/publication`: the choices, and what there is to choose from. */
  get(ownerId: string, studyId: string): Promise<PublicationResponse> {
    return this.snapshot(async () => {
      const material = await this.material(ownerId, studyId);
      const row = await this.find(ownerId, studyId);
      const choices = row?.choices ?? defaultChoices(material.studyTitle);
      const publishedBefore = row?.firstPublishedAt != null;
      const fromAi = nodesFromAi(material);
      const steps = settledSteps(material, choices, publishedBefore);
      const lessonIds = new Set(
        steps.filter((step) => step.setting === 'lesson').map((step) => step.id),
      );
      const stepIds = new Set(steps.map((step) => step.id));
      const included = new Set(choices.includedNoteIds);
      return {
        studyId,
        revision: row?.revision ?? INITIAL_REVISION,
        saved: row !== null,
        published: publishedState(row),
        publishedBefore,
        title: choices.title,
        authorName: choices.authorName,
        introduction: choices.introduction,
        closingWords: choices.closingWords,
        steps: steps.map((step) => ({
          id: step.id,
          nodeId: step.node.id,
          type: step.node.type,
          label: labelOf(step.node, material, step.conclusion),
          change: step.change,
          conclusion: step.conclusion,
          fromAi: fromAi.has(step.node.id),
          setting: step.setting,
        })),
        lesson: choices.lesson.filter((step) => lessonIds.has(step.stepId)),
        // A lesson step can have become private with its family since it was saved.
        setAside: [...choices.lesson, ...choices.setAside].filter(
          ({ stepId, why }) => why !== '' && stepIds.has(stepId) && !lessonIds.has(stepId),
        ),
        links: material.edges.map((edge) => ({ from: edge.sourceNodeId, to: edge.targetNodeId })),
        notes: material.notes.map((note) => ({
          id: note.id,
          nodeId: note.nodeId,
          preview: notePreview(notePlainText(note.content)),
          included: included.has(note.id),
          mentionedNodeIds: [
            ...new Set(noteNodeMentions(note.content).map((mention) => mention.nodeId)),
          ],
        })),
      };
    });
  }

  /** `GET …/publication/preview`: what publishing the saved choices now would serve. */
  preview(ownerId: string, studyId: string): Promise<PublicationPreview> {
    return this.snapshot(async () => {
      const material = await this.material(ownerId, studyId);
      const row = await this.find(ownerId, studyId);
      const built = this.build(material, row);
      return {
        revision: row?.revision ?? INITIAL_REVISION,
        digest: digestOf(built.study),
        study: built.study,
        changes:
          row?.snapshot && row.snapshotSources
            ? publicationChanges({ study: row.snapshot, sources: row.snapshotSources }, built)
            : null,
      };
    });
  }

  /**
   * `PUT …/publication`: replaces the choices. Nothing public changes. Ids that aren't this
   * study's nodes are dropped. A Private mark goes only when the author shares a step of its node:
   * one they couldn't see when they chose (deleted, replaced by "Change to…", or restored since)
   * keeps it, so undoing that never shares it. Their "Why this matters" texts are kept the same way.
   */
  save(ownerId: string, studyId: string, mutation: MutationRequestInfo): Promise<MutationResult> {
    requireExpectedRevision(mutation.body);
    const { expectedRevision, ...choices } = parseBody(savePublicationRequestSchema, mutation.body);
    return this.mutations.execute(ownerId, mutation, {
      studyId,
      bumpsContentRevision: false,
      allowsArchived: true,
      writesNoEvent: true,
      work: async (m) => {
        const row = await this.lockedRow(m, expectedRevision);
        const nodes = await this.access.ownedNodesIncludingDeleted(m.ownerId, m.studyId, [
          ...choices.privateNodeIds,
          ...row.choices.privateNodeIds,
        ]);
        const asked = new Set(choices.privateNodeIds);
        const material = await this.material(m.ownerId, m.studyId);
        const shared = nodesShared(material, choices);
        const privateNodeIds = nodes
          .map((node) => node.id)
          .filter((id) => asked.has(id) || !shared.has(id));
        const updated = await m.updateWithExpectedRevision(StudyPublication, {
          id: row.id,
          expectedRevision,
          values: {
            choices: {
              ...choices,
              privateNodeIds,
              setAside: [...choices.setAside, ...wordsOutOfSight(material, row.choices, choices)]
                // The newest first, should a study ever have had this many.
                .slice(0, MAX_PUBLICATION_STEPS),
            },
          },
        });
        return { status: 200, body: mutationBody(updated) };
      },
    });
  }

  /**
   * `POST …/publication`: publishes the saved choices, or updates the published copy under the
   * same link. The request names the copy that was previewed by its digest, and anything else is
   * refused: a revision would miss a note's autosave, which doesn't always move one.
   */
  publish(
    ownerId: string,
    studyId: string,
    mutation: MutationRequestInfo,
  ): Promise<MutationResult> {
    requireExpectedRevision(mutation.body);
    const seen = parseBody(publishStudyRequestSchema, mutation.body);
    return this.mutations.execute(ownerId, mutation, {
      studyId,
      bumpsContentRevision: false,
      allowsArchived: true,
      work: async (m) => {
        const row = await this.lockedRow(m, seen.expectedRevision);
        const material = await this.material(m.ownerId, m.studyId);
        const { study, sources } = this.build(material, row);
        if (digestOf(study) !== seen.digest) throw new PublicationError(PUBLICATION_PREVIEW_STALE);
        if (study.steps.length === 0) throw new PublicationError(PUBLICATION_EMPTY);
        if (Buffer.byteLength(JSON.stringify(study), 'utf8') > MAX_PUBLISHED_BYTES) {
          throw new PublicationError(PUBLICATION_TOO_LARGE);
        }
        // The database clock; typed as a Date for the column, as in `changeLifecycle`.
        const now = fn('now') as unknown as Date;
        const updated = await m.updateWithExpectedRevision(StudyPublication, {
          id: row.id,
          expectedRevision: seen.expectedRevision,
          values: {
            snapshot: study,
            snapshotSources: sources,
            publicId: row.publicId ?? newPublicId(),
            publishedAt: now,
            // From now on a step with no setting is new and stays out, so write today's down.
            ...(row.firstPublishedAt === null
              ? { firstPublishedAt: now, choices: writtenDown(row.choices, material) }
              : {}),
          },
        });
        await m.appendEvent({
          eventType: PUBLICATION_EVENTS.published,
          payload: {
            update: row.publicId !== null,
            nodeCount: study.nodes.length,
            linkCount: study.links.length,
            stepCount: study.steps.length,
            lessonStepCount: study.lesson.length,
          },
        });
        return { status: 200, body: mutationBody(updated) };
      },
    });
  }

  /** `DELETE …/publication`: the link stops working at once. The choices stay. */
  unpublish(
    ownerId: string,
    studyId: string,
    mutation: MutationRequestInfo,
  ): Promise<MutationResult> {
    requireExpectedRevision(mutation.body);
    const { expectedRevision } = parseBody(unpublishStudyRequestSchema, mutation.body);
    return this.mutations.execute(ownerId, mutation, {
      studyId,
      bumpsContentRevision: false,
      allowsArchived: true,
      allowedAtCap: true,
      work: async (m) => {
        const row = await this.find(m.ownerId, m.studyId);
        if (!row?.publicId) throw new PublicationError(PUBLICATION_NOT_PUBLISHED);
        return { status: 200, body: mutationBody(await takeDown(m, row, expectedRevision)) };
      },
    });
  }

  /** Part of moving a study to the trash (`StudiesService`), in the same transaction. */
  async unpublishForTrash(m: StudyMutation): Promise<void> {
    const row = await this.find(m.ownerId, m.studyId);
    if (row?.publicId) await takeDown(m, row, row.revision);
  }

  /**
   * `GET /public/studies/:publicId`, for anyone: the stored copy and nothing else. The one read in
   * the app without an owner. An unknown, malformed, unpublished or trashed one, and a deleted
   * account's, are all the same 404.
   */
  async readPublic(publicId: string): Promise<PublishedStudy> {
    if (!PUBLIC_ID_PATTERN.test(publicId)) throw new NotFoundError();
    const row = await StudyPublication.findOne({
      where: { publicId },
      attributes: ['studyId', 'ownerId', 'snapshot'],
    });
    if (!row?.snapshot) throw new NotFoundError();
    const study = await this.access.requireOwnedStudy(row.ownerId, row.studyId);
    if (study.lifecycle === 'trashed' || !(await this.accounts.isActive(row.ownerId))) {
      throw new NotFoundError();
    }
    return publishedStudySchema.parse(row.snapshot);
  }

  /**
   * The live nodes AI added to a study, for a copy of it, whose own history can't tell. Part of
   * duplicating a study (`StudiesService`).
   */
  async nodesFromAi(ownerId: string, studyId: string): Promise<ReadonlySet<string>> {
    const { nodes } = await this.graph.liveGraph(ownerId, studyId);
    const events = await this.thread.pathEvents(ownerId, studyId);
    const copiedFromAi = await this.thread.copiedFromAi(ownerId, studyId);
    const fromAi = nodesFromAi({ nodes, events, copiedFromAi });
    return new Set(nodes.map((node) => node.id).filter((id) => fromAi.has(id)));
  }

  private find(ownerId: string, studyId: string): Promise<StudyPublication | null> {
    return StudyPublication.findOne({ where: { ownerId, studyId } });
  }

  /** The study's row under its lock, created at revision 1 by the first change. */
  private async lockedRow(m: StudyMutation, expectedRevision: number): Promise<StudyPublication> {
    const row = await this.find(m.ownerId, m.studyId);
    const revision = row?.revision ?? INITIAL_REVISION;
    if (revision !== expectedRevision) throw new RevisionConflictError(revision);
    if (row) return row;
    const study = await this.access.requireOwnedStudy(m.ownerId, m.studyId);
    return m.createChild(StudyPublication, { choices: defaultChoices(study.title) });
  }

  private build(material: PublicationMaterial, row: StudyPublication | null): BuiltPublication {
    return buildPublication(
      material,
      row?.choices ?? defaultChoices(material.studyTitle),
      row?.firstPublishedAt != null,
    );
  }

  /** Everything the study holds that could be shared. The caller's transaction makes it one moment. */
  private async material(ownerId: string, studyId: string): Promise<PublicationMaterial> {
    const study = await this.access.requireOwnedStudy(ownerId, studyId);
    const graph = await this.graph.liveGraph(ownerId, studyId);
    const events = await this.thread.pathEvents(ownerId, studyId);
    const notes = await this.notes.liveNodeNotes(
      ownerId,
      studyId,
      graph.nodes.map((node) => node.id),
    );
    const passages = await this.scripture.passages(
      graph.nodes.flatMap((node) => node.referenceId ?? []),
    );
    return {
      ...graph,
      studyTitle: study.title,
      events,
      copiedFromAi: await this.thread.copiedFromAi(ownerId, studyId),
      notes,
      passages: new Map(passages.map((passage) => [passage.referenceId, passage])),
    };
  }

  /** Runs `read` in one REPEATABLE READ, read-only transaction. */
  private snapshot<T>(read: () => Promise<T>): Promise<T> {
    return this.db.transaction(
      { isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ },
      async () => {
        await this.db.query('SET TRANSACTION READ ONLY');
        return read();
      },
    );
  }
}

/** The nodes with a step that `choices` shares by name. */
function nodesShared(material: PublicationMaterial, choices: PublicationChoices): Set<string> {
  const steps = settledSteps(material, { ...choices, privateNodeIds: [] }, true);
  return new Set(steps.filter((step) => step.setting !== null).map((step) => step.node.id));
}

/**
 * The "Why this matters" texts in `saved` for steps the author couldn't see when making `choices`,
 * because their node is deleted or was replaced: that can still be undone.
 */
function wordsOutOfSight(
  material: PublicationMaterial,
  saved: PublicationChoices,
  choices: PublicationChoices,
): PublicationChoices['setAside'] {
  const seen = new Set([
    ...settledSteps(material, choices, true).map((step) => step.id),
    ...choices.lesson.map((step) => step.stepId),
    ...choices.setAside.map((step) => step.stepId),
  ]);
  return [...saved.lesson, ...saved.setAside].filter(
    ({ stepId, why }) => why !== '' && !seen.has(stepId),
  );
}

/** The choices with every step's setting written out, as the first publish leaves them. */
function writtenDown(
  choices: PublicationChoices,
  material: PublicationMaterial,
): PublicationChoices {
  const steps = settledSteps(material, choices, false);
  const isPrivate = steps.filter((step) => step.setting === 'private').map((step) => step.node.id);
  return {
    ...choices,
    privateNodeIds: [...new Set([...choices.privateNodeIds, ...isPrivate])],
    journeyStepIds: steps.filter((step) => step.setting === 'journey').map((step) => step.id),
  };
}

async function takeDown(
  m: StudyMutation,
  row: StudyPublication,
  expectedRevision: number,
): Promise<StudyPublication> {
  const updated = await m.updateWithExpectedRevision(StudyPublication, {
    id: row.id,
    expectedRevision,
    values: { snapshot: null, snapshotSources: null, publicId: null, publishedAt: null },
  });
  await m.appendEvent({ eventType: PUBLICATION_EVENTS.unpublished });
  return updated;
}

function mutationBody(row: StudyPublication): PublicationMutationResponse {
  return { studyId: row.studyId, revision: row.revision, published: publishedState(row) };
}
