import type { MigrationContext } from '../src/database/migrator';

// Changing a node's type replaces it with a new node and moves its relationships there. An edge's
// endpoints never change, so a move removes the original's edge and inserts one like it on the new
// node. An edge accepted from an AI suggestion must keep its suggestion and adopter (FR-GRAPH-011,
// FR-AI-013), so `study_edge_suggestion_key` now allows one LIVE edge per suggestion instead of one
// live-or-deleted edge. An accept still makes at most one edge: the suggestion's own status and
// `accepted_edge_id` decide that under the study lock.
//
// `down` can't rebuild the old index while a removed edge shares its suggestion with another edge.
// It refuses then unless ALLOW_STUDY_DATA_DROP=1 (ADR 0001, BIB-19 addendum), which deletes those
// removed edges and the evidence rows that name them.
export async function up({ context }: { context: MigrationContext }): Promise<void> {
  await context.query(`DROP INDEX study_edge_suggestion_key;`);
  await context.query(`
    CREATE UNIQUE INDEX study_edge_suggestion_key ON study_edge (suggestion_id)
      WHERE suggestion_id IS NOT NULL AND deleted_at IS NULL;
  `);
}

/** Every edge but one per suggestion: the live one stays, else the newest. */
const EXTRA_EDGES = `
  SELECT id FROM (
    SELECT id, row_number() OVER (
             PARTITION BY suggestion_id
             ORDER BY (deleted_at IS NULL) DESC, created_at DESC, id) AS place
      FROM study_edge WHERE suggestion_id IS NOT NULL) ranked
   WHERE place > 1`;

export async function down({ context }: { context: MigrationContext }): Promise<void> {
  if (process.env.ALLOW_STUDY_DATA_DROP !== '1') {
    await context.query(`
      DO $$
      BEGIN
        IF EXISTS (${EXTRA_EDGES}) THEN
          RAISE EXCEPTION 'moved AI edges drop refused: study data exists (set ALLOW_STUDY_DATA_DROP=1)'
            USING ERRCODE = 'integrity_constraint_violation';
        END IF;
      END
      $$;
    `);
  }
  await context.query(`DELETE FROM node_version_evidence WHERE edge_id IN (${EXTRA_EDGES});`);
  await context.query(`
    UPDATE ai_suggestion s SET accepted_edge_id = (
             SELECT e.id FROM study_edge e WHERE e.suggestion_id = s.id
              ORDER BY (e.deleted_at IS NULL) DESC, e.created_at DESC, e.id LIMIT 1)
     WHERE s.accepted_edge_id IN (${EXTRA_EDGES});
  `);
  await context.query(`DELETE FROM study_edge WHERE id IN (${EXTRA_EDGES});`);
  await context.query(`DROP INDEX study_edge_suggestion_key;`);
  await context.query(`
    CREATE UNIQUE INDEX study_edge_suggestion_key ON study_edge (suggestion_id)
      WHERE suggestion_id IS NOT NULL;
  `);
}
