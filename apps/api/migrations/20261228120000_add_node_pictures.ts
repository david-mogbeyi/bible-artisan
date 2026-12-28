import type { MigrationContext } from '../src/database/migrator';

// The study scene: the picture standing on a Scripture node's block, when the user swapped the
// default one (docs/superpowers/specs/2026-12-28-study-scene-design.md). Presentation, like
// `study_node_position`, and shaped like it: checked against the study's view revision, never the
// study revision or content revision.
// - PK (study_id, node_id): one picture per node. No row means the type's default picture.
// - `(owner_id, study_id) -> study` and `(owner_id, study_id, node_id) -> study_node (owner_id,
//   study_id, id)`, both ON DELETE CASCADE: a picture for another study's or another owner's node
//   is unwritable (NFR-SEC-001), and it goes with its node or study.
// - CHECK: one of the built-in pictures (`NODE_PICTURES` in packages/contracts/src/graph.ts).
//
// `down` refuses while a picture is stored unless ALLOW_STUDY_DATA_DROP=1: the choice is user data.
export async function up({ context }: { context: MigrationContext }): Promise<void> {
  await context.query(`
    CREATE TABLE study_node_picture (
      study_id uuid NOT NULL,
      owner_id uuid NOT NULL,
      node_id uuid NOT NULL,
      picture text NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (study_id, node_id),
      CONSTRAINT study_node_picture_study_owner_fk
        FOREIGN KEY (owner_id, study_id) REFERENCES study (owner_id, id) ON DELETE CASCADE,
      CONSTRAINT study_node_picture_node_fk
        FOREIGN KEY (owner_id, study_id, node_id)
        REFERENCES study_node (owner_id, study_id, id) ON DELETE CASCADE,
      CONSTRAINT study_node_picture_name_check
        CHECK (picture IN ('tablet', 'lamp', 'tree', 'mountain', 'jar', 'crown', 'gate', 'ship',
                           'iron'))
    );
  `);
}

export async function down({ context }: { context: MigrationContext }): Promise<void> {
  if (process.env.ALLOW_STUDY_DATA_DROP !== '1') {
    await context.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM study_node_picture) THEN
          RAISE EXCEPTION 'node picture drop refused: pictures are stored (set ALLOW_STUDY_DATA_DROP=1)'
            USING ERRCODE = 'integrity_constraint_violation';
        END IF;
      END
      $$;
    `);
  }
  await context.query(`DROP TABLE study_node_picture;`);
}
