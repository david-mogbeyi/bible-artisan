import { Inject, Injectable } from '@nestjs/common';
import { isSymmetricEdgeType } from '@bible-artisan/contracts';
import { Op, QueryTypes } from 'sequelize';
import type { StudyMutation } from '../../common/mutation/study-mutation';
import type { Database } from '../../database/database';
import { DATABASE } from '../../database/database.module';
import { StudyBranchMember } from '../../database/models/study-branch-member.model';
import { StudyBranch } from '../../database/models/study-branch.model';
import { StudyEdge } from '../../database/models/study-edge.model';
import { StudyNodePicture } from '../../database/models/study-node-picture.model';
import { StudyNodePosition } from '../../database/models/study-node-position.model';
import { StudyNode } from '../../database/models/study-node.model';
import { StudyGraphService } from '../study/study-graph.service';
import { writeCopiedConclusionVersions } from './conclusions';

/** The original's node ids, each with its copy's. Live nodes only. */
export type CopiedIds = ReadonlyMap<string, string>;

const LINK_NOTES_SQL = `
  UPDATE study_node n SET derived_from_note_id = l.note_id
    FROM unnest($3::uuid[], $4::uuid[]) AS l(node_id, note_id)
   WHERE n.study_id = $1 AND n.owner_id = $2 AND n.id = l.node_id`;

/**
 * Copies a study's live graph into the study a mutation is creating. The caller has resolved the
 * source as the owner's and holds its row lock (so nothing in it changes between two of these
 * reads). Every read is scoped by the source's id and the mutation's owner, and every row goes in
 * through the mutation, which sets the new study and owner.
 *
 * Copies keep when they were written; their revisions start at 1. No node or edge cap is checked:
 * the source is already within both. In two steps because notes and nodes point at each other.
 */
@Injectable()
export class GraphCopyService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly studyGraph: StudyGraphService,
  ) {}

  /** The nodes, without the notes they were made from (`copyConnections` adds those). */
  async copyNodes(m: StudyMutation, sourceStudyId: string): Promise<CopiedIds> {
    const nodes = await StudyNode.findAll({
      where: { studyId: sourceStudyId, ownerId: m.ownerId, deletedAt: null },
    });
    const ids = new Map(nodes.map((node) => [node.id, crypto.randomUUID() as string]));
    const copy = (node: StudyNode) => ({
      id: idOf(ids, node.id),
      type: node.type,
      origin: node.origin,
      title: node.title,
      body: node.body,
      observationKind: node.observationKind,
      questionStatus: node.questionStatus,
      conclusionStatus: node.conclusionStatus,
      establishedAt: node.establishedAt,
      payloadJson: node.payloadJson,
      scriptureReferenceId: node.scriptureReferenceId,
      canonicalNodeId: node.canonicalNodeId === null ? null : idOf(ids, node.canonicalNodeId),
      createdAt: node.createdAt,
      updatedAt: node.updatedAt,
    });
    // A deliberate duplicate names its canonical node, which has to exist first.
    await m.createChildren(StudyNode, nodes.filter((n) => n.canonicalNodeId === null).map(copy));
    await m.createChildren(StudyNode, nodes.filter((n) => n.canonicalNodeId !== null).map(copy));
    return ids;
  }

  /** Everything that joins or places the copied nodes, once the notes are copied too. */
  async copyConnections(
    m: StudyMutation,
    sourceStudyId: string,
    nodeIds: CopiedIds,
    noteIds: CopiedIds,
  ): Promise<void> {
    const source = { studyId: sourceStudyId, ownerId: m.ownerId };
    await this.linkToNotes(m, source, nodeIds, noteIds);

    const edges = await StudyEdge.findAll({ where: { ...source, deletedAt: null } });
    await m.createChildren(
      StudyEdge,
      edges.flatMap((edge) => {
        const from = nodeIds.get(edge.sourceNodeId);
        const to = nodeIds.get(edge.targetNodeId);
        if (from === undefined || to === undefined) return [];
        // A two-way edge is stored lowest id first, and the copies' ids sort their own way.
        const swap = isSymmetricEdgeType(edge.type) && from > to;
        return [
          {
            sourceNodeId: swap ? to : from,
            targetNodeId: swap ? from : to,
            type: edge.type,
            note: edge.note,
            origin: edge.origin,
            // The suggestion stays with the original; that AI proposed it and who adopted it do not.
            suggestionId: null,
            acceptedBy: edge.acceptedBy,
            createdAt: edge.createdAt,
            updatedAt: edge.updatedAt,
          },
        ];
      }),
    );

    await this.copyBranches(m, source, nodeIds);

    const placed = <T extends { nodeId: string }>(rows: T[]) =>
      rows.flatMap((row) => {
        const nodeId = nodeIds.get(row.nodeId);
        return nodeId === undefined ? [] : [{ row, nodeId }];
      });
    await m.createChildren(
      StudyNodePosition,
      placed(await StudyNodePosition.findAll({ where: source })).map(({ row, nodeId }) => ({
        nodeId,
        x: row.x,
        y: row.y,
      })),
    );
    await m.createChildren(
      StudyNodePicture,
      placed(await StudyNodePicture.findAll({ where: source })).map(({ row, nodeId }) => ({
        nodeId,
        picture: row.picture,
      })),
    );

    await writeCopiedConclusionVersions(
      m,
      await StudyNode.findAll({
        where: { studyId: m.studyId, ownerId: m.ownerId, type: 'conclusion' },
      }),
    );
  }

  /**
   * A branch whose root is deleted has nothing to start from, so it is left behind. If that was
   * every branch, the copy gets an initial one; a study that has none yet stays without.
   */
  private async copyBranches(
    m: StudyMutation,
    source: { studyId: string; ownerId: string },
    nodeIds: CopiedIds,
  ): Promise<void> {
    const all = await StudyBranch.findAll({ where: source });
    const branches = all.filter((branch) => nodeIds.has(branch.rootNodeId));
    if (branches.length === 0) {
      if (all.length > 0) await this.studyGraph.ensureInitialBranch(m);
      return;
    }
    const branchIds = new Map(branches.map((b) => [b.id, crypto.randomUUID() as string]));
    await m.createChildren(
      StudyBranch,
      branches.map((branch) => ({
        id: idOf(branchIds, branch.id),
        rootNodeId: idOf(nodeIds, branch.rootNodeId),
        createdAt: branch.createdAt,
      })),
    );
    const members = await StudyBranchMember.findAll({ where: source });
    await m.createChildren(
      StudyBranchMember,
      members.flatMap((member) => {
        const branchId = branchIds.get(member.branchId);
        const nodeId = nodeIds.get(member.nodeId);
        return branchId === undefined || nodeId === undefined
          ? []
          : [{ branchId, nodeId, createdAt: member.createdAt }];
      }),
    );
  }

  /** Points each node made from a note (BIB-57) at that note's copy, when the note is live. */
  private async linkToNotes(
    m: StudyMutation,
    source: { studyId: string; ownerId: string },
    nodeIds: CopiedIds,
    noteIds: CopiedIds,
  ): Promise<void> {
    const made = await StudyNode.findAll({
      where: { ...source, deletedAt: null, derivedFromNoteId: { [Op.ne]: null } },
      attributes: ['id', 'derivedFromNoteId'],
    });
    const links = made.flatMap((node) => {
      const noteId = noteIds.get(node.derivedFromNoteId ?? '');
      return noteId === undefined ? [] : [{ nodeId: idOf(nodeIds, node.id), noteId }];
    });
    if (links.length === 0) return;
    await this.db.query(LINK_NOTES_SQL, {
      bind: [m.studyId, m.ownerId, links.map((l) => l.nodeId), links.map((l) => l.noteId)],
      type: QueryTypes.UPDATE,
      transaction: m.transaction,
    });
  }
}

function idOf(ids: CopiedIds, id: string): string {
  const copied = ids.get(id);
  if (copied === undefined) throw new Error('GraphCopyService: a live row names one that is not');
  return copied;
}
