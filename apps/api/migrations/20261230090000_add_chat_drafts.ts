import type { MigrationContext } from '../src/database/migrator';

// Drafts from a chat with Claude (ADR 0003): Claude reads a study and records the points of the
// conversation as drafts, over MCP, with a key the user makes in Settings.
//
// `claude_connection`: one key per account, kept as its SHA-256 only. No row: not connected. It
// goes with its account.
//
// `ai_suggestion` now also holds `chat_nodes` (a drafted passage, question or thought: `node_type`,
// its text or corpus-checked reference in `proposal_json`) and `chat_links` (a drafted link). They
// come from the user's own chat, not from one of our AI jobs, so `job_id` is null exactly for them.
// A drafted link's ends are each a node of the study or another draft: exactly one of
// `*_node_id` and `*_suggestion_id` (composite FKs, so another study's or owner's is unwritable).
// Accepting one works like any suggestion: a link's edge names it (`study_edge.suggestion_id`).
//
// `down` drops the keys (a new one can be made). It refuses while any draft exists unless
// ALLOW_STUDY_DATA_DROP=1 (ADR 0001, BIB-19 addendum), which deletes the drafts and, since an AI
// edge must name its suggestion, the edges accepted from them with their evidence rows. Nodes
// accepted from drafts stay.
export async function up({ context }: { context: MigrationContext }): Promise<void> {
  await context.query(`
    CREATE TABLE claude_connection (
      user_id uuid PRIMARY KEY REFERENCES "user" (id) ON DELETE CASCADE,
      key_hash text NOT NULL,
      connected_at timestamptz NOT NULL DEFAULT now(),
      last_used_at timestamptz,
      CONSTRAINT claude_connection_key_hash_key UNIQUE (key_hash),
      CONSTRAINT claude_connection_key_hash_check CHECK (key_hash ~ '^[0-9a-f]{64}$')
    );
  `);
  await context.query(`
    ALTER TABLE ai_suggestion
      ALTER COLUMN job_id DROP NOT NULL,
      ADD COLUMN node_type text,
      ADD COLUMN source_suggestion_id uuid,
      ADD COLUMN target_suggestion_id uuid,
      DROP CONSTRAINT ai_suggestion_capability_check,
      ADD CONSTRAINT ai_suggestion_capability_check CHECK (capability IN
        ('relationships', 'tensions', 'questions', 'passages', 'chat_nodes', 'chat_links')),
      ADD CONSTRAINT ai_suggestion_job_check
        CHECK ((job_id IS NULL) = (capability IN ('chat_nodes', 'chat_links'))),
      ADD CONSTRAINT ai_suggestion_node_type_check CHECK (
        (node_type IS NOT NULL) = (capability = 'chat_nodes')
        AND (node_type IS NULL OR node_type IN ('scripture', 'question', 'thought'))),
      ADD CONSTRAINT ai_suggestion_source_suggestion_fk
        FOREIGN KEY (owner_id, study_id, source_suggestion_id)
        REFERENCES ai_suggestion (owner_id, study_id, id),
      ADD CONSTRAINT ai_suggestion_target_suggestion_fk
        FOREIGN KEY (owner_id, study_id, target_suggestion_id)
        REFERENCES ai_suggestion (owner_id, study_id, id),
      ADD CONSTRAINT ai_suggestion_no_self_suggestion_check
        CHECK (source_suggestion_id <> target_suggestion_id),
      DROP CONSTRAINT ai_suggestion_shape_check,
      ADD CONSTRAINT ai_suggestion_shape_check CHECK (
        CASE
          WHEN capability IN ('relationships', 'tensions')
            THEN source_node_id IS NOT NULL AND target_node_id IS NOT NULL AND edge_type IS NOT NULL
                 AND source_suggestion_id IS NULL AND target_suggestion_id IS NULL
          WHEN capability = 'chat_links'
            THEN num_nonnulls(source_node_id, source_suggestion_id) = 1
                 AND num_nonnulls(target_node_id, target_suggestion_id) = 1
                 AND edge_type IS NOT NULL
          ELSE num_nonnulls(source_node_id, target_node_id, edge_type,
                            source_suggestion_id, target_suggestion_id) = 0
        END),
      DROP CONSTRAINT ai_suggestion_accepted_edge_check,
      ADD CONSTRAINT ai_suggestion_accepted_edge_check CHECK (
        CASE
          WHEN status = 'accepted' AND capability IN ('relationships', 'tensions', 'chat_links')
            THEN accepted_edge_id IS NOT NULL AND accepted_node_id IS NULL
          WHEN status = 'accepted'
            THEN accepted_node_id IS NOT NULL AND accepted_edge_id IS NULL
          ELSE accepted_edge_id IS NULL AND accepted_node_id IS NULL
        END);
  `);
  await context.query(`
    CREATE INDEX ai_suggestion_source_suggestion_idx
      ON ai_suggestion (owner_id, study_id, source_suggestion_id)
      WHERE source_suggestion_id IS NOT NULL;
    CREATE INDEX ai_suggestion_target_suggestion_idx
      ON ai_suggestion (owner_id, study_id, target_suggestion_id)
      WHERE target_suggestion_id IS NOT NULL;
  `);
}

const DRAFTS = `SELECT id FROM ai_suggestion WHERE capability IN ('chat_nodes', 'chat_links')`;
const DRAFT_EDGES = `SELECT id FROM study_edge WHERE suggestion_id IN (${DRAFTS})`;

export async function down({ context }: { context: MigrationContext }): Promise<void> {
  if (process.env.ALLOW_STUDY_DATA_DROP !== '1') {
    await context.query(`
      DO $$
      BEGIN
        IF EXISTS (${DRAFTS}) THEN
          RAISE EXCEPTION 'chat drafts drop refused: study data exists (set ALLOW_STUDY_DATA_DROP=1)'
            USING ERRCODE = 'integrity_constraint_violation';
        END IF;
      END
      $$;
    `);
  }
  await context.query(`DELETE FROM node_version_evidence WHERE edge_id IN (${DRAFT_EDGES});`);
  await context.query(`DELETE FROM study_edge WHERE id IN (${DRAFT_EDGES});`);
  await context.query(`DELETE FROM ai_suggestion WHERE id IN (${DRAFTS});`);
  await context.query(`
    ALTER TABLE ai_suggestion
      DROP CONSTRAINT ai_suggestion_accepted_edge_check,
      ADD CONSTRAINT ai_suggestion_accepted_edge_check CHECK (
        CASE
          WHEN status = 'accepted' AND capability IN ('relationships', 'tensions')
            THEN accepted_edge_id IS NOT NULL AND accepted_node_id IS NULL
          WHEN status = 'accepted'
            THEN accepted_node_id IS NOT NULL AND accepted_edge_id IS NULL
          ELSE accepted_edge_id IS NULL AND accepted_node_id IS NULL
        END),
      DROP CONSTRAINT ai_suggestion_shape_check,
      DROP CONSTRAINT ai_suggestion_no_self_suggestion_check,
      DROP CONSTRAINT ai_suggestion_target_suggestion_fk,
      DROP CONSTRAINT ai_suggestion_source_suggestion_fk,
      DROP CONSTRAINT ai_suggestion_node_type_check,
      DROP CONSTRAINT ai_suggestion_job_check,
      DROP CONSTRAINT ai_suggestion_capability_check,
      DROP COLUMN target_suggestion_id,
      DROP COLUMN source_suggestion_id,
      DROP COLUMN node_type,
      ALTER COLUMN job_id SET NOT NULL,
      ADD CONSTRAINT ai_suggestion_capability_check
        CHECK (capability IN ('relationships', 'tensions', 'questions', 'passages')),
      ADD CONSTRAINT ai_suggestion_shape_check CHECK (
        CASE
          WHEN capability IN ('relationships', 'tensions')
            THEN source_node_id IS NOT NULL AND target_node_id IS NOT NULL AND edge_type IS NOT NULL
          ELSE source_node_id IS NULL AND target_node_id IS NULL AND edge_type IS NULL
        END);
  `);
  await context.query(`DROP TABLE claude_connection;`);
}
