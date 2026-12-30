import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  type AcceptDraftsResponse,
  AI_DISABLED_FOR_STUDY,
  AI_DRAFT_NEEDS_NODE,
  AI_SUGGESTION_EXPIRED,
  AI_SUGGESTION_NOT_PROPOSED,
  decideDraftsRequestSchema,
  type DismissDraftsResponse,
  type DraftEnd,
  type DraftLink,
  type DraftListResponse,
  type DraftNode,
  type DraftNodeType,
  type EdgeType,
  isSymmetricEdgeType,
  MAX_OPEN_DRAFTS,
  requiresQuestionTarget,
} from '@bible-artisan/contracts';
import { fn, literal, Op, type Transaction } from 'sequelize';
import {
  AiRuleError,
  NotFoundError,
  ReferenceInvalidError,
  RevisionConflictError,
  RevisionMissingError,
} from '../../common/errors/domain-errors';
import type { MutationRequestInfo } from '../../common/mutation/mutation-request';
import { MutationResult, MutationService } from '../../common/mutation/mutation.service';
import type { StudyMutation } from '../../common/mutation/study-mutation';
import { parseBody } from '../../common/validation/parse-body';
import type { Database } from '../../database/database';
import { DATABASE } from '../../database/database.module';
import { AiSuggestion } from '../../database/models/ai-suggestion.model';
import type { Study } from '../../database/models/study.model';
import { ReferenceService } from '../bible-content/reference/reference.service';
import { connectNodes, EdgesService } from '../graph/edges.service';
import { NodesService } from '../graph/nodes.service';
import { ClaudeConnectionService } from '../identity/claude-connection.service';
import { StudyAccessService } from '../study/study-access.service';
import { assertLifecycleAllows } from '../study/study-lifecycle';
import { AiAccessService } from './ai-access.service';
import { AI_SUGGESTION_EVENTS } from './ai-suggestions.service';

const CAPABILITIES = ['chat_nodes', 'chat_links'] as const;
/** Who drafted it: the chat's own model is not known to us. */
const DRAFTED_BY = 'claude-chat';
const DRAFT_VERSION = 'chat-drafts-1';

/** One node Claude asks to draft. `key` is its own name for it, so links in the batch can use it. */
export interface NodeToDraft {
  key: string;
  type: DraftNodeType;
  /** A passage's reference as typed ("Isaiah 6:9-10"), or the question or thought itself. */
  text: string;
  reason: string;
}

/** One link Claude asks to draft. An end is a key of the batch, a node's id or a draft's id. */
export interface LinkToDraft {
  from: string;
  to: string;
  type: EdgeType;
  reason: string;
}

/** What became of one thing Claude asked for, so it can link to it or correct itself. */
export type DraftOutcome =
  | { status: 'drafted' | 'already_drafted'; draftId: string }
  | { status: 'already_in_study'; nodeId: string | null }
  | { status: 'not_drafted'; problem: string };

export interface DraftReport {
  nodes: ({ key: string } & DraftOutcome)[];
  links: ({ from: string; to: string } & DraftOutcome)[];
}

const DISMISSED = 'The user dismissed this before. Do not draft it again.';
const FULL = `The study already has ${MAX_OPEN_DRAFTS} open drafts. The user has to add or dismiss some first.`;

type EndIds = { nodeId: string | null; suggestionId: string | null };

/**
 * Drafts from the user's chat with Claude (ADR 0003): passages, questions, thoughts and links that
 * Claude records over MCP while they talk. They live in `ai_suggestion`, outside the canonical
 * graph, so AGENTS.md rule 7 holds as for every other suggestion: only the user's own accept, with
 * their session, puts one in the study, and nothing here changes a node's status or a conclusion.
 *
 * - `record` / `withdraw` are Claude's side. They change no study content, so they write no
 *   StudyEvent and leave the study's revisions alone, like the AI jobs' own suggestions. They
 *   hold the study lock, so they queue behind an accept.
 * - `accept` / `dismiss` are the user's side: one study mutation for the whole group (receipt,
 *   lock, lifecycle guard, a revision check and an event per draft, all or nothing).
 */
@Injectable()
export class ChatDraftsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly mutations: MutationService,
    private readonly access: StudyAccessService,
    private readonly aiAccess: AiAccessService,
    private readonly nodes: NodesService,
    private readonly edges: EdgesService,
    private readonly references: ReferenceService,
    private readonly claude: ClaudeConnectionService,
  ) {}

  /** `GET /studies/:id/ai/drafts`. */
  async list(ownerId: string, studyId: string): Promise<DraftListResponse> {
    const study = await this.access.requireOwnedStudy(ownerId, studyId);
    const [connection, items] = await Promise.all([
      this.claude.find(ownerId),
      this.openDrafts(ownerId, study.id),
    ]);
    return { connected: connection !== null, items };
  }

  /**
   * The open drafts, oldest first. A link whose node was deleted, or whose drafted node was
   * dismissed, can no longer be added and is left out; one whose drafted node was added since
   * joins that node.
   */
  async openDrafts(ownerId: string, studyId: string): Promise<(DraftNode | DraftLink)[]> {
    const rows = await AiSuggestion.findAll({
      where: { ownerId, studyId, capability: [...CAPABILITIES], status: 'proposed' },
      order: [
        ['createdAt', 'ASC'],
        ['id', 'ASC'],
      ],
    });
    const links = rows.filter((row) => row.capability === 'chat_links');
    const open = new Set(rows.filter((r) => r.capability === 'chat_nodes').map((r) => r.id));
    const added = await this.addedNodes(ownerId, studyId, links);
    const named = links.flatMap((row) => [row.sourceNodeId, row.targetNodeId]);
    const live = await this.nodes.liveRevisions(ownerId, studyId, [
      ...named.filter((id) => id !== null),
      ...added.values(),
    ]);
    const end = (nodeId: string | null, suggestionId: string | null): DraftEnd | null => {
      if (suggestionId !== null && open.has(suggestionId))
        return { kind: 'draft', id: suggestionId };
      const id = nodeId ?? added.get(suggestionId ?? '');
      return id !== undefined && live.has(id) ? { kind: 'node', id } : null;
    };
    return rows.flatMap((row): (DraftNode | DraftLink)[] => {
      const common = {
        id: row.id,
        revision: row.revision,
        reason: row.proposalJson.rationale,
        createdAt: row.createdAt.toISOString(),
      };
      if (row.capability === 'chat_nodes') {
        const { reference, text } = row.proposalJson;
        return [
          {
            ...common,
            kind: 'node',
            type: required(row.nodeType),
            label: reference?.label ?? text ?? '',
            referenceId: reference?.referenceId ?? null,
          },
        ];
      }
      const source = end(row.sourceNodeId, row.sourceSuggestionId);
      const target = end(row.targetNodeId, row.targetSuggestionId);
      if (!source || !target || source.id === target.id) return [];
      return [{ ...common, kind: 'link', type: required(row.edgeType), source, target }];
    });
  }

  /**
   * Records what Claude drew from the conversation. Never fails for one bad entry: each answers
   * for itself, so the rest of the batch still reaches the user. A passage must resolve to exactly
   * one range of the study's own translation (AGENTS.md rule 8: never repaired to a nearby verse).
   * What the study or its drafts already hold is reported, not repeated, and what the user
   * dismissed stays dismissed.
   */
  async record(
    ownerId: string,
    studyId: string,
    batch: { nodes: NodeToDraft[]; links: LinkToDraft[] },
  ): Promise<DraftReport> {
    const seen = await this.access.requireOwnedStudy(ownerId, studyId);
    await this.assertOpenTo(ownerId, seen);
    // Resolved before the lock: a reference is a shared row of its own, not part of the study.
    const passages = await this.resolvePassages(ownerId, seen, batch.nodes);

    return this.db.transaction(async (transaction) => {
      const study = await this.access.requireOwnedStudy(ownerId, studyId, {
        transaction,
        lock: true,
      });
      await this.assertOpenTo(ownerId, study);
      const scope = { ownerId, studyId: study.id };
      const summaries = await this.nodes.liveSummaries(ownerId, study.id);
      const live = new Map(summaries.map((node) => [node.id, node]));
      const earlier = await AiSuggestion.findAll({
        where: { ...scope, capability: [...CAPABILITIES] },
        order: [['createdAt', 'ASC']],
      });
      const byId = new Map(earlier.map((row) => [row.id, row]));
      let room = MAX_OPEN_DRAFTS - earlier.filter((row) => row.status === 'proposed').length;
      // A batch keeps the order Claude sent it in: one millisecond apart, never the same instant.
      let createdAt = Date.now();
      const store = async (
        values: Pick<AiSuggestion, 'capability' | 'proposalJson' | 'signature'> &
          Partial<AiSuggestion>,
      ): Promise<AiSuggestion> => {
        const row = await AiSuggestion.create(
          {
            ...scope,
            jobId: null,
            basisContentRevision: study.contentRevision,
            dependencyVersions: {},
            modelId: DRAFTED_BY,
            promptVersion: DRAFT_VERSION,
            createdAt: new Date(createdAt),
            ...values,
          },
          { transaction },
        );
        createdAt += 1;
        room -= 1;
        byId.set(row.id, row);
        return row;
      };

      const report: DraftReport = { nodes: [], links: [] };
      const ends = new Map<string, EndIds>();
      for (const node of batch.nodes) {
        const outcome = await (async (): Promise<DraftOutcome> => {
          const passage = passages.get(node.key);
          if (passage && 'problem' in passage) return { status: 'not_drafted', ...passage };
          if (passage) {
            const held = summaries.find(
              (n) => n.referenceId === passage.referenceId && n.canonicalNodeId === null,
            );
            if (held) return { status: 'already_in_study', nodeId: held.id };
          }
          const signature = signatureOf(
            node.type,
            passage?.referenceId ?? node.text.toLowerCase().replace(/\s+/g, ' '),
          );
          const same = [...byId.values()].filter((row) => row.signature === signature);
          const added = same.find((row) => live.has(row.acceptedNodeId ?? ''));
          if (added) return { status: 'already_in_study', nodeId: added.acceptedNodeId };
          const open = same.find((row) => row.status === 'proposed');
          if (open) return { status: 'already_drafted', draftId: open.id };
          if (same.some((row) => row.status === 'rejected')) {
            return { status: 'not_drafted', problem: DISMISSED };
          }
          if (room <= 0) return { status: 'not_drafted', problem: FULL };
          const row = await store({
            capability: 'chat_nodes',
            nodeType: node.type,
            proposalJson: {
              rationale: node.reason,
              evidence: [],
              ...(passage ? { reference: passage } : { text: node.text }),
            },
            signature,
          });
          return { status: 'drafted', draftId: row.id };
        })();
        report.nodes.push({ key: node.key, ...outcome });
        if (outcome.status === 'already_in_study') {
          ends.set(node.key, { nodeId: outcome.nodeId, suggestionId: null });
        } else if (outcome.status !== 'not_drafted') {
          ends.set(node.key, { nodeId: null, suggestionId: outcome.draftId });
        }
      }

      /** A key of this batch, a live node's id, or a draft's id (its node once it was added). */
      const endOf = (name: string): EndIds | null => {
        const known = ends.get(name);
        if (known) return known;
        const id = name.toLowerCase();
        if (live.has(id)) return { nodeId: id, suggestionId: null };
        const draft = byId.get(id);
        if (draft?.capability !== 'chat_nodes') return null;
        if (draft.status === 'proposed') return { nodeId: null, suggestionId: id };
        return live.has(draft.acceptedNodeId ?? '')
          ? { nodeId: draft.acceptedNodeId, suggestionId: null }
          : null;
      };
      /** An earlier draft's end as it stands now, so adding a node does not make its links new. */
      const placeOf = (end: EndIds): string =>
        end.nodeId ?? byId.get(end.suggestionId ?? '')?.acceptedNodeId ?? end.suggestionId ?? '';
      const linkKey = (type: EdgeType, from: string, to: string): string =>
        [type, ...(isSymmetricEdgeType(type) ? [from, to].sort() : [from, to])].join('|');

      for (const link of batch.links) {
        const outcome = await (async (): Promise<DraftOutcome> => {
          const from = endOf(link.from);
          const to = endOf(link.to);
          if (!from || !to) {
            const missing = from ? link.to : link.from;
            return {
              status: 'not_drafted',
              problem: `"${missing}" is not a key drafted in this call, a node of the study or an open draft.`,
            };
          }
          const [source, target] = [placeOf(from), placeOf(to)];
          if (source === target) {
            return { status: 'not_drafted', problem: 'A link needs two different nodes.' };
          }
          const targetType = live.get(target)?.type ?? byId.get(target)?.nodeType;
          if (requiresQuestionTarget(link.type) && targetType !== 'question') {
            return {
              status: 'not_drafted',
              problem: `"${link.type}" has to point to a question.`,
            };
          }
          if (from.nodeId !== null && to.nodeId !== null) {
            const [a, b] =
              isSymmetricEdgeType(link.type) && source > target
                ? [target, source]
                : [source, target];
            const held = await this.edges.liveEdgeKeys(ownerId, study.id, [a, b]);
            if (held.has(`${a}:${b}:${link.type}`)) {
              return { status: 'already_in_study', nodeId: null };
            }
          }
          const key = linkKey(link.type, source, target);
          const same = [...byId.values()].filter(
            (row) =>
              row.capability === 'chat_links' &&
              linkKey(
                required(row.edgeType),
                placeOf({ nodeId: row.sourceNodeId, suggestionId: row.sourceSuggestionId }),
                placeOf({ nodeId: row.targetNodeId, suggestionId: row.targetSuggestionId }),
              ) === key,
          );
          const open = same.find((row) => row.status === 'proposed');
          if (open) return { status: 'already_drafted', draftId: open.id };
          if (same.some((row) => row.status === 'rejected')) {
            return { status: 'not_drafted', problem: DISMISSED };
          }
          if (room <= 0) return { status: 'not_drafted', problem: FULL };
          const row = await store({
            capability: 'chat_links',
            edgeType: link.type,
            sourceNodeId: from.nodeId,
            sourceSuggestionId: from.suggestionId,
            targetNodeId: to.nodeId,
            targetSuggestionId: to.suggestionId,
            proposalJson: { rationale: link.reason, evidence: [] },
            signature: signatureOf('link', key),
          });
          return { status: 'drafted', draftId: row.id };
        })();
        report.links.push({ from: link.from, to: link.to, ...outcome });
      }
      return report;
    });
  }

  /** Claude takes back open drafts it got wrong, with the links that name them. */
  async withdraw(ownerId: string, studyId: string, draftIds: string[]): Promise<number> {
    return this.db.transaction(async (transaction) => {
      const study = await this.access.requireOwnedStudy(ownerId, studyId, {
        transaction,
        lock: true,
      });
      await this.assertOpenTo(ownerId, study);
      const [count] = await AiSuggestion.update(
        { status: 'expired', revision: literal('revision + 1') },
        {
          where: {
            ownerId,
            studyId: study.id,
            id: draftIds,
            capability: [...CAPABILITIES],
            status: 'proposed',
          },
          transaction,
        },
      );
      await this.expireLinksTo(ownerId, study.id, draftIds, transaction);
      return count;
    });
  }

  /**
   * `POST /studies/:id/ai/drafts/accept`. Under the study lock: every draft is this study's (404),
   * still open (422) and at its revision (409), and one added before is answered as `existing`.
   * Then nodes first, so a link in the group finds the nodes its drafts became. A link to a draft
   * that is not in the study is 422 `AI_DRAFT_NEEDS_NODE`; one to a node deleted since is 422
   * `AI_SUGGESTION_EXPIRED`. Why Claude drew a link becomes the link's note.
   */
  accept(ownerId: string, studyId: string, mutation: MutationRequestInfo): Promise<MutationResult> {
    const wanted = parseDecision(mutation.body);
    return this.mutations.execute(ownerId, mutation, {
      studyId,
      bumpsContentRevision: false,
      work: async (m) => {
        const drafts = await this.decided(m, wanted, 'accepted');
        const accepted: AcceptDraftsResponse['accepted'] = [];
        let lastEventSequence: string | null = null;
        if (drafts.every((draft) => draft.status === 'accepted')) m.unchanged();

        const inOrder = [
          ...drafts.filter((draft) => draft.capability === 'chat_nodes'),
          ...drafts.filter((draft) => draft.capability === 'chat_links'),
        ];
        for (const draft of inOrder) {
          if (draft.status === 'accepted') {
            accepted.push({
              draftId: draft.id,
              outcome: 'existing',
              nodeId: draft.acceptedNodeId,
              edgeId: draft.acceptedEdgeId,
            });
            continue;
          }
          const added =
            draft.capability === 'chat_nodes'
              ? await this.addNode(m, draft)
              : await this.addLink(m, draft);
          await m.updateWithExpectedRevision(AiSuggestion, {
            id: draft.id,
            expectedRevision: draft.revision,
            values: {
              status: 'accepted',
              decidedAt: fn('now'),
              decidedBy: m.ownerId,
              acceptedNodeId: added.nodeId,
              acceptedEdgeId: added.edge?.id ?? null,
            },
          });
          const event = await m.appendEvent({
            eventType: AI_SUGGESTION_EVENTS.accepted,
            payload: {
              suggestionId: draft.id,
              capability: draft.capability,
              outcome: added.outcome,
              ...(added.edge
                ? {
                    edgeId: added.edge.id,
                    sourceNodeId: added.edge.sourceNodeId,
                    targetNodeId: added.edge.targetNodeId,
                    edgeType: added.edge.type,
                  }
                : { nodeId: added.nodeId }),
            },
            nodeId: added.edge?.targetNodeId ?? added.nodeId,
            fromNodeId: added.edge?.sourceNodeId ?? null,
          });
          lastEventSequence = event.sequence;
          accepted.push({
            draftId: draft.id,
            outcome: added.outcome,
            nodeId: added.nodeId,
            edgeId: added.edge?.id ?? null,
          });
        }
        const response: AcceptDraftsResponse = { accepted, lastEventSequence };
        return { status: 200, body: response };
      },
    });
  }

  /**
   * `POST /studies/:id/ai/drafts/dismiss`: same checks as `accept`; one already dismissed or taken
   * back is passed over. The links that name a dismissed node go with it.
   */
  dismiss(
    ownerId: string,
    studyId: string,
    mutation: MutationRequestInfo,
  ): Promise<MutationResult> {
    const wanted = parseDecision(mutation.body);
    return this.mutations.execute(ownerId, mutation, {
      studyId,
      bumpsContentRevision: false,
      work: async (m) => {
        const drafts = await this.decided(m, wanted, 'rejected');
        const open = drafts.filter((draft) => draft.status === 'proposed');
        if (open.length === 0) m.unchanged();
        let lastEventSequence: string | null = null;
        for (const draft of open) {
          await m.updateWithExpectedRevision(AiSuggestion, {
            id: draft.id,
            expectedRevision: draft.revision,
            values: { status: 'rejected', decidedAt: fn('now'), decidedBy: m.ownerId },
          });
          const event = await m.appendEvent({
            eventType: AI_SUGGESTION_EVENTS.rejected,
            payload: { suggestionId: draft.id, capability: draft.capability },
          });
          lastEventSequence = event.sequence;
        }
        if (open.length > 0) {
          const ids = open.map((draft) => draft.id);
          await this.expireLinksTo(m.ownerId, m.studyId, ids, m.transaction);
        }
        const response: DismissDraftsResponse = {
          dismissed: drafts.map((draft) => draft.id),
          lastEventSequence,
        };
        return { status: 200, body: response };
      },
    });
  }

  /** The drafts a decision names, each still open at the revision the user saw. */
  private async decided(
    m: StudyMutation,
    wanted: ReadonlyMap<string, number>,
    decision: 'accepted' | 'rejected',
  ): Promise<AiSuggestion[]> {
    const drafts = await AiSuggestion.findAll({
      where: {
        id: [...wanted.keys()],
        studyId: m.studyId,
        ownerId: m.ownerId,
        capability: [...CAPABILITIES],
      },
      order: [
        ['createdAt', 'ASC'],
        ['id', 'ASC'],
      ],
    });
    if (drafts.length !== wanted.size) throw new NotFoundError();
    for (const draft of drafts) {
      // Decided the same way before, or gone when it was to go: nothing is left to do.
      if (draft.status === decision) continue;
      if (decision === 'rejected' && draft.status === 'expired') continue;
      if (draft.status !== 'proposed') throw new AiRuleError(AI_SUGGESTION_NOT_PROPOSED);
      if (draft.revision !== wanted.get(draft.id)) throw new RevisionConflictError(draft.revision);
    }
    return drafts;
  }

  private async addNode(m: StudyMutation, draft: AiSuggestion) {
    const type = required(draft.nodeType);
    const { reference, text } = draft.proposalJson;
    const added = await this.nodes.addFromAiProposal(
      m,
      type === 'scripture'
        ? { type, referenceId: required(reference ?? null).referenceId }
        : { type, text: required(text ?? null) },
    );
    return { ...added, edge: null };
  }

  private async addLink(m: StudyMutation, draft: AiSuggestion) {
    // Read now: a drafted node of this same group was added a moment ago.
    const added = await this.addedNodes(m.ownerId, m.studyId, [draft]);
    const end = (nodeId: string | null, suggestionId: string | null): string => {
      const id = nodeId ?? added.get(suggestionId ?? '');
      if (id === undefined) throw new AiRuleError(AI_DRAFT_NEEDS_NODE);
      return id;
    };
    const sourceNodeId = end(draft.sourceNodeId, draft.sourceSuggestionId);
    const targetNodeId = end(draft.targetNodeId, draft.targetSuggestionId);
    if (sourceNodeId === targetNodeId) throw new AiRuleError(AI_SUGGESTION_EXPIRED);
    try {
      const { outcome, edge } = await connectNodes(m, {
        sourceNodeId,
        targetNodeId,
        type: required(draft.edgeType),
        note: draft.proposalJson.rationale,
        fromSuggestion: { suggestionId: draft.id, acceptedBy: m.ownerId },
      });
      return { outcome, edge, nodeId: null };
    } catch (error) {
      if (error instanceof NotFoundError) throw new AiRuleError(AI_SUGGESTION_EXPIRED);
      throw error;
    }
  }

  /** The nodes that the drafts these links name became, by draft id. */
  private async addedNodes(
    ownerId: string,
    studyId: string,
    links: readonly AiSuggestion[],
  ): Promise<Map<string, string>> {
    const ids = links
      .flatMap((link) => [link.sourceSuggestionId, link.targetSuggestionId])
      .filter((id) => id !== null);
    if (ids.length === 0) return new Map();
    const rows = await AiSuggestion.findAll({
      where: { id: ids, ownerId, studyId, status: 'accepted' },
      attributes: ['id', 'acceptedNodeId'],
    });
    return new Map(rows.map((row) => [row.id, required(row.acceptedNodeId)]));
  }

  private async expireLinksTo(
    ownerId: string,
    studyId: string,
    draftIds: string[],
    transaction: Transaction,
  ): Promise<void> {
    await AiSuggestion.update(
      { status: 'expired', revision: literal('revision + 1') },
      {
        where: {
          ownerId,
          studyId,
          status: 'proposed',
          [Op.or]: [{ sourceSuggestionId: draftIds }, { targetSuggestionId: draftIds }],
        },
        transaction,
      },
    );
  }

  /** Drafting needs an active study (422) with its AI switch on (422). */
  private async assertOpenTo(ownerId: string, study: Study): Promise<void> {
    assertLifecycleAllows(study.lifecycle, undefined);
    if (!(await this.aiAccess.studySwitch(ownerId, study.id)).aiEnabled) {
      throw new AiRuleError(AI_DISABLED_FOR_STUDY);
    }
  }

  /** Each passage of the batch against the study's own translation, by key. */
  private async resolvePassages(
    ownerId: string,
    study: Study,
    nodes: readonly NodeToDraft[],
  ): Promise<
    Map<string, { referenceId: string; editionId: string; label: string } | { problem: string }>
  > {
    const found = new Map<
      string,
      { referenceId: string; editionId: string; label: string } | { problem: string }
    >();
    const passages = nodes.filter((node) => node.type === 'scripture');
    if (passages.length === 0) return found;
    const editionId = await this.editionOf(ownerId, study);
    for (const { key, text } of passages) {
      found.set(key, await this.resolvePassage(editionId, text));
    }
    return found;
  }

  /** The translation a study reads: its starting passage's, else its first passage's, else ours. */
  async editionOf(ownerId: string, study: Study): Promise<string | null> {
    const held = (await this.nodes.liveSummaries(ownerId, study.id)).flatMap((node) =>
      node.referenceId ? [node.referenceId] : [],
    );
    const ids = [...(study.startingReferenceId ? [study.startingReferenceId] : []), ...held];
    const references = await this.references.storedReferences(ids);
    const first = ids.find((id) => references.has(id));
    return (
      (first && references.get(first)?.editionId) ?? (await this.references.defaultEditionId())
    );
  }

  /** One reference as typed, or why it names no single passage. Never the nearest one. */
  async resolvePassage(
    editionId: string | null,
    input: string,
  ): Promise<{ referenceId: string; editionId: string; label: string } | { problem: string }> {
    if (editionId === null) return { problem: 'No Bible translation is installed.' };
    try {
      const resolved = await this.references.resolve(editionId, input);
      if (resolved.outcome === 'resolved') {
        const { id, label } = resolved.reference;
        return { referenceId: id, editionId, label };
      }
      return {
        problem:
          resolved.outcome === 'ambiguous'
            ? 'That could mean more than one book. Write the book name in full.'
            : 'That is not a Bible reference. Write it like "Isaiah 6:9-10".',
      };
    } catch (error) {
      if (error instanceof ReferenceInvalidError) {
        return { problem: 'That passage does not exist in the translation of this study.' };
      }
      throw error;
    }
  }
}

/** The group's drafts by id. A missing `expectedRevision` is 428, as in every mutation. */
function parseDecision(body: unknown): Map<string, number> {
  const drafts = (body as { drafts?: unknown } | null)?.drafts;
  if (
    Array.isArray(drafts) &&
    drafts.some((d: { expectedRevision?: unknown } | null) => d && d.expectedRevision == null)
  ) {
    throw new RevisionMissingError();
  }
  const parsed = parseBody(decideDraftsRequestSchema, body);
  return new Map(parsed.drafts.map((draft) => [draft.id.toLowerCase(), draft.expectedRevision]));
}

function required<T>(value: T | null): T {
  if (value === null) throw new Error('ChatDrafts: a draft is missing a required column');
  return value;
}

function signatureOf(kind: string, key: string): string {
  return createHash('sha256').update(`chat|${kind}|${key}`).digest('hex');
}
