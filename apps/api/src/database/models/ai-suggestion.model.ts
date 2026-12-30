import type { AiSuggestionStatus, ClaudeNodeType, EdgeType } from '@bible-artisan/contracts';
import { Column, DataType, Model, PrimaryKey, Table } from 'sequelize-typescript';

/**
 * The rationale and evidence of one proposal (ids and exact quotes of stored text). BIB-44: a
 * tension adds its `caveat`; a question proposal its `text`. BIB-45: a passage proposal carries
 * the corpus-verified `reference` and the `rationale` is its relevance reason.
 */
export interface SuggestionProposal {
  rationale: string;
  evidence: { id: string; quote: string | null }[];
  caveat?: string;
  text?: string;
  reference?: { referenceId: string; editionId: string; label: string };
}

/** `chat_nodes` and `chat_links` are what the user's own Claude added (ADR 0003). */
export type AiSuggestionCapability =
  'relationships' | 'tensions' | 'questions' | 'passages' | 'chat_nodes' | 'chat_links';

/**
 * Hand-written model class for `ai_suggestion` (BIB-42, PRD section 23 AISuggestion): one
 * validated AI relationship proposal, a suggestion outside the canonical graph until the user
 * accepts it. BIB-44/45 add tension, open-question and passage proposals; ADR 0003 adds what the user's own
 * Claude put in the study, accepted as it is written. Mirrors the migrations: composite FKs
 * into study and ai_job (cascading), into both endpoint nodes and into both endpoint drafts; UNIQUE (owner_id, study_id, id) for `study_edge.suggestion_id`; CHECKs on
 * capability, status, edge type, no self-proposal, decision columns set together (decider = the
 * owner), `accepted_edge_id` exactly when accepted. `proposal_json` is private study-derived text:
 * never logged.
 */
@Table({ tableName: 'ai_suggestion', timestamps: false })
export class AiSuggestion extends Model {
  @PrimaryKey
  @Column({ type: DataType.UUID, allowNull: false, defaultValue: DataType.UUIDV4 })
  declare id: string;

  @Column({ field: 'study_id', type: DataType.UUID, allowNull: false })
  declare studyId: string;

  @Column({ field: 'owner_id', type: DataType.UUID, allowNull: false })
  declare ownerId: string;

  /** The AI job that proposed it; null exactly for what the user's own Claude added (CHECK). */
  @Column({ field: 'job_id', type: DataType.UUID, allowNull: true })
  declare jobId: string | null;

  @Column({ type: DataType.TEXT, allowNull: false })
  declare capability: AiSuggestionCapability;

  @Column({ type: DataType.TEXT, allowNull: false, defaultValue: 'proposed' })
  declare status: AiSuggestionStatus;

  /** Set exactly for `chat_nodes`. */
  @Column({ field: 'node_type', type: DataType.TEXT, allowNull: true })
  declare nodeType: ClaudeNodeType | null;

  /**
   * Set exactly for the edge-shaped capabilities (`relationships`, `tensions`; BIB-44 CHECK). An
   * end of a `chat_links` row is either this or the suggestion id below, never both.
   */
  @Column({ field: 'source_node_id', type: DataType.UUID, allowNull: true })
  declare sourceNodeId: string | null;

  @Column({ field: 'target_node_id', type: DataType.UUID, allowNull: true })
  declare targetNodeId: string | null;

  /** Only on links from when Claude drafted (until 2026-12-30): the `chat_nodes` row an end named. */
  @Column({ field: 'source_suggestion_id', type: DataType.UUID, allowNull: true })
  declare sourceSuggestionId: string | null;

  @Column({ field: 'target_suggestion_id', type: DataType.UUID, allowNull: true })
  declare targetSuggestionId: string | null;

  @Column({ field: 'edge_type', type: DataType.TEXT, allowNull: true })
  declare edgeType: EdgeType | null;

  @Column({ field: 'proposal_json', type: DataType.JSONB, allowNull: false })
  declare proposalJson: SuggestionProposal;

  @Column({ type: DataType.TEXT, allowNull: false })
  declare signature: string;

  @Column({ field: 'basis_content_revision', type: DataType.INTEGER, allowNull: false })
  declare basisContentRevision: number;

  /** The endpoint nodes' revisions the proposal was made against, keyed by node id. */
  @Column({ field: 'dependency_versions', type: DataType.JSONB, allowNull: false })
  declare dependencyVersions: Record<string, number>;

  @Column({ field: 'model_id', type: DataType.TEXT, allowNull: false })
  declare modelId: string;

  @Column({ field: 'prompt_version', type: DataType.TEXT, allowNull: false })
  declare promptVersion: string;

  @Column({ type: DataType.INTEGER, allowNull: false, defaultValue: 1 })
  declare revision: number;

  @Column({
    field: 'created_at',
    type: DataType.DATE,
    allowNull: false,
    defaultValue: DataType.NOW,
  })
  declare createdAt: Date;

  @Column({ field: 'decided_at', type: DataType.DATE, allowNull: true })
  declare decidedAt: Date | null;

  @Column({ field: 'decided_by', type: DataType.UUID, allowNull: true })
  declare decidedBy: string | null;

  @Column({ field: 'accepted_edge_id', type: DataType.UUID, allowNull: true })
  declare acceptedEdgeId: string | null;

  /** BIB-44/45: the node an accepted question or passage proposal became (composite FK). */
  @Column({ field: 'accepted_node_id', type: DataType.UUID, allowNull: true })
  declare acceptedNodeId: string | null;
}
