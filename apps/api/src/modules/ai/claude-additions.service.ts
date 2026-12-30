import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  AI_DISABLED_FOR_STUDY,
  type ClaudeNodeType,
  type EdgeType,
  isSymmetricEdgeType,
  requiresQuestionTarget,
} from '@bible-artisan/contracts';
import { fn } from 'sequelize';
import { AiRuleError, ReferenceInvalidError } from '../../common/errors/domain-errors';
import { MutationService } from '../../common/mutation/mutation.service';
import type { StudyMutation } from '../../common/mutation/study-mutation';
import { AiSuggestion } from '../../database/models/ai-suggestion.model';
import type { Study } from '../../database/models/study.model';
import { ReferenceService } from '../bible-content/reference/reference.service';
import { connectNodes, EdgesService } from '../graph/edges.service';
import { NodesService } from '../graph/nodes.service';
import { StudyAccessService } from '../study/study-access.service';
import { AiAccessService } from './ai-access.service';
import { AI_SUGGESTION_EVENTS } from './ai-suggestions.service';

/** Who wrote it: the chat's own model is not known to us. */
const WRITTEN_BY = 'claude-chat';
const VERSION = 'claude-additions-1';

/** One node Claude adds. `key` is its own name for it, so links in the batch can use it. */
export interface NodeToAdd {
  key: string;
  type: ClaudeNodeType;
  /** A passage's reference as typed ("Isaiah 6:9-10"), or the question or thought itself. */
  text: string;
  reason: string;
}

/** One link Claude adds. An end is a key of the batch or a node's id. */
export interface LinkToAdd {
  from: string;
  to: string;
  type: EdgeType;
  reason: string;
}

type NotAdded = { status: 'not_added'; problem: string };
/** What became of one thing Claude sent, so it can link to it or correct itself. */
export type NodeOutcome = { status: 'added' | 'already_in_study'; nodeId: string } | NotAdded;
export type LinkOutcome = { status: 'added' | 'already_in_study' } | NotAdded;

export interface AdditionReport extends Record<string, unknown> {
  nodes: ({ key: string } & NodeOutcome)[];
  links: ({ from: string; to: string } & LinkOutcome)[];
}

type Passage = { referenceId: string; editionId: string; label: string };

const REMOVED =
  'The user removed or replaced this before. Do not add it again. read_study shows what is there now.';

/**
 * What the user's own Claude adds to a study while they talk (ADR 0003): passages, questions,
 * thoughts and links, straight into the graph. The owner chose this over approving each one
 * (AGENTS.md rule 7's exception). It only ever adds: nothing here changes or removes a node, a
 * status or a conclusion.
 *
 * Each addition keeps an `ai_suggestion` row (`chat_nodes`, `chat_links`), accepted as it is
 * written: it holds why Claude added it, and is how what the user removes stays removed.
 */
@Injectable()
export class ClaudeAdditionsService {
  constructor(
    private readonly mutations: MutationService,
    private readonly access: StudyAccessService,
    private readonly aiAccess: AiAccessService,
    private readonly nodes: NodesService,
    private readonly edges: EdgesService,
    private readonly references: ReferenceService,
  ) {}

  /**
   * One study mutation for the whole batch: the study lock, the lifecycle guard, the caps, and
   * every node and link with its events, or none of them. An entry that cannot be added answers for
   * itself, so the rest still goes in. A passage must resolve to exactly one range of the study's
   * own translation (AGENTS.md rule 8: never repaired to a nearby verse).
   *
   * There is no `expectedRevision` to send, as nothing that exists is changed. Nor is there an
   * Idempotency-Key: what the study already holds is reported and not repeated, so sending a batch
   * again adds nothing.
   */
  async add(
    ownerId: string,
    studyId: string,
    batch: { nodes: NodeToAdd[]; links: LinkToAdd[] },
    correlationId?: string,
  ): Promise<AdditionReport> {
    const study = await this.access.requireOwnedStudy(ownerId, studyId);
    // Resolved before the lock: a reference is a shared row of its own, not part of the study.
    const passages = await this.resolvePassages(ownerId, study, batch.nodes);
    const { body } = await this.mutations.execute(
      ownerId,
      {
        idempotencyKey: null,
        method: 'POST',
        route: '/v1/mcp',
        params: {},
        body: null,
        correlationId,
      },
      {
        studyId: study.id,
        bumpsContentRevision: false,
        work: async (m) => {
          // Under the lock: the user may have turned AI off a moment ago.
          if (!(await this.aiAccess.studySwitch(m.ownerId, m.studyId)).aiEnabled) {
            throw new AiRuleError(AI_DISABLED_FOR_STUDY);
          }
          const report = await this.addBatch(m, batch, passages);
          if (![...report.nodes, ...report.links].some((entry) => entry.status === 'added')) {
            m.unchanged();
          }
          return { status: 200, body: report };
        },
      },
    );
    return body as AdditionReport;
  }

  private async addBatch(
    m: StudyMutation,
    batch: { nodes: NodeToAdd[]; links: LinkToAdd[] },
    passages: readonly (Passage | { problem: string } | null)[],
  ): Promise<AdditionReport> {
    const summaries = await this.nodes.liveSummaries(m.ownerId, m.studyId);
    /** The type of every live node, by id. */
    const live = new Map<string, string>(summaries.map((node) => [node.id, node.type]));
    /** Passages and earlier additions by what they say, so nothing is added twice. */
    const passageNodes = new Map(
      summaries.flatMap((node) =>
        node.referenceId && node.canonicalNodeId === null ? [[node.referenceId, node.id]] : [],
      ),
    );
    const earlier = new Map<string, { nodeId: string | null }[]>();
    const rows = await AiSuggestion.findAll({
      where: {
        ownerId: m.ownerId,
        studyId: m.studyId,
        capability: ['chat_nodes', 'chat_links'],
        // The user added it and may have removed it since, or dismissed it when it was a draft.
        status: ['accepted', 'rejected'],
      },
      attributes: [
        'id',
        'capability',
        'signature',
        'acceptedNodeId',
        'edgeType',
        'sourceNodeId',
        'targetNodeId',
        'sourceSuggestionId',
        'targetSuggestionId',
      ],
    });
    const nodeOf = new Map(rows.map((row) => [row.id, row.acceptedNodeId]));
    for (const row of rows) {
      // A link from when Claude drafted was signed by the drafts at its ends: by their nodes now.
      const source = row.sourceNodeId ?? nodeOf.get(row.sourceSuggestionId ?? '');
      const target = row.targetNodeId ?? nodeOf.get(row.targetSuggestionId ?? '');
      const signature =
        row.edgeType && source && target
          ? linkSignature(row.edgeType, source, target)
          : row.signature;
      const same = earlier.get(signature) ?? [];
      earlier.set(signature, [...same, { nodeId: row.acceptedNodeId }]);
    }

    const report: AdditionReport = { nodes: [], links: [] };
    const keys = new Map<string, string>();
    for (const [index, node] of batch.nodes.entries()) {
      const outcome = await (async (): Promise<NodeOutcome> => {
        if (report.nodes.some(({ key }) => key === node.key)) {
          return { status: 'not_added', problem: 'Another node in this call has the same key.' };
        }
        const passage = passages[index] ?? null;
        if (passage && 'problem' in passage) return { status: 'not_added', ...passage };
        const signature = signatureOf(
          node.type,
          passage?.referenceId ?? node.text.toLowerCase().replace(/\s+/g, ' '),
        );
        const before = earlier.get(signature) ?? [];
        const held =
          (passage && passageNodes.get(passage.referenceId)) ??
          before.find(({ nodeId }) => nodeId !== null && live.has(nodeId))?.nodeId;
        if (held) return { status: 'already_in_study', nodeId: held };
        if (before.length > 0) return { status: 'not_added', problem: REMOVED };

        const nodeId = await this.addNode(m, node, passage, signature);
        live.set(nodeId, node.type);
        if (passage) passageNodes.set(passage.referenceId, nodeId);
        earlier.set(signature, [{ nodeId }]);
        return { status: 'added', nodeId };
      })();
      report.nodes.push({ key: node.key, ...outcome });
      if (outcome.status !== 'not_added') keys.set(node.key, outcome.nodeId);
    }

    const endOf = (name: string): string | null => {
      const id = keys.get(name) ?? name.toLowerCase();
      return live.has(id) ? id : null;
    };
    for (const link of batch.links) {
      const outcome = await (async (): Promise<LinkOutcome> => {
        const from = endOf(link.from);
        const to = endOf(link.to);
        if (!from || !to) {
          return {
            status: 'not_added',
            problem: `"${from ? link.to : link.from}" is not a key added in this call or a node of the study.`,
          };
        }
        if (from === to) {
          return { status: 'not_added', problem: 'A link needs two different nodes.' };
        }
        if (requiresQuestionTarget(link.type) && live.get(to) !== 'question') {
          return { status: 'not_added', problem: `"${link.type}" has to point to a question.` };
        }
        const [source, target] = endsOf(link.type, from, to);
        const held = await this.edges.liveEdgeKeys(m.ownerId, m.studyId, [source, target]);
        if (held.has(`${source}:${target}:${link.type}`)) return { status: 'already_in_study' };
        const signature = linkSignature(link.type, source, target);
        if (earlier.has(signature)) return { status: 'not_added', problem: REMOVED };

        await this.addLink(m, { ...link, source, target }, signature);
        earlier.set(signature, []);
        return { status: 'added' };
      })();
      report.links.push({ from: link.from, to: link.to, ...outcome });
    }
    return report;
  }

  private async addNode(
    m: StudyMutation,
    node: NodeToAdd,
    passage: Passage | null,
    signature: string,
  ): Promise<string> {
    const row = await this.record(m, {
      capability: 'chat_nodes',
      nodeType: node.type,
      signature,
      proposalJson: {
        rationale: node.reason,
        evidence: [],
        ...(passage ? { reference: passage } : { text: node.text }),
      },
    });
    const { nodeId, outcome } = await this.nodes.addFromAiProposal(
      m,
      node.type === 'scripture'
        ? { type: 'scripture', referenceId: required(passage).referenceId }
        : { type: node.type, text: node.text },
    );
    await this.settle(m, row, { acceptedNodeId: nodeId });
    await m.appendEvent({
      eventType: AI_SUGGESTION_EVENTS.accepted,
      payload: { suggestionId: row.id, capability: row.capability, outcome, nodeId },
      nodeId,
    });
    return nodeId;
  }

  /** Why Claude drew a link becomes the link's note. */
  private async addLink(
    m: StudyMutation,
    link: LinkToAdd & { source: string; target: string },
    signature: string,
  ): Promise<void> {
    const row = await this.record(m, {
      capability: 'chat_links',
      edgeType: link.type,
      sourceNodeId: link.source,
      targetNodeId: link.target,
      signature,
      proposalJson: { rationale: link.reason, evidence: [] },
    });
    const { edge, outcome } = await connectNodes(m, {
      sourceNodeId: link.source,
      targetNodeId: link.target,
      type: link.type,
      note: link.reason,
      fromSuggestion: { suggestionId: row.id, acceptedBy: m.ownerId },
    });
    await this.settle(m, row, { acceptedEdgeId: edge.id });
    await m.appendEvent({
      eventType: AI_SUGGESTION_EVENTS.accepted,
      payload: {
        suggestionId: row.id,
        capability: row.capability,
        outcome,
        edgeId: edge.id,
        sourceNodeId: edge.sourceNodeId,
        targetNodeId: edge.targetNodeId,
        edgeType: edge.type,
      },
      nodeId: edge.targetNodeId,
      fromNodeId: edge.sourceNodeId,
    });
  }

  /** The row first, as an AI link names it; `settle` completes it in the same transaction. */
  private record(
    m: StudyMutation,
    values: Pick<AiSuggestion, 'capability' | 'proposalJson' | 'signature'> & Partial<AiSuggestion>,
  ): Promise<AiSuggestion> {
    return m.createChild(AiSuggestion, {
      jobId: null,
      basisContentRevision: m.contentRevision,
      dependencyVersions: {},
      modelId: WRITTEN_BY,
      promptVersion: VERSION,
      ...values,
    });
  }

  /** Decided by the owner, whose standing choice it is that Claude adds without asking. */
  private async settle(
    m: StudyMutation,
    row: AiSuggestion,
    added: { acceptedNodeId: string } | { acceptedEdgeId: string },
  ): Promise<void> {
    await m.updateWithExpectedRevision(AiSuggestion, {
      id: row.id,
      expectedRevision: row.revision,
      values: { status: 'accepted', decidedAt: fn('now'), decidedBy: m.ownerId, ...added },
    });
  }

  /** Each passage of the batch against the study's own translation, in the batch's order. */
  private async resolvePassages(
    ownerId: string,
    study: Study,
    nodes: readonly NodeToAdd[],
  ): Promise<(Passage | { problem: string } | null)[]> {
    if (!nodes.some((node) => node.type === 'scripture')) return [];
    const editionId = await this.editionOf(ownerId, study);
    const found: (Passage | { problem: string } | null)[] = [];
    for (const { type, text } of nodes) {
      found.push(type === 'scripture' ? await this.resolvePassage(editionId, text) : null);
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
  ): Promise<Passage | { problem: string }> {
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

function required<T>(value: T | null): T {
  if (value === null) throw new Error('ClaudeAdditions: a passage was not resolved');
  return value;
}

/** A two-way link has its ends in one order, whichever way round it was sent. */
function endsOf(type: EdgeType, from: string, to: string): [string, string] {
  return isSymmetricEdgeType(type) && from > to ? [to, from] : [from, to];
}

function linkSignature(type: EdgeType, from: string, to: string): string {
  return signatureOf('link', [type, ...endsOf(type, from, to)].join('|'));
}

function signatureOf(kind: string, key: string): string {
  return createHash('sha256').update(`chat|${kind}|${key}`).digest('hex');
}
