import type { MigrationContext } from '../src/database/migrator';

// The account's preferences, on `user` (PRD section 23 lists them there).
// - timezone: NULL now means "follow the browser". It was NOT NULL DEFAULT 'UTC' with no way to
//   choose one, so every 'UTC' stored so far is that default, not a choice, and becomes NULL.
// - reading_size: how large Scripture is shown.
// - default_edition_id: the translation the reader opens with. NULL, also when that edition is
//   removed: the first one available.
// - preferences_revision: checked by `PUT /me/preferences`, like `ai_settings_revision`.
//
// `down` needs no study-data opt-in: it loses choices that can be made again, no study data.
export async function up({ context }: { context: MigrationContext }): Promise<void> {
  await context.query(`
    ALTER TABLE "user"
      ALTER COLUMN timezone DROP NOT NULL,
      ALTER COLUMN timezone DROP DEFAULT,
      ADD COLUMN reading_size text NOT NULL DEFAULT 'standard',
      ADD COLUMN default_edition_id uuid REFERENCES bible_edition (id) ON DELETE SET NULL,
      ADD COLUMN preferences_revision integer NOT NULL DEFAULT 1,
      ADD CONSTRAINT user_reading_size_check
        CHECK (reading_size IN ('small', 'standard', 'large', 'extra_large')),
      ADD CONSTRAINT user_preferences_revision_check CHECK (preferences_revision >= 1);
  `);
  await context.query(`UPDATE "user" SET timezone = NULL WHERE timezone = 'UTC';`);
}

export async function down({ context }: { context: MigrationContext }): Promise<void> {
  await context.query(`UPDATE "user" SET timezone = 'UTC' WHERE timezone IS NULL;`);
  await context.query(`
    ALTER TABLE "user"
      DROP COLUMN preferences_revision,
      DROP COLUMN default_edition_id,
      DROP COLUMN reading_size,
      ALTER COLUMN timezone SET DEFAULT 'UTC',
      ALTER COLUMN timezone SET NOT NULL;
  `);
}
