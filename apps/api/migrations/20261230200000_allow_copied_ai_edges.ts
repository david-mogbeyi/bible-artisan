import type { MigrationContext } from '../src/database/migrator';

// Duplicating a study copies its live edges. One accepted from an AI suggestion stays `ai` and
// keeps who adopted it (FR-GRAPH-011), but its suggestion belongs to the original study, and an
// edge can name only a suggestion of its own study. So an `ai` edge may now have no suggestion;
// it still needs its adopter, and a `user` edge still has neither.
//
// `down` can't restore the old check while such an edge exists. It refuses then unless
// ALLOW_STUDY_DATA_DROP=1 (ADR 0001, BIB-19 addendum), which deletes those edges (the evidence
// rows that name them go with them).
const COPIED_EDGES = `origin = 'ai' AND suggestion_id IS NULL`;

export async function up({ context }: { context: MigrationContext }): Promise<void> {
  await context.query(`
    ALTER TABLE study_edge
      DROP CONSTRAINT study_edge_ai_provenance_check,
      ADD CONSTRAINT study_edge_ai_provenance_check CHECK (
        (origin = 'ai' AND accepted_by IS NOT NULL)
        OR (origin = 'user' AND suggestion_id IS NULL AND accepted_by IS NULL)
      );
  `);
}

export async function down({ context }: { context: MigrationContext }): Promise<void> {
  if (process.env.ALLOW_STUDY_DATA_DROP !== '1') {
    await context.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM study_edge WHERE ${COPIED_EDGES}) THEN
          RAISE EXCEPTION 'copied AI edges drop refused: study data exists (set ALLOW_STUDY_DATA_DROP=1)'
            USING ERRCODE = 'integrity_constraint_violation';
        END IF;
      END
      $$;
    `);
  }
  await context.query(`DELETE FROM study_edge WHERE ${COPIED_EDGES};`);
  await context.query(`
    ALTER TABLE study_edge
      DROP CONSTRAINT study_edge_ai_provenance_check,
      ADD CONSTRAINT study_edge_ai_provenance_check CHECK (
        (origin = 'ai' AND suggestion_id IS NOT NULL AND accepted_by IS NOT NULL)
        OR (origin = 'user' AND suggestion_id IS NULL AND accepted_by IS NULL)
      );
  `);
}
