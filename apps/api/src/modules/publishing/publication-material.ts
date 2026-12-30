import type {
  ConclusionStatus,
  EdgeType,
  ExportScripture,
  NodeOrigin,
  NodePicture,
  NoteDocument,
  Source,
  StudyNodeType,
} from '@bible-artisan/contracts';

/**
 * Everything a published copy is worked out from: one study's rows at one committed moment, read
 * through the modules that own them (`PublicationService.material`). Plain data, so the rules in
 * `publication-settings.ts` and `publication-builder.ts` are pure functions of it and the
 * author's choices. All of it is private; only the builder decides what leaves.
 */
export interface PublicationMaterial {
  studyTitle: string;
  contentRevision: number;
  viewRevision: number;
  /** Live nodes only. */
  nodes: MaterialNode[];
  /** Live links between live nodes, oldest first. */
  edges: MaterialEdge[];
  /** Every version of every live conclusion, by node and then version number. */
  versions: MaterialVersion[];
  /** The visible path events (`PATH_EVENT_TYPES`), oldest first. */
  events: MaterialEvent[];
  positions: ReadonlyMap<string, { x: number; y: number }>;
  pictures: ReadonlyMap<string, NodePicture>;
  /** By reference id. */
  passages: ReadonlyMap<string, ExportScripture>;
  /** Live notes on live nodes, oldest first. */
  notes: MaterialNote[];
}

export interface MaterialNode {
  id: string;
  type: StudyNodeType;
  origin: NodeOrigin;
  /** A question's, observation's, thought's or conclusion's words as they read now; else null. */
  text: string | null;
  source: Source | null;
  referenceId: string | null;
  createdAt: string;
}

export interface MaterialEdge {
  id: string;
  sourceNodeId: string;
  targetNodeId: string;
  type: EdgeType;
  note: string | null;
  fromAi: boolean;
}

export interface MaterialVersion {
  id: string;
  nodeId: string;
  versionNumber: number;
  statement: string;
  status: ConclusionStatus;
  established: boolean;
  reason: string | null;
}

export interface MaterialEvent {
  id: string;
  sequence: string;
  type: string;
  nodeId: string | null;
  fromNodeId: string | null;
  versionId: string | null;
  correlationId: string | null;
  occurredAt: string;
  recordedAt: string;
  /** What the event names besides its columns; ids and one word, never text. */
  edgeId: string | null;
  /** The node this one was changed from ("Change to…"). */
  changedFromNodeId: string | null;
  /** The node this one was made as a copy of. */
  duplicateOfNodeId: string | null;
  /** `created` when an accepted AI suggestion added the node, rather than finding it there. */
  outcome: string | null;
}

export interface MaterialNote {
  id: string;
  nodeId: string;
  content: NoteDocument;
}
