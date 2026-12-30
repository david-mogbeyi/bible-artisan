import { Injectable } from '@nestjs/common';
import {
  type ConclusionStatus,
  type EdgeType,
  INITIAL_VIEW_REVISION,
  type NodeOrigin,
  type NodePicture,
  type Source,
  type StudyNodeType,
} from '@bible-artisan/contracts';
import { NodeVersion } from '../../database/models/node-version.model';
import { StudyEdge } from '../../database/models/study-edge.model';
import { StudyNodePicture } from '../../database/models/study-node-picture.model';
import { StudyNodePosition } from '../../database/models/study-node-position.model';
import { StudyNode } from '../../database/models/study-node.model';
import { StudyViewState } from '../../database/models/study-view-state.model';
import { sourceOf } from './nodes.service';

/** A study's live graph with its full words, as plain data. */
export interface LiveGraph {
  viewRevision: number;
  /** Oldest first. */
  nodes: {
    id: string;
    type: StudyNodeType;
    origin: NodeOrigin;
    /** A question's, observation's, thought's or conclusion's words; else null. */
    text: string | null;
    source: Source | null;
    referenceId: string | null;
    createdAt: string;
  }[];
  /** Between live nodes only, oldest first. */
  edges: {
    id: string;
    sourceNodeId: string;
    targetNodeId: string;
    type: EdgeType;
    note: string | null;
    fromAi: boolean;
  }[];
  /** Every version of every live conclusion, by version number. */
  versions: {
    id: string;
    nodeId: string;
    versionNumber: number;
    statement: string;
    status: ConclusionStatus;
    established: boolean;
    reason: string | null;
  }[];
  positions: Map<string, { x: number; y: number }>;
  pictures: Map<string, NodePicture>;
}

/**
 * Read side of the graph for other modules (ADR 0004: Publishing builds a study's public copy
 * from it). The caller has already resolved the study as the owner's and holds the transaction
 * that makes this one moment; both ids are in every filter regardless.
 */
@Injectable()
export class GraphReadService {
  async liveGraph(ownerId: string, studyId: string): Promise<LiveGraph> {
    const scope = { studyId, ownerId };
    const oldestFirst: [string, string][] = [
      ['createdAt', 'ASC'],
      ['id', 'ASC'],
    ];
    const nodes = await StudyNode.findAll({
      where: { ...scope, deletedAt: null },
      order: oldestFirst,
    });
    const live = new Set(nodes.map((node) => node.id));
    const edges = await StudyEdge.findAll({
      where: { ...scope, deletedAt: null },
      order: oldestFirst,
    });
    const versions = await NodeVersion.findAll({
      where: scope,
      order: [
        ['nodeId', 'ASC'],
        ['versionNumber', 'ASC'],
      ],
    });
    const positions = await StudyNodePosition.findAll({ where: scope });
    const pictures = await StudyNodePicture.findAll({ where: scope });
    const viewState = await StudyViewState.findOne({ where: scope, attributes: ['revision'] });
    return {
      viewRevision: viewState?.revision ?? INITIAL_VIEW_REVISION,
      nodes: nodes.map((node) => ({
        id: node.id,
        type: node.type,
        origin: node.origin,
        text:
          node.type === 'source' || node.type === 'scripture' ? null : (node.title ?? node.body),
        source: node.type === 'source' ? sourceOf(node) : null,
        referenceId: node.scriptureReferenceId,
        createdAt: node.createdAt.toISOString(),
      })),
      edges: edges
        .filter((edge) => live.has(edge.sourceNodeId) && live.has(edge.targetNodeId))
        .map((edge) => ({
          id: edge.id,
          sourceNodeId: edge.sourceNodeId,
          targetNodeId: edge.targetNodeId,
          type: edge.type,
          note: edge.note,
          fromAi: edge.origin === 'ai',
        })),
      versions: versions
        .filter((version) => live.has(version.nodeId))
        .map((version) => ({
          id: version.id,
          nodeId: version.nodeId,
          versionNumber: version.versionNumber,
          statement: version.statement,
          status: version.conclusionStatus,
          established: version.established,
          reason: version.changeReason,
        })),
      positions: new Map(
        positions
          .filter((row) => live.has(row.nodeId))
          .map((row) => [row.nodeId, { x: row.x, y: row.y }]),
      ),
      pictures: new Map(
        pictures.filter((row) => live.has(row.nodeId)).map((row) => [row.nodeId, row.picture]),
      ),
    };
  }
}
