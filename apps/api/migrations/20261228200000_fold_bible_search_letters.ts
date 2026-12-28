import type { MigrationContext } from '../src/database/migrator';

// The American Standard Version prints names such as `Cæsar`, `Jaïrus` and `Nicolaüs`. Nobody types
// those letters, so the search vector holds them as they are typed: ae, i and u.
//
// `search_vector` is generated from `text` (BIB-16) and PostgreSQL 16 cannot change a generated
// column's expression, so the column is replaced, which rewrites the table and rebuilds the index.
// No verse changes. The World English Bible has none of these letters, so its vectors come out the
// same. The expression is frozen here; tests assert it equals the app's `searchVectorSql('text')`.
//
// The capital Æ is spelled out because lower-casing it depends on LC_CTYPE. `down` puts the
// previous expression back, so nothing is lost and search keeps working either way.

const BLANKED = String.raw`\00A0\2014\2018\2019\201C\201D`;
const BEFORE = `translate(text, U&'${BLANKED}', '      ')`;
const AFTER = String.raw`replace(replace(translate(text, U&'${BLANKED}\00EF\00FC', '      iu'), U&'\00C6', 'Ae'), U&'\00E6', 'ae')`;

async function generateFrom(context: MigrationContext, input: string): Promise<void> {
  await context.query(`
    DROP INDEX bible_verse_search_vector_idx;
    ALTER TABLE bible_verse DROP COLUMN search_vector;
    ALTER TABLE bible_verse
      ADD COLUMN search_vector tsvector
        GENERATED ALWAYS AS (to_tsvector('simple'::regconfig, ${input})) STORED;
    CREATE INDEX bible_verse_search_vector_idx ON bible_verse USING gin (search_vector);
  `);
}

export async function up({ context }: { context: MigrationContext }): Promise<void> {
  await generateFrom(context, AFTER);
}

export async function down({ context }: { context: MigrationContext }): Promise<void> {
  await generateFrom(context, BEFORE);
}
