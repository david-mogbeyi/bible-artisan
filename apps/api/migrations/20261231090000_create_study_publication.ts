import type { MigrationContext } from '../src/database/migrator';

// Published studies (ADR 0004). The publishing module owns the table: at most one row per study.
//
// - `choices`: the author's working draft. Private.
// - `snapshot`: the published copy, the only thing the public route returns.
// - `snapshot_sources`: which stored rows the copy's own ids stand for, so an update can say what
//   it changes. Private, and never served.
// - `public_id`: the link. 128 random bits; unpublishing discards it.
// - The four published columns are set together or not at all, so there is never a link without a
//   copy or a copy without a link.
// - `first_published_at` outlives unpublishing: from then on a new step stays out until chosen.
// - `(owner_id, study_id) -> study (owner_id, id)` ON DELETE CASCADE: another owner's study can't
//   be published, and purging a study or an account takes its publication with it.
//
// `down` refuses while a row exists (ADR 0001, BIB-19 addendum): the drafts are the user's writing.
export async function up({ context }: { context: MigrationContext }): Promise<void> {
  await context.query(`
    CREATE TABLE study_publication (
      id uuid NOT NULL DEFAULT gen_random_uuid(),
      study_id uuid NOT NULL,
      owner_id uuid NOT NULL,
      choices jsonb NOT NULL,
      snapshot jsonb,
      snapshot_sources jsonb,
      public_id text,
      published_at timestamptz,
      first_published_at timestamptz,
      revision integer NOT NULL DEFAULT 1,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (id),
      CONSTRAINT study_publication_study_key UNIQUE (study_id),
      CONSTRAINT study_publication_public_id_key UNIQUE (public_id),
      CONSTRAINT study_publication_study_owner_fk
        FOREIGN KEY (owner_id, study_id) REFERENCES study (owner_id, id) ON DELETE CASCADE,
      CONSTRAINT study_publication_public_id_check CHECK (public_id ~ '^[A-Za-z0-9_-]{22}$'),
      CONSTRAINT study_publication_published_check CHECK (
        (snapshot IS NULL AND snapshot_sources IS NULL AND public_id IS NULL
          AND published_at IS NULL)
        OR (snapshot IS NOT NULL AND snapshot_sources IS NOT NULL AND public_id IS NOT NULL
          AND published_at IS NOT NULL AND first_published_at IS NOT NULL)
      ),
      CONSTRAINT study_publication_revision_check CHECK (revision >= 1)
    );
  `);
  await context.query(
    `CREATE INDEX study_publication_owner_idx ON study_publication (owner_id, study_id);`,
  );
}

export async function down({ context }: { context: MigrationContext }): Promise<void> {
  if (process.env.ALLOW_STUDY_DATA_DROP !== '1') {
    await context.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM study_publication) THEN
          RAISE EXCEPTION 'study publication drop refused: study data exists (set ALLOW_STUDY_DATA_DROP=1)'
            USING ERRCODE = 'integrity_constraint_violation';
        END IF;
      END
      $$;
    `);
  }
  await context.query(`DROP TABLE study_publication;`);
}
