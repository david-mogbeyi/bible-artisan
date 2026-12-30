import { readdirSync } from 'node:fs';
import path from 'node:path';
import { studySearchText, studyTitleSortKey, tagKey } from '@bible-artisan/contracts';
import { QueryTypes } from 'sequelize';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadEnv } from '../src/config/env';
import { createDatabase, type Database } from '../src/database/database';
import { createMigrator, MIGRATIONS_DIR, shippedMigrationNames } from '../src/database/migrator';
import {
  importCorpus,
  readCorpusArtifact,
} from '../src/modules/bible-content/corpus/corpus-importer';
import { ENGWEBP_RELEASE } from '../src/modules/bible-content/corpus/engwebp-release';
import { importCorpora } from './support/corpora';
import { withAllDropsAllowed, withStudyDataDropAllowed } from './support/study-data-drop';

// Putting both translations back takes seconds, and longer on CI.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const CORPUS_MIGRATION = '20261001094438_create_bible_corpus.ts';
const SEARCH_MIGRATION = '20261001115256_add_bible_verse_search_vector.ts';
const LIBRARY_MIGRATION = '20261001182657_add_study_library.ts';
/** BIB-22's lifecycle migration; `down({ to })` reverts down to and including it. */
const LIFECYCLE_MIGRATION = '20261001194710_add_study_lifecycle.ts';
/** BIB-23's notes migration. */
const NOTE_MIGRATION = '20261001222927_create_note.ts';
/** BIB-24's highlights and note Scripture targets migration. */
const ANNOTATION_MIGRATION = '20261001235033_create_annotation.ts';
/** BIB-25's typed graph nodes migration. */
const TYPED_NODES_MIGRATION = '20261002011330_add_typed_nodes.ts';
/** BIB-26's canonical Scripture nodes migration. */
const CANONICAL_MIGRATION = '20261002021301_add_canonical_scripture_nodes.ts';
const CANONICAL_REFUSED =
  'canonical scripture nodes drop refused: study data exists (set ALLOW_STUDY_DATA_DROP=1)';
/** BIB-27's typed relationships migration. */
const EDGE_MIGRATION = '20261002090447_create_study_edge.ts';
const EDGE_REFUSED = 'study edge drop refused: study data exists (set ALLOW_STUDY_DATA_DROP=1)';
/** BIB-28's graph layout migration. */
const LAYOUT_MIGRATION = '20261002103229_add_graph_layout.ts';
const LAYOUT_REFUSED = 'graph layout drop refused: study data exists (set ALLOW_STUDY_DATA_DROP=1)';
/** BIB-60's branch membership migration. */
const MEMBERSHIP_MIGRATION = '20261002165744_add_branch_membership.ts';
const MEMBERSHIP_REFUSED =
  'branch membership drop refused: study data exists (set ALLOW_STUDY_DATA_DROP=1)';
/** BIB-30's conclusion versions migration. */
const VERSIONS_MIGRATION = '20261008162848_add_conclusion_versions.ts';
const VERSIONS_REFUSED =
  'conclusion versions drop refused: study data exists (set ALLOW_STUDY_DATA_DROP=1)';
/** BIB-55's study thread columns migration. */
const THREAD_MIGRATION = '20261115001324_add_study_event_thread_columns.ts';
const THREAD_REFUSED =
  'study event thread columns drop refused: study data exists (set ALLOW_STUDY_DATA_DROP=1)';
/** BIB-39/40's AI migration. */
const AI_MIGRATION = '20261115020000_add_ai_jobs_and_consent.ts';
const AI_REFUSED = 'AI data drop refused: study data exists (set ALLOW_STUDY_DATA_DROP=1)';
/** BIB-62's established observations migration. */
const ESTABLISHED_OBSERVATIONS_MIGRATION = '20261115120001_allow_established_observations.ts';
const ESTABLISHED_OBSERVATIONS_REFUSED =
  'established observations drop refused: study data exists (set ALLOW_STUDY_DATA_DROP=1)';
/** BIB-31's edge deleted-with migration. */
const DELETED_WITH_MIGRATION = '20261115120002_add_edge_deleted_with_node.ts';
const DELETED_WITH_REFUSED =
  'edge deleted-with drop refused: study data exists (set ALLOW_STUDY_DATA_DROP=1)';
/** BIB-33 / BIB-34's sessions and saved resume context migration. */
const SESSIONS_MIGRATION = '20261115130000_add_study_sessions_and_resume_context.ts';
const SESSIONS_REFUSED =
  'study session drop refused: study data exists (set ALLOW_STUDY_DATA_DROP=1)';
/** BIB-47's export files and BIB-48's account deletion migrations. */
const EXPORT_MIGRATION = '20261115140000_create_export_file.ts';
const ACCOUNT_DELETION_MIGRATION = '20261115140001_add_account_deletion.ts';
const ACCOUNT_DELETION_REFUSED =
  'account deletion drop refused: accounts or deletion tombstones exist (set ALLOW_STUDY_DATA_DROP=1)';
/** BIB-57's node derived-from-note migration. */
const DERIVED_FROM_MIGRATION = '20261115140057_add_node_derived_from_note.ts';
const DERIVED_FROM_REFUSED =
  'node derived-from drop refused: study data exists (set ALLOW_STUDY_DATA_DROP=1)';
/** BIB-41/42's AI suggestions migration. */
const SUGGESTIONS_MIGRATION = '20261115150000_add_ai_suggestions.ts';
const SUGGESTIONS_REFUSED =
  'AI suggestions drop refused: study data exists (set ALLOW_STUDY_DATA_DROP=1)';
/** BIB-43/44/45's AI insights migration (summaries, tension/question/passage proposals). */
const INSIGHTS_MIGRATION = '20261115160000_add_ai_insights.ts';
const INSIGHTS_REFUSED =
  'AI insights drop refused: study data exists (set ALLOW_STUDY_DATA_DROP=1)';
/** BIB-50's operational request metrics: derived counters, so its `down` needs no opt-in. */
const OPS_METRICS_MIGRATION = '20261115170000_create_operational_request_metric.ts';
/** The study scene's node pictures migration. */
const PICTURES_MIGRATION = '20261228120000_add_node_pictures.ts';
const PICTURES_REFUSED =
  'node picture drop refused: pictures are stored (set ALLOW_STUDY_DATA_DROP=1)';
/** The password sign-in migration: a password can be chosen again, so its `down` needs no opt-in. */
const PASSWORD_MIGRATION = '20261228160000_create_user_password.ts';
const GOOGLE_MIGRATION = '20261228230000_add_google_sign_in.ts';
const TWO_STEP_MIGRATION = '20261228220000_create_user_two_step.ts';
const MOVED_AI_EDGES_MIGRATION = '20261228200000_allow_moved_ai_edges.ts';
const MOVED_AI_EDGES_REFUSED =
  'moved AI edges drop refused: study data exists (set ALLOW_STUDY_DATA_DROP=1)';

/** ADR 0003's drafts from a chat with Claude. */
const CHAT_DRAFTS_MIGRATION = '20261230090000_add_chat_drafts.ts';
const CHAT_DRAFTS_REFUSED =
  'chat drafts drop refused: study data exists (set ALLOW_STUDY_DATA_DROP=1)';

/** A duplicated study's AI links, which have no suggestion of their own. */
const COPIED_AI_EDGES_MIGRATION = '20261230200000_allow_copied_ai_edges.ts';
const COPIED_AI_EDGES_REFUSED =
  'copied AI edges drop refused: study data exists (set ALLOW_STUDY_DATA_DROP=1)';

/** Published studies (ADR 0004): the drafts are the user's writing. */
const PUBLICATION_MIGRATION = '20261231090000_create_study_publication.ts';
const PUBLICATION_REFUSED =
  'study publication drop refused: study data exists (set ALLOW_STUDY_DATA_DROP=1)';

const DOMAIN_TABLES = [
  'account_deletion',
  'ai_job',
  'ai_result',
  'ai_suggestion',
  'annotation',
  'auth_challenge',
  'auth_session',
  'bible_book',
  'bible_edition',
  'bible_superscription',
  'bible_verse',
  'claude_connection',
  'context_manifest',
  'export_file',
  'mutation_receipt',
  'node_version',
  'node_version_evidence',
  'note',
  'note_version',
  'notification_email',
  'scripture_reference',
  'study',
  'study_ai_setting',
  'study_branch',
  'study_branch_member',
  'study_edge',
  'study_event',
  'study_node',
  'study_node_picture',
  'study_node_position',
  'study_publication',
  'study_summary',
  'study_summary_schedule',
  'study_tag',
  'study_view_state',
  'tag',
  'user',
  'user_password',
  'user_recovery_code',
  'user_two_step',
];

async function publicTables(db: Database, names: string[]): Promise<string[]> {
  const rows = await db.query<{ tablename: string }>(
    `SELECT tablename FROM pg_tables
     WHERE schemaname = 'public' AND tablename = ANY($1)
     ORDER BY tablename`,
    { bind: [names], type: QueryTypes.SELECT },
  );
  return rows.map((r) => r.tablename);
}

async function recordedMigrations(db: Database): Promise<string[]> {
  const rows = await db.query<{ name: string }>(`SELECT name FROM "SequelizeMeta" ORDER BY name`, {
    type: QueryTypes.SELECT,
  });
  return rows.map((r) => r.name);
}

/**
 * Automated migration-reversibility check (AGENTS.md: "Migrations must be reversible"). Runs every
 * migration's `down` back to zero, checks the schema and SequelizeMeta are really empty, then
 * `up` back to latest and checks everything is back and recorded. Restores "latest" afterward so
 * later test files in this run still see the tables, and re-imports the Bible corpus the drop
 * removed (readiness needs it). Note: dropping to zero also clears any rows earlier runs left
 * behind in the test database.
 */
describe('migration reversibility', () => {
  let db: Database;

  beforeAll(() => {
    db = createDatabase(loadEnv().DATABASE_URL);
  });

  afterAll(async () => {
    // Guarantee latest is restored even if an assertion above throws mid-test.
    await createMigrator(db).up();
    await importCorpora(db);
    await db.close();
  });

  const activeEditions = (): Promise<{ code: string }[]> =>
    db.query<{ code: string }>(
      'SELECT code FROM bible_edition WHERE activated_at IS NOT NULL ORDER BY code',
      { type: QueryTypes.SELECT },
    );

  async function columns(tables: string[]): Promise<string[]> {
    const rows = await db.query<{ c: string }>(
      `SELECT table_name || '.' || column_name AS c FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = ANY($1)
        ORDER BY 1`,
      { bind: [tables], type: QueryTypes.SELECT },
    );
    return rows.map((r) => r.c);
  }

  /** A user with one study holding everything BIB-19 creation writes. Returns the user id. */
  async function seedStudyData(): Promise<string> {
    const firstVerse = `
      SELECT v.edition_id, v.book_code, v.chapter, v.verse, v.chapter, v.verse
        FROM bible_verse v
        JOIN bible_edition e ON e.id = v.edition_id AND e.activated_at IS NOT NULL
       ORDER BY v.book_code, v.chapter, v.verse
       LIMIT 1`;
    await db.query(
      `INSERT INTO scripture_reference
         (edition_id, book_code, start_chapter, start_verse, end_chapter, end_verse)
       ${firstVerse}
       ON CONFLICT DO NOTHING`,
    );
    const [row] = await db.query<{ user_id: string }>(
      `WITH u AS (
         INSERT INTO "user" (normalized_email) VALUES (gen_random_uuid() || '@example.test')
         RETURNING id
       ), s AS (
         INSERT INTO study (owner_id, title, starting_reference_id)
         SELECT u.id, 'Seeded', r.id
           FROM u, scripture_reference r
          WHERE (r.edition_id, r.book_code, r.start_chapter, r.start_verse, r.end_chapter, r.end_verse)
                = (${firstVerse})
         RETURNING id, owner_id, starting_reference_id
       ), q AS (
         INSERT INTO study_node (study_id, owner_id, type, origin, title, question_status)
         SELECT s.id, s.owner_id, 'question', 'user', 'Seeded question', 'open' FROM s
         RETURNING id, study_id, owner_id
       ), p AS (
         INSERT INTO study_node (study_id, owner_id, type, origin, scripture_reference_id)
         SELECT s.id, s.owner_id, 'scripture', 'scripture', s.starting_reference_id FROM s
       ), b AS (
         INSERT INTO study_branch (study_id, owner_id, root_node_id)
         SELECT q.study_id, q.owner_id, q.id FROM q
       )
       SELECT id AS user_id FROM u`,
      { type: QueryTypes.SELECT },
    );
    if (!row) throw new Error('seed returned nothing');
    await db.query(
      `UPDATE study s SET original_question_node_id = n.id, main_question_node_id = n.id
         FROM study_node n
        WHERE n.study_id = s.id AND n.type = 'question' AND s.owner_id = $1`,
      { bind: [row.user_id] },
    );
    // What BIB-20 editing writes: a pin, a description, and a tag on the study.
    await db.query(
      `WITH t AS (
         INSERT INTO tag (owner_id, name, normalized_name) VALUES ($1, 'Seeded', 'seeded')
         RETURNING id, owner_id
       ), s AS (
         UPDATE study SET pinned_at = now(), description = 'Seeded description'
          WHERE owner_id = $1 RETURNING id, owner_id
       )
       INSERT INTO study_tag (study_id, owner_id, tag_id)
       SELECT s.id, s.owner_id, t.id FROM s, t`,
      { bind: [row.user_id] },
    );
    return row.user_id;
  }

  it('refuses each study and user table drop without the study-data opt-in while rows exist', async () => {
    const userId = await seedStudyData();
    const migrator = createMigrator(db);
    // Past the corpus with only the corpus opt-in fails at BIB-19 already; with both, down to just
    // after the BIB-9 tables. Their own guards are then checked one by one below.
    try {
      await withAllDropsAllowed(() =>
        migrator.down({ to: '20261001000001_create_auth_challenge.ts' }),
      );
      for (const [migration, message] of [
        ['20260930200004_create_study_event.ts', 'study_event drop refused: study events exist'],
        ['20260930200003_create_study_node.ts', 'study_node drop refused: study nodes exist'],
        ['20260930200002_create_study.ts', 'study drop refused: studies exist'],
        ['20260930200001_create_user.ts', 'user drop refused: users exist'],
      ] as const) {
        if (migration === '20260930200004_create_study_event.ts') {
          await db.query(
            `INSERT INTO study_event (study_id, owner_id, sequence, event_type)
             SELECT id, owner_id, 1, 'seeded' FROM study WHERE owner_id = $1`,
            { bind: [userId] },
          );
        }
        const before = await recordedMigrations(db);
        expect(before.at(-1)).toBe(migration);
        const error = await migrator.down().catch((e: unknown) => e);
        expect((error as { cause?: unknown }).cause).toMatchObject({
          message: `${message} (set ALLOW_STUDY_DATA_DROP=1)`,
          parent: expect.objectContaining({ code: '23000' }),
        });
        expect(await recordedMigrations(db)).toStrictEqual(before);
        await withStudyDataDropAllowed(() => migrator.down());
      }
      expect(await recordedMigrations(db)).toStrictEqual([]);
    } finally {
      await migrator.up();
      // One translation is enough for the tests below, and quicker; `afterAll` brings back both.
      await importCorpus(db, readCorpusArtifact(ENGWEBP_RELEASE), ENGWEBP_RELEASE);
    }
  });

  it('refuses at the first destructive step from latest toward the corpus while study data exists, changing nothing', async () => {
    const userId = await seedStudyData();
    const migrator = createMigrator(db);
    const studyData = async (): Promise<unknown[]> =>
      db.query(
        `SELECT s.title, s.starting_reference_id, s.original_question_node_id,
                s.main_question_node_id, s.pinned_at, s.description, n.type,
                n.title AS node_title, n.question_status, n.scripture_reference_id,
                b.root_node_id, t.name AS tag_name
           FROM study s
           JOIN study_node n ON n.study_id = s.id
           JOIN study_branch b ON b.study_id = s.id
           JOIN study_tag st ON st.study_id = s.id
           JOIN tag t ON t.id = st.tag_id
          WHERE s.owner_id = $1
          ORDER BY n.type`,
        { bind: [userId], type: QueryTypes.SELECT },
      );
    try {
      // Everything from BIB-50's metrics table on holds no study data here (no picture is stored), so
      // those `down`s run without the opt-in; take them down first so the newest remaining step is
      // the first destructive one.
      await migrator.down({ to: OPS_METRICS_MIGRATION });
      const before = await recordedMigrations(db);
      expect(before).toStrictEqual(
        shippedMigrationNames().filter((name) => name < OPS_METRICS_MIGRATION),
      );
      const tablesBefore = await publicTables(db, DOMAIN_TABLES);
      const columnsBefore = await columns([
        'study',
        'study_node',
        'study_branch',
        'tag',
        'study_tag',
      ]);
      const dataBefore = await studyData();
      expect(dataBefore).toHaveLength(2);
      // An event too, as every real study has one.
      await db.query(
        `INSERT INTO study_event (study_id, owner_id, sequence, event_type)
         SELECT id, owner_id, 1, 'seeded' FROM study WHERE owner_id = $1`,
        { bind: [userId] },
      );

      // No opt-in at all: the newest migration (BIB-43/44/45's AI insights) is the first `down`
      // toward the corpus and refuses before anything commits.
      const error = await migrator.down({ to: CORPUS_MIGRATION }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      expect((error as { cause?: unknown }).cause).toMatchObject({
        message: INSIGHTS_REFUSED,
        parent: expect.objectContaining({ code: '23000' }),
      });
      expect(await recordedMigrations(db)).toStrictEqual(before);
      expect(await publicTables(db, DOMAIN_TABLES)).toStrictEqual(tablesBefore);
      expect(
        await columns(['study', 'study_node', 'study_branch', 'tag', 'study_tag']),
      ).toStrictEqual(columnsBefore);
      expect(await studyData()).toStrictEqual(dataBefore);
    } finally {
      await db.query(`DELETE FROM "user" WHERE id = $1`, { bind: [userId] });
      await migrator.up();
    }
  });

  it('reverts and re-applies the AI suggestions and edge provenance (BIB-41/42) only with the study-data opt-in', async () => {
    const userId = await seedStudyData();
    const migrator = createMigrator(db);
    const provenance = async () =>
      (await columns(['study_edge', 'ai_job'])).filter((column) =>
        ['study_edge.suggestion_id', 'study_edge.accepted_by', 'ai_job.input'].includes(column),
      );
    try {
      // The newer AI insights step (BIB-43/44/45) goes down first.
      await withStudyDataDropAllowed(() => migrator.down({ to: INSIGHTS_MIGRATION }));
      const before = await recordedMigrations(db);
      expect(before.at(-1)).toBe(SUGGESTIONS_MIGRATION);
      const refused = await migrator.down().catch((e: unknown) => e);
      expect((refused as { cause?: unknown }).cause).toMatchObject({
        message: SUGGESTIONS_REFUSED,
        parent: expect.objectContaining({ code: '23000' }),
      });
      expect(await recordedMigrations(db)).toStrictEqual(before);

      await withStudyDataDropAllowed(() => migrator.down());
      expect(await publicTables(db, ['ai_suggestion'])).toStrictEqual([]);
      expect(await provenance()).toStrictEqual([]);
      await migrator.up();
      expect(await publicTables(db, ['ai_suggestion'])).toStrictEqual(['ai_suggestion']);
      expect(await provenance()).toStrictEqual([
        'ai_job.input',
        'study_edge.accepted_by',
        'study_edge.suggestion_id',
      ]);
    } finally {
      await db.query(`DELETE FROM "user" WHERE id = $1`, { bind: [userId] });
      await migrator.up();
    }
  });

  it('reverts and re-applies the operational request metrics (BIB-50) without the opt-in; the table and its CHECKs come back', async () => {
    const migrator = createMigrator(db);
    const checks = async () =>
      db.query<{ name: string }>(
        `SELECT conname AS name FROM pg_constraint
          WHERE conname LIKE 'operational\\_request\\_metric%' ORDER BY conname`,
        { type: QueryTypes.SELECT },
      );
    try {
      // The newer password and node pictures steps go down first; with no picture stored, neither
      // needs the opt-in.
      await migrator.down({ to: PICTURES_MIGRATION });
      const before = await recordedMigrations(db);
      expect(before.at(-1)).toBe(OPS_METRICS_MIGRATION);
      const checksBefore = await checks();
      expect(checksBefore.map((row) => row.name)).toStrictEqual([
        'operational_request_metric_counts_check',
        'operational_request_metric_histogram_check',
        'operational_request_metric_label_check',
        'operational_request_metric_minute_check',
        'operational_request_metric_pkey',
      ]);
      await migrator.down();
      expect(await publicTables(db, ['operational_request_metric'])).toStrictEqual([]);
      await migrator.up();
      expect(await recordedMigrations(db)).toStrictEqual(shippedMigrationNames());
      expect(await publicTables(db, ['operational_request_metric'])).toStrictEqual([
        'operational_request_metric',
      ]);
      expect(await checks()).toStrictEqual(checksBefore);
    } finally {
      await migrator.up();
    }
  });

  it('reverts Google and two-step sign-in while their emails wait to be sent, dropping only those', async () => {
    const migrator = createMigrator(db);
    const [user] = await db.query<{ id: string }>(
      `WITH u AS (
         INSERT INTO "user" (normalized_email) VALUES ('two-step@example.test') RETURNING id
       ), n AS (
         INSERT INTO notification_email (user_id, kind, recipient)
         SELECT u.id, k, 'two-step@example.test'
           FROM u, unnest(ARRAY['google_connected', 'google_disconnected', 'two_step_on',
                                'two_step_off', 'password_changed']) k
       )
       SELECT id FROM u`,
      { type: QueryTypes.SELECT },
    );
    const kinds = async () =>
      (
        await db.query<{ kind: string }>(
          'SELECT kind FROM notification_email WHERE user_id = $1 ORDER BY kind',
          { bind: [user?.id], type: QueryTypes.SELECT },
        )
      ).map(({ kind }) => kind);
    try {
      await migrator.down({ to: GOOGLE_MIGRATION });
      expect(await columns(['user'])).not.toContain('user.google_subject');
      expect(await kinds()).toStrictEqual(['password_changed', 'two_step_off', 'two_step_on']);
      await migrator.down({ to: TWO_STEP_MIGRATION });
      expect(await publicTables(db, ['user_two_step', 'user_recovery_code'])).toStrictEqual([]);
      expect(await kinds()).toStrictEqual(['password_changed']);
      await migrator.up();
      expect(await publicTables(db, ['user_two_step', 'user_recovery_code'])).toStrictEqual([
        'user_recovery_code',
        'user_two_step',
      ]);
    } finally {
      await migrator.up();
      await db.query('DELETE FROM "user" WHERE id = $1', { bind: [user?.id] });
    }
  });

  it('reverts and re-applies the chat drafts (ADR 0003): refused while a draft exists, and with the opt-in only the drafts and their links go', async () => {
    const userId = await seedStudyData();
    const migrator = createMigrator(db);
    const count = async (table: string) => {
      const [row] = await db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM ${table} WHERE owner_id = $1`,
        { bind: [userId], type: QueryTypes.SELECT },
      );
      return row?.n;
    };
    try {
      await migrator.down({ to: CHAT_DRAFTS_MIGRATION });
      expect(await publicTables(db, ['claude_connection'])).toStrictEqual([]);
      await migrator.up();
      await db.query(
        `WITH nodes AS (
           INSERT INTO study_node (study_id, owner_id, type, origin, body)
           SELECT s.id, s.owner_id, 'thought', 'ai', b
             FROM study s, unnest(ARRAY['One', 'Two']) b
            WHERE s.owner_id = $1 AND s.id = (SELECT min(id::text)::uuid FROM study WHERE owner_id = $1)
           RETURNING id, study_id, owner_id, body
         ), ids AS (
           SELECT a.study_id, a.owner_id, a.id AS source, b.id AS target,
                  gen_random_uuid() AS suggestion, gen_random_uuid() AS edge
             FROM nodes a JOIN nodes b ON a.body = 'One' AND b.body = 'Two'
         ), draft AS (
           INSERT INTO ai_suggestion (id, study_id, owner_id, capability, status, source_node_id,
                                      target_node_id, edge_type, proposal_json, signature,
                                      basis_content_revision, dependency_versions, model_id,
                                      prompt_version, decided_at, decided_by, accepted_edge_id)
           SELECT suggestion, study_id, owner_id, 'chat_links', 'accepted', source, target,
                  'supports', '{}', 's', 1, '{}', 'm', 'p', now(), owner_id, edge FROM ids
         )
         INSERT INTO study_edge (id, study_id, owner_id, source_node_id, target_node_id, type,
                                 origin, suggestion_id, accepted_by)
         SELECT edge, study_id, owner_id, source, target, 'supports', 'ai', suggestion, owner_id
           FROM ids`,
        { bind: [userId] },
      );
      const [nodes, edges] = [await count('study_node'), await count('study_edge')];
      const refused = await migrator.down({ to: CHAT_DRAFTS_MIGRATION }).catch((e: unknown) => e);
      expect((refused as { cause?: unknown }).cause).toMatchObject({
        message: CHAT_DRAFTS_REFUSED,
        parent: expect.objectContaining({ code: '23000' }),
      });
      await withStudyDataDropAllowed(() => migrator.down({ to: CHAT_DRAFTS_MIGRATION }));
      expect(await count('ai_suggestion')).toBe(0);
      expect(await count('study_node')).toBe(nodes);
      expect(await count('study_edge')).toBe((edges ?? 0) - 1);
      await migrator.up();
      expect(await recordedMigrations(db)).toStrictEqual(shippedMigrationNames());
    } finally {
      await db.query(`DELETE FROM "user" WHERE id = $1`, { bind: [userId] });
      await migrator.up();
    }
  });

  it('reverts and re-applies copied AI links: refused while one exists, and with the opt-in only those go', async () => {
    const userId = await seedStudyData();
    const migrator = createMigrator(db);
    const check = async () =>
      (
        await db.query<{ definition: string }>(
          `SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint
            WHERE conname = 'study_edge_ai_provenance_check'`,
          { type: QueryTypes.SELECT },
        )
      ).map((row) => row.definition);
    const origins = async () =>
      (
        await db.query<{ origin: string }>(
          `SELECT origin FROM study_edge WHERE owner_id = $1 ORDER BY origin`,
          { bind: [userId], type: QueryTypes.SELECT },
        )
      ).map((row) => row.origin);
    try {
      const relaxed = await check();
      const seeded = await origins();
      // No copied link yet: no opt-in is needed.
      await migrator.down({ to: COPIED_AI_EDGES_MIGRATION });
      const strict = await check();
      expect(strict).toHaveLength(1);
      expect(strict).not.toStrictEqual(relaxed);
      await migrator.up();
      expect(await check()).toStrictEqual(relaxed);

      await db.query(
        `INSERT INTO study_edge (study_id, owner_id, source_node_id, target_node_id, type, origin,
                                 accepted_by)
         SELECT p.study_id, p.owner_id, p.id, q.id, 'explains', 'ai', p.owner_id
           FROM study_node p JOIN study_node q ON q.study_id = p.study_id AND q.type = 'question'
          WHERE p.owner_id = $1 AND p.type = 'scripture' LIMIT 1`,
        { bind: [userId] },
      );
      expect(await origins()).toStrictEqual(['ai', ...seeded]);
      const refused = await migrator
        .down({ to: COPIED_AI_EDGES_MIGRATION })
        .catch((e: unknown) => e);
      expect((refused as { cause?: unknown }).cause).toMatchObject({
        message: COPIED_AI_EDGES_REFUSED,
        parent: expect.objectContaining({ code: '23000' }),
      });
      await withStudyDataDropAllowed(() => migrator.down({ to: COPIED_AI_EDGES_MIGRATION }));
      expect(await origins()).toStrictEqual(seeded);
      expect(await check()).toStrictEqual(strict);
      await migrator.up();
      expect(await recordedMigrations(db)).toStrictEqual(shippedMigrationNames());
    } finally {
      await db.query(`DELETE FROM "user" WHERE id = $1`, { bind: [userId] });
      await migrator.up();
    }
  });

  it('reverts and re-applies published studies: refused while a draft exists, dropped with the opt-in', async () => {
    const userId = await seedStudyData();
    const migrator = createMigrator(db);
    try {
      // Nothing saved yet: no opt-in is needed.
      await migrator.down({ to: PUBLICATION_MIGRATION });
      expect(await publicTables(db, ['study_publication'])).toStrictEqual([]);
      await migrator.up();
      await db.query(
        `INSERT INTO study_publication (study_id, owner_id, choices)
         SELECT id, owner_id, '{}' FROM study WHERE owner_id = $1`,
        { bind: [userId] },
      );
      const refused = await migrator.down({ to: PUBLICATION_MIGRATION }).catch((e: unknown) => e);
      expect((refused as { cause?: unknown }).cause).toMatchObject({
        message: PUBLICATION_REFUSED,
        parent: expect.objectContaining({ code: '23000' }),
      });
      await withStudyDataDropAllowed(() => migrator.down({ to: PUBLICATION_MIGRATION }));
      expect(await publicTables(db, ['study_publication'])).toStrictEqual([]);
      await migrator.up();
      expect(await recordedMigrations(db)).toStrictEqual(shippedMigrationNames());
    } finally {
      await db.query(`DELETE FROM "user" WHERE id = $1`, { bind: [userId] });
      await migrator.up();
    }
  });

  it('reverts and re-applies the AI insights (BIB-43/44/45) only with the study-data opt-in', async () => {
    const userId = await seedStudyData();
    const migrator = createMigrator(db);
    const acceptedNode = async () =>
      (await columns(['ai_suggestion'])).filter((column) =>
        ['ai_suggestion.accepted_node_id'].includes(column),
      );
    try {
      // The newer password, node pictures and operational metrics (BIB-50) steps go down first;
      // none needs the opt-in here.
      await migrator.down({ to: OPS_METRICS_MIGRATION });
      const before = await recordedMigrations(db);
      expect(before.at(-1)).toBe(INSIGHTS_MIGRATION);
      const refused = await migrator.down().catch((e: unknown) => e);
      expect((refused as { cause?: unknown }).cause).toMatchObject({
        message: INSIGHTS_REFUSED,
        parent: expect.objectContaining({ code: '23000' }),
      });
      expect(await recordedMigrations(db)).toStrictEqual(before);

      await withStudyDataDropAllowed(() => migrator.down());
      expect(await publicTables(db, ['study_summary', 'study_summary_schedule'])).toStrictEqual([]);
      expect(await acceptedNode()).toStrictEqual([]);
      await migrator.up();
      expect(await recordedMigrations(db)).toStrictEqual(shippedMigrationNames());
      expect(await publicTables(db, ['study_summary', 'study_summary_schedule'])).toStrictEqual([
        'study_summary',
        'study_summary_schedule',
      ]);
      expect(await acceptedNode()).toStrictEqual(['ai_suggestion.accepted_node_id']);
    } finally {
      await db.query(`DELETE FROM "user" WHERE id = $1`, { bind: [userId] });
      await migrator.up();
    }
  });

  it('reverts and re-applies the AI tables and consent columns (BIB-39/40) only with the study-data opt-in', async () => {
    const userId = await seedStudyData();
    const migrator = createMigrator(db);
    const aiTables = ['ai_job', 'ai_result', 'context_manifest', 'study_ai_setting'];
    const aiUserColumns = async () =>
      (await columns(['user'])).filter((column) => column.startsWith('user.ai_'));
    try {
      // Later migrations (BIB-62's, BIB-31's and BIB-41/42's) step down first.
      await withStudyDataDropAllowed(() =>
        migrator.down({ to: ESTABLISHED_OBSERVATIONS_MIGRATION }),
      );
      const before = await recordedMigrations(db);
      expect(before.at(-1)).toBe(AI_MIGRATION);
      const refused = await migrator.down().catch((e: unknown) => e);
      expect((refused as { cause?: unknown }).cause).toMatchObject({
        message: AI_REFUSED,
        parent: expect.objectContaining({ code: '23000' }),
      });
      expect(await recordedMigrations(db)).toStrictEqual(before);

      await withStudyDataDropAllowed(() => migrator.down());
      expect(await publicTables(db, aiTables)).toStrictEqual([]);
      expect(await aiUserColumns()).toStrictEqual([]);
      // The next step down (BIB-55's thread columns) keeps its own guard.
      await db.query(
        `INSERT INTO study_event (study_id, owner_id, sequence, event_type)
         SELECT id, owner_id, 1, 'seeded' FROM study WHERE owner_id = $1`,
        { bind: [userId] },
      );
      const threadRefused = await migrator.down().catch((e: unknown) => e);
      expect((threadRefused as { cause?: unknown }).cause).toMatchObject({
        message: THREAD_REFUSED,
      });
      await migrator.up();
      expect(await publicTables(db, aiTables)).toStrictEqual(aiTables);
      expect(await aiUserColumns()).toStrictEqual([
        'user.ai_consent_version',
        'user.ai_consented_at',
        'user.ai_enabled',
        'user.ai_settings_revision',
      ]);
    } finally {
      await db.query(`DELETE FROM "user" WHERE id = $1`, { bind: [userId] });
      await migrator.up();
    }
  });

  it('reverts and re-applies the study lifecycle (BIB-22): states survive, dates are backfilled, and the constraint, trigger and purge index come back', async () => {
    const userId = await seedStudyData();
    const migrator = createMigrator(db);
    const lifecycles = async () =>
      db.query<{ lifecycle: string; archived: boolean; deleted: boolean }>(
        `SELECT lifecycle, archived_at = updated_at AS archived, deleted_at = updated_at AS deleted
           FROM study WHERE owner_id = $1 ORDER BY lifecycle`,
        { bind: [userId], type: QueryTypes.SELECT },
      );
    try {
      // One archived and one trashed study (the seed has an active one).
      await db.query(
        `INSERT INTO study (owner_id, title, lifecycle, archived_at)
         VALUES ($1, 'Archived', 'archived', now())`,
        { bind: [userId] },
      );
      await db.query(
        `INSERT INTO study (owner_id, title, lifecycle, deleted_at)
         VALUES ($1, 'Trashed', 'trashed', now())`,
        { bind: [userId] },
      );
      const purgeIndex = async () =>
        db.query<{ indexdef: string }>(
          `SELECT indexdef FROM pg_indexes WHERE indexname = 'study_trash_purge_idx'`,
          { type: QueryTypes.SELECT },
        );
      await withStudyDataDropAllowed(() => migrator.down({ to: LIFECYCLE_MIGRATION }));
      expect(await columns(['study'])).not.toContain('study.archived_at');
      expect(await purgeIndex()).toStrictEqual([]);
      await migrator.up();
      expect(await purgeIndex()).toStrictEqual([
        {
          indexdef:
            "CREATE INDEX study_trash_purge_idx ON public.study USING btree (deleted_at, id) WHERE (lifecycle = 'trashed'::text)",
        },
      ]);
      expect(await lifecycles()).toStrictEqual([
        { lifecycle: 'active', archived: null, deleted: null },
        { lifecycle: 'archived', archived: true, deleted: null },
        { lifecycle: 'trashed', archived: null, deleted: true },
      ]);
      const refused = await db
        .query(
          `UPDATE study SET lifecycle = 'active', deleted_at = NULL WHERE owner_id = $1 AND lifecycle = 'archived'`,
          {
            bind: [userId],
          },
        )
        .catch((e: unknown) => e);
      expect(refused).toMatchObject({ parent: expect.objectContaining({ code: '23514' }) });
      const transition = await db
        .query(
          `UPDATE study SET lifecycle = 'archived', archived_at = now(), deleted_at = NULL
            WHERE owner_id = $1 AND lifecycle = 'trashed'`,
          { bind: [userId] },
        )
        .catch((e: unknown) => e);
      expect(transition).toMatchObject({
        message: 'study lifecycle transition refused',
        parent: expect.objectContaining({ code: '23000' }),
      });
    } finally {
      await db.query(`DELETE FROM "user" WHERE id = $1`, { bind: [userId] });
      await migrator.up();
    }
  });

  it('reverts and re-applies branch membership (BIB-60) only with the study-data opt-in; the member table, the branch revision and keys come back, and branches stay', async () => {
    const userId = await seedStudyData();
    const migrator = createMigrator(db);
    const membershipSchema = async () =>
      db.query<{ name: string }>(
        `SELECT conname AS name FROM pg_constraint
          WHERE conrelid IN ('study_branch'::regclass, 'study_branch_member'::regclass)
         UNION ALL
         SELECT indexname FROM pg_indexes
          WHERE tablename IN ('study_branch', 'study_branch_member')
          ORDER BY name`,
        { type: QueryTypes.SELECT },
      );
    const branches = async () =>
      db.query(
        `SELECT b.root_node_id FROM study_branch b JOIN study s ON s.id = b.study_id
          WHERE s.owner_id = $1 ORDER BY b.root_node_id`,
        { bind: [userId], type: QueryTypes.SELECT },
      );
    try {
      // A second branch at the seeded passage, with the seeded question as its member.
      await db.query(
        `INSERT INTO study_branch (study_id, owner_id, root_node_id, revision)
         SELECT study_id, owner_id, id, 3 FROM study_node WHERE owner_id = $1 AND type = 'scripture'`,
        { bind: [userId], type: QueryTypes.INSERT },
      );
      await db.query(
        `INSERT INTO study_branch_member (study_id, owner_id, branch_id, node_id)
         SELECT b.study_id, b.owner_id, b.id, q.id
           FROM study_branch b
           JOIN study_node p ON p.id = b.root_node_id AND p.type = 'scripture'
           JOIN study_node q ON q.study_id = b.study_id AND q.type = 'question'
          WHERE b.owner_id = $1`,
        { bind: [userId], type: QueryTypes.INSERT },
      );
      // Past BIB-30's step (which refuses first, from latest), the membership's own guard refuses.
      await withStudyDataDropAllowed(() => migrator.down({ to: VERSIONS_MIGRATION }));
      const schemaBefore = await membershipSchema();
      expect(schemaBefore.map((row) => row.name)).toStrictEqual([
        'study_branch_member_branch_fk',
        'study_branch_member_node_fk',
        'study_branch_member_node_idx',
        'study_branch_member_pkey',
        'study_branch_member_pkey',
        'study_branch_member_study_owner_fk',
        'study_branch_owner_id_study_id_id_key',
        'study_branch_owner_id_study_id_id_key',
        'study_branch_pkey',
        'study_branch_pkey',
        'study_branch_revision_check',
        'study_branch_root_key',
        'study_branch_root_key',
        'study_branch_root_node_fk',
        'study_branch_study_id_idx',
        'study_branch_study_owner_fk',
      ]);
      const branchesBefore = await branches();
      expect(branchesBefore).toHaveLength(2);
      const before = await recordedMigrations(db);
      expect(before.at(-1)).toBe(MEMBERSHIP_MIGRATION);
      const refused = await migrator.down().catch((e: unknown) => e);
      expect((refused as { cause?: unknown }).cause).toMatchObject({
        message: MEMBERSHIP_REFUSED,
        parent: expect.objectContaining({ code: '23000' }),
      });
      expect(await recordedMigrations(db)).toStrictEqual(before);
      expect(await publicTables(db, ['study_branch_member'])).toStrictEqual([
        'study_branch_member',
      ]);

      await withStudyDataDropAllowed(() => migrator.down());
      expect(await publicTables(db, ['study_branch_member'])).toStrictEqual([]);
      expect(await columns(['study_branch'])).not.toContain('study_branch.revision');
      expect(await branches()).toStrictEqual(branchesBefore);
      expect(await recordedMigrations(db)).toStrictEqual(before.slice(0, -1));
      await migrator.up();
      expect(await membershipSchema()).toStrictEqual(schemaBefore);
      expect(await branches()).toStrictEqual(branchesBefore);
    } finally {
      await db.query(`DELETE FROM "user" WHERE id = $1`, { bind: [userId] });
      await migrator.up();
    }
  });

  it('reverts and re-applies conclusion versions (BIB-30) only with the study-data opt-in; up backfills version 1 for an existing conclusion, and the tables, keys, edge key and marker column come back', async () => {
    const userId = await seedStudyData();
    const migrator = createMigrator(db);
    const versionSchema = async () =>
      db.query<{ name: string }>(
        `SELECT conname AS name FROM pg_constraint
          WHERE conrelid IN ('node_version'::regclass, 'node_version_evidence'::regclass,
                             'study_edge'::regclass)
            AND (conname LIKE '%\\_key' OR conname LIKE 'node\\_version%')
          UNION ALL
         SELECT indexname FROM pg_indexes WHERE tablename LIKE 'node\\_version%'
          UNION ALL
         SELECT tgname FROM pg_trigger WHERE tgname LIKE 'node\\_version%'
          UNION ALL
         SELECT 'study_node.' || column_name FROM information_schema.columns
          WHERE table_name = 'study_node' AND column_name = 'established_at'
          ORDER BY name`,
        { type: QueryTypes.SELECT },
      );
    try {
      // Past the AI step (newer, and refusing first from latest) with the opt-in.
      await withStudyDataDropAllowed(() => migrator.down({ to: AI_MIGRATION }));
      const schemaBefore = await versionSchema();
      expect(schemaBefore.map((row) => row.name)).toContain('node_version_evidence_edge_fk');
      // Later migrations (BIB-55's, BIB-62's and BIB-31's) step down first.
      await withStudyDataDropAllowed(() => migrator.down({ to: THREAD_MIGRATION }));
      const before = await recordedMigrations(db);
      expect(before.at(-1)).toBe(VERSIONS_MIGRATION);
      const refused = await migrator.down().catch((e: unknown) => e);
      expect((refused as { cause?: unknown }).cause).toMatchObject({
        message: VERSIONS_REFUSED,
        parent: expect.objectContaining({ code: '23000' }),
      });
      expect(await recordedMigrations(db)).toStrictEqual(before);
      expect(await publicTables(db, ['node_version', 'node_version_evidence'])).toStrictEqual([
        'node_version',
        'node_version_evidence',
      ]);

      await withStudyDataDropAllowed(() => migrator.down());
      expect(await publicTables(db, ['node_version', 'node_version_evidence'])).toStrictEqual([]);
      expect(await columns(['study_node'])).not.toContain('study_node.established_at');
      // A conclusion written before versions existed (always tentative and unedited).
      await db.query(
        `INSERT INTO study_node (study_id, owner_id, type, origin, title, conclusion_status)
         SELECT id, owner_id, 'conclusion', 'user', 'Old conclusion', 'tentative'
           FROM study WHERE owner_id = $1`,
        { bind: [userId] },
      );
      await migrator.up();
      expect(
        await db.query(
          `SELECT v.version_number, v.action, v.statement, v.conclusion_status, v.established,
                  v.change_reason, v.created_at = n.created_at AS at_creation
             FROM node_version v JOIN study_node n ON n.id = v.node_id
            WHERE n.owner_id = $1`,
          { bind: [userId], type: QueryTypes.SELECT },
        ),
      ).toStrictEqual([
        {
          version_number: 1,
          action: 'created',
          statement: 'Old conclusion',
          conclusion_status: 'tentative',
          established: false,
          change_reason: null,
          at_creation: true,
        },
      ]);
      expect(await versionSchema()).toStrictEqual(schemaBefore);
    } finally {
      await db.query(`DELETE FROM "user" WHERE id = $1`, { bind: [userId] });
      await migrator.up();
    }
  });

  it('reverts and re-applies account deletion (BIB-48) only with the study-data opt-in, and export files (BIB-47); tombstones, the mark and the table come back', async () => {
    const userId = await seedStudyData();
    const migrator = createMigrator(db);
    try {
      // The newer BIB-57 and BIB-41/42 steps go down first.
      await withStudyDataDropAllowed(() => migrator.down({ to: DERIVED_FROM_MIGRATION }));
      const before = await recordedMigrations(db);
      expect(before.slice(-2)).toStrictEqual([EXPORT_MIGRATION, ACCOUNT_DELETION_MIGRATION]);
      const refused = await migrator.down().catch((e: unknown) => e);
      expect((refused as { cause?: unknown }).cause).toMatchObject({
        message: ACCOUNT_DELETION_REFUSED,
        parent: expect.objectContaining({ code: '23000' }),
      });
      expect(await recordedMigrations(db)).toStrictEqual(before);
      expect(await columns(['user'])).toContain('user.deletion_requested_at');

      await withStudyDataDropAllowed(() => migrator.down({ to: EXPORT_MIGRATION }));
      expect(await publicTables(db, ['account_deletion', 'export_file'])).toStrictEqual([]);
      expect(await columns(['user'])).not.toContain('user.deletion_requested_at');

      await migrator.up();
      expect(await publicTables(db, ['account_deletion', 'export_file'])).toStrictEqual([
        'account_deletion',
        'export_file',
      ]);
      expect(await columns(['user', 'account_deletion'])).toStrictEqual(
        expect.arrayContaining([
          'user.deletion_requested_at',
          'account_deletion.user_id',
          'account_deletion.requested_at',
          'account_deletion.purged_at',
        ]),
      );
      // The seeded account survived both directions.
      const survivors = await db.query(`SELECT 1 FROM "user" WHERE id = $1`, {
        bind: [userId],
        type: QueryTypes.SELECT,
      });
      expect(survivors).toHaveLength(1);
    } finally {
      await db.query(`DELETE FROM "user" WHERE id = $1`, { bind: [userId] });
      await migrator.up();
    }
  });

  it('reverts and re-applies the edge deleted-with column (BIB-31) and established observations (BIB-62) only with the study-data opt-in; the observation markers are cleared and the narrower CHECK comes back', async () => {
    const userId = await seedStudyData();
    const migrator = createMigrator(db);
    try {
      // Later migrations (BIB-33's sessions, BIB-47's, BIB-48's, BIB-57's and BIB-41/42's) step down first.
      await withStudyDataDropAllowed(() => migrator.down({ to: SESSIONS_MIGRATION }));
      const before = await recordedMigrations(db);
      expect(before.at(-1)).toBe(DELETED_WITH_MIGRATION);
      const refused = await migrator.down().catch((e: unknown) => e);
      expect((refused as { cause?: unknown }).cause).toMatchObject({
        message: DELETED_WITH_REFUSED,
        parent: expect.objectContaining({ code: '23000' }),
      });
      expect(await recordedMigrations(db)).toStrictEqual(before);
      await withStudyDataDropAllowed(() => migrator.down());
      expect(await columns(['study_edge'])).not.toContain('study_edge.deleted_with_node_id');
      expect((await recordedMigrations(db)).at(-1)).toBe(ESTABLISHED_OBSERVATIONS_MIGRATION);

      await db.query(
        `INSERT INTO study_node (study_id, owner_id, type, origin, body, observation_kind, established_at)
         SELECT id, owner_id, 'observation', 'user', 'Seeded', 'textual_observation', now()
           FROM study WHERE owner_id = $1`,
        { bind: [userId] },
      );
      const refusedToo = await migrator.down().catch((e: unknown) => e);
      expect((refusedToo as { cause?: unknown }).cause).toMatchObject({
        message: ESTABLISHED_OBSERVATIONS_REFUSED,
        parent: expect.objectContaining({ code: '23000' }),
      });
      await withStudyDataDropAllowed(() => migrator.down());
      expect(
        await db.query(
          `SELECT established_at FROM study_node WHERE owner_id = $1 AND type = 'observation'`,
          { bind: [userId], type: QueryTypes.SELECT },
        ),
      ).toStrictEqual([{ established_at: null }]);
      const narrower = await db
        .query(
          `UPDATE study_node SET established_at = now()
            WHERE owner_id = $1 AND type = 'observation'`,
          { bind: [userId] },
        )
        .catch((e: unknown) => e);
      expect(narrower).toMatchObject({ parent: expect.objectContaining({ code: '23514' }) });

      await migrator.up();
      expect(await recordedMigrations(db)).toStrictEqual(shippedMigrationNames());
      expect(await columns(['study_edge'])).toContain('study_edge.deleted_with_node_id');
    } finally {
      await db.query(`DELETE FROM "user" WHERE id = $1`, { bind: [userId] });
      await migrator.up();
    }
  });

  it('reverts and re-applies the node derived-from-note column (BIB-57) only with the study-data opt-in; the FK, CHECK and index come back', async () => {
    const userId = await seedStudyData();
    const migrator = createMigrator(db);
    const derivedSchema = async () =>
      db.query<{ name: string }>(
        `SELECT conname AS name FROM pg_constraint
          WHERE conrelid = 'study_node'::regclass AND conname LIKE 'study\\_node\\_derived%'
         UNION ALL
         SELECT indexname FROM pg_indexes WHERE indexname LIKE 'study\\_node\\_derived%'
          ORDER BY name`,
        { type: QueryTypes.SELECT },
      );
    try {
      // Past the newer suggestions step (BIB-41/42) with the opt-in.
      await withStudyDataDropAllowed(() => migrator.down({ to: SUGGESTIONS_MIGRATION }));
      const before = await recordedMigrations(db);
      expect(before.at(-1)).toBe(DERIVED_FROM_MIGRATION);
      const schemaBefore = await derivedSchema();
      expect(schemaBefore.map((row) => row.name)).toStrictEqual([
        'study_node_derived_from_note_check',
        'study_node_derived_from_note_fk',
        'study_node_derived_from_note_idx',
      ]);
      const refused = await migrator.down().catch((e: unknown) => e);
      expect((refused as { cause?: unknown }).cause).toMatchObject({
        message: DERIVED_FROM_REFUSED,
        parent: expect.objectContaining({ code: '23000' }),
      });
      expect(await recordedMigrations(db)).toStrictEqual(before);
      await withStudyDataDropAllowed(() => migrator.down());
      expect(await columns(['study_node'])).not.toContain('study_node.derived_from_note_id');
      expect(await derivedSchema()).toStrictEqual([]);
      await migrator.up();
      expect(await recordedMigrations(db)).toStrictEqual(shippedMigrationNames());
      expect(await derivedSchema()).toStrictEqual(schemaBefore);
    } finally {
      await db.query(`DELETE FROM "user" WHERE id = $1`, { bind: [userId] });
      await migrator.up();
    }
  });

  it('reverts the live-only AI relationship key only with the study-data opt-in once a relationship has moved to another node; the live one and its suggestion stay', async () => {
    const userId = await seedStudyData();
    const migrator = createMigrator(db);
    const suggestionKey = async () =>
      (
        await db.query<{ indexdef: string }>(
          `SELECT indexdef FROM pg_indexes WHERE indexname = 'study_edge_suggestion_key'`,
          { type: QueryTypes.SELECT },
        )
      ).map((row) => /WHERE (.*)$/.exec(row.indexdef)?.[1]);
    const edges = () =>
      db.query<{ type: string; live: boolean; accepted: boolean }>(
        `SELECT e.type, e.deleted_at IS NULL AS live, s.accepted_edge_id = e.id AS accepted
           FROM study_edge e JOIN ai_suggestion s ON s.id = e.suggestion_id
          WHERE e.owner_id = $1 ORDER BY live`,
        { bind: [userId], type: QueryTypes.SELECT },
      );
    try {
      const live = await suggestionKey();
      expect(live).toStrictEqual(['((suggestion_id IS NOT NULL) AND (deleted_at IS NULL))']);
      // Nothing moved yet: no opt-in is needed.
      await migrator.down({ to: MOVED_AI_EDGES_MIGRATION });
      expect(await suggestionKey()).toStrictEqual(['(suggestion_id IS NOT NULL)']);
      await migrator.up();
      const [next] = shippedMigrationNames().filter((name) => name > MOVED_AI_EDGES_MIGRATION);
      if (next) await migrator.down({ to: next });
      const before = await recordedMigrations(db);
      expect(before.at(-1)).toBe(MOVED_AI_EDGES_MIGRATION);

      // An accepted suggestion whose relationship was removed with its node and made again.
      await db.query(
        `WITH pair AS (
           SELECT p.study_id, p.owner_id, p.id AS source, q.id AS target
             FROM study_node p JOIN study_node q ON q.study_id = p.study_id AND q.type = 'question'
            WHERE p.owner_id = $1 AND p.type = 'scripture'
         ), job AS (
           INSERT INTO ai_job (study_id, owner_id, capability, request_key, basis_revision, consent_version)
           SELECT study_id, owner_id, 'relationships', gen_random_uuid()::text, 1, 'v1' FROM pair
           RETURNING id
         ), ids AS (SELECT gen_random_uuid() AS removed, gen_random_uuid() AS moved),
         suggestion AS (
           INSERT INTO ai_suggestion (study_id, owner_id, job_id, capability, status, source_node_id,
             target_node_id, edge_type, proposal_json, signature, basis_content_revision,
             dependency_versions, model_id, prompt_version, decided_at, decided_by, accepted_edge_id)
           SELECT study_id, owner_id, job.id, 'relationships', 'accepted', source, target, 'explains',
                  '{}', 'sig', 1, '{}', 'fake', 'p', now(), owner_id, ids.removed
             FROM pair, job, ids
           RETURNING id
         )
         INSERT INTO study_edge (id, study_id, owner_id, source_node_id, target_node_id, type, origin,
           suggestion_id, accepted_by, deleted_at)
         SELECT ids.removed, study_id, owner_id, source, target, 'explains', 'ai', suggestion.id,
                owner_id, now() FROM pair, ids, suggestion
         UNION ALL
         SELECT ids.moved, study_id, owner_id, source, target, 'explains', 'ai', suggestion.id,
                owner_id, NULL FROM pair, ids, suggestion`,
        { bind: [userId] },
      );
      const refused = await migrator.down().catch((e: unknown) => e);
      expect((refused as { cause?: unknown }).cause).toMatchObject({
        message: MOVED_AI_EDGES_REFUSED,
        parent: expect.objectContaining({ code: '23000' }),
      });
      expect(await recordedMigrations(db)).toStrictEqual(before);
      expect(await edges()).toHaveLength(2);

      await withStudyDataDropAllowed(() => migrator.down());
      expect(await edges()).toStrictEqual([{ type: 'explains', live: true, accepted: true }]);
      expect(await suggestionKey()).toStrictEqual(['(suggestion_id IS NOT NULL)']);
      await migrator.up();
      expect(await suggestionKey()).toStrictEqual(live);
    } finally {
      await db.query(`DELETE FROM "user" WHERE id = $1`, { bind: [userId] });
      await migrator.up();
    }
  });

  it('reverts and re-applies the node pictures only with the study-data opt-in while one is stored; the table and its keys, FKs and CHECK come back', async () => {
    const userId = await seedStudyData();
    const migrator = createMigrator(db);
    const pictureSchema = async () =>
      (
        await db.query<{ name: string }>(
          `SELECT conname AS name FROM pg_constraint
            WHERE conrelid = 'study_node_picture'::regclass AND contype <> 'n' ORDER BY name`,
          { type: QueryTypes.SELECT },
        )
      ).map((row) => row.name);
    const names = [
      'study_node_picture_name_check',
      'study_node_picture_node_fk',
      'study_node_picture_pkey',
      'study_node_picture_study_owner_fk',
    ];
    try {
      expect(await pictureSchema()).toStrictEqual(names);
      await migrator.down({ to: PASSWORD_MIGRATION });
      expect(await publicTables(db, ['user_password'])).toStrictEqual([]);
      const before = await recordedMigrations(db);
      expect(before.at(-1)).toBe(PICTURES_MIGRATION);
      await db.query(
        `INSERT INTO study_node_picture (study_id, owner_id, node_id, picture)
         SELECT study_id, owner_id, id, 'ship' FROM study_node WHERE owner_id = $1`,
        { bind: [userId], type: QueryTypes.INSERT },
      );
      const refused = await migrator.down().catch((e: unknown) => e);
      expect((refused as { cause?: unknown }).cause).toMatchObject({
        message: PICTURES_REFUSED,
        parent: expect.objectContaining({ code: '23000' }),
      });
      expect(await recordedMigrations(db)).toStrictEqual(before);
      await withStudyDataDropAllowed(() => migrator.down());
      expect(await publicTables(db, ['study_node_picture'])).toStrictEqual([]);
      await migrator.up();
      expect(await recordedMigrations(db)).toStrictEqual(shippedMigrationNames());
      expect(await publicTables(db, ['user_password'])).toStrictEqual(['user_password']);
      expect(await pictureSchema()).toStrictEqual(names);
      // With nothing stored, no opt-in is needed.
      await migrator.down({ to: PICTURES_MIGRATION });
      await migrator.up();
      expect(await recordedMigrations(db)).toStrictEqual(shippedMigrationNames());
    } finally {
      await db.query(`DELETE FROM "user" WHERE id = $1`, { bind: [userId] });
      await migrator.up();
    }
  });

  it('reverts and re-applies the graph layout (BIB-28) only with the study-data opt-in; both tables and their keys, FKs and CHECKs come back', async () => {
    const userId = await seedStudyData();
    const migrator = createMigrator(db);
    const layoutSchema = async () =>
      db.query<{ name: string }>(
        `SELECT conname AS name FROM pg_constraint
          WHERE conrelid IN ('study_node_position'::regclass, 'study_view_state'::regclass)
         UNION ALL
         SELECT indexname FROM pg_indexes
          WHERE tablename IN ('study_node_position', 'study_view_state')
          ORDER BY name`,
        { type: QueryTypes.SELECT },
      );
    try {
      // A stored layout for the seeded studies' nodes.
      await db.query(
        `INSERT INTO study_node_position (study_id, owner_id, node_id, x, y)
         SELECT study_id, owner_id, id, 10, 20 FROM study_node WHERE owner_id = $1`,
        { bind: [userId], type: QueryTypes.INSERT },
      );
      await db.query(
        `INSERT INTO study_view_state (study_id, owner_id, revision)
         SELECT id, owner_id, 2 FROM study WHERE owner_id = $1`,
        { bind: [userId], type: QueryTypes.INSERT },
      );
      const schemaBefore = await layoutSchema();
      expect(schemaBefore.map((row) => row.name)).toStrictEqual([
        'study_node_position_bounds_check',
        'study_node_position_node_fk',
        'study_node_position_pkey',
        'study_node_position_pkey',
        'study_node_position_study_owner_fk',
        // BIB-34's saved-context CHECKs (a later migration, stepped down first below).
        'study_view_state_pane_state_check',
        'study_view_state_pkey',
        'study_view_state_pkey',
        'study_view_state_revision_check',
        'study_view_state_study_key',
        'study_view_state_study_key',
        'study_view_state_study_owner_fk',
        'study_view_state_viewport_check',
      ]);
      // Past BIB-60's step (which refuses first, from latest), the layout's own guard refuses.
      await withStudyDataDropAllowed(() => migrator.down({ to: MEMBERSHIP_MIGRATION }));
      const before = await recordedMigrations(db);
      expect(before.at(-1)).toBe(LAYOUT_MIGRATION);
      const refused = await migrator.down().catch((e: unknown) => e);
      expect((refused as { cause?: unknown }).cause).toMatchObject({
        message: LAYOUT_REFUSED,
        parent: expect.objectContaining({ code: '23000' }),
      });
      expect(await recordedMigrations(db)).toStrictEqual(before);
      expect(await publicTables(db, ['study_node_position', 'study_view_state'])).toStrictEqual([
        'study_node_position',
        'study_view_state',
      ]);

      await withStudyDataDropAllowed(() => migrator.down());
      expect(await publicTables(db, ['study_node_position', 'study_view_state'])).toStrictEqual([]);
      expect(await recordedMigrations(db)).toStrictEqual(before.slice(0, -1));
      await migrator.up();
      expect(await layoutSchema()).toStrictEqual(schemaBefore);
    } finally {
      await db.query(`DELETE FROM "user" WHERE id = $1`, { bind: [userId] });
      await migrator.up();
    }
  });

  it('reverts and re-applies study sessions and the saved resume context (BIB-33, BIB-34) only with the study-data opt-in', async () => {
    const userId = await seedStudyData();
    const migrator = createMigrator(db);
    const sessionSchema = async () =>
      db.query<{ name: string }>(
        `SELECT conname AS name FROM pg_constraint
          WHERE conrelid IN ('study_session'::regclass, 'study_view_state'::regclass)
         UNION ALL
         SELECT indexname FROM pg_indexes WHERE tablename IN ('study_session', 'study_view_state')
         UNION ALL
         SELECT 'study_view_state.' || column_name FROM information_schema.columns
          WHERE table_name = 'study_view_state'
          ORDER BY name`,
        { type: QueryTypes.SELECT },
      );
    try {
      const schemaBefore = await sessionSchema();
      expect(schemaBefore.map((row) => row.name)).toContain('study_session_open_tab_key');
      // Past the later migrations (BIB-47, BIB-48, BIB-41/42), which refuse first from latest.
      await withStudyDataDropAllowed(() => migrator.down({ to: EXPORT_MIGRATION }));
      const before = await recordedMigrations(db);
      expect(before.at(-1)).toBe(SESSIONS_MIGRATION);
      const refused = await migrator.down().catch((e: unknown) => e);
      expect((refused as { cause?: unknown }).cause).toMatchObject({
        message: SESSIONS_REFUSED,
        parent: expect.objectContaining({ code: '23000' }),
      });
      expect(await recordedMigrations(db)).toStrictEqual(before);

      await withStudyDataDropAllowed(() => migrator.down());
      expect(await publicTables(db, ['study_session'])).toStrictEqual([]);
      expect(await recordedMigrations(db)).toStrictEqual(before.slice(0, -1));
      await migrator.up();
      expect(await sessionSchema()).toStrictEqual(schemaBefore);
    } finally {
      await db.query(`DELETE FROM "user" WHERE id = $1`, { bind: [userId] });
      await migrator.up();
    }
  });

  it('reverts and re-applies typed relationships (BIB-27) only with the study-data opt-in; the table, constraints, indexes and identity trigger come back', async () => {
    const userId = await seedStudyData();
    const migrator = createMigrator(db);
    const edgeSchema = async () =>
      db.query<{ name: string }>(
        `SELECT conname AS name FROM pg_constraint WHERE conrelid = 'study_edge'::regclass
         UNION ALL
         SELECT indexname FROM pg_indexes WHERE tablename = 'study_edge'
         UNION ALL
         SELECT tgname FROM pg_trigger WHERE tgname = 'study_edge_identity_immutable'
         UNION ALL
         SELECT proname FROM pg_proc WHERE proname = 'study_edge_identity_immutable'
          ORDER BY name`,
        { type: QueryTypes.SELECT },
      );
    try {
      // An edge between the seeded question and passage.
      await db.query(
        `INSERT INTO study_edge (study_id, owner_id, source_node_id, target_node_id, type, origin, note)
         SELECT p.study_id, p.owner_id, p.id, q.id, 'raises_question', 'user', 'Seeded note'
           FROM study_node p JOIN study_node q ON q.study_id = p.study_id AND q.type = 'question'
          WHERE p.owner_id = $1 AND p.type = 'scripture'`,
        { bind: [userId] },
      );
      const schemaBefore = await edgeSchema();
      // Includes BIB-42's provenance constraints (the newer migration has not been reverted yet).
      expect(schemaBefore.map((row) => row.name)).toStrictEqual([
        'study_edge_accepted_by_owner_check',
        'study_edge_ai_provenance_check',
        'study_edge_deleted_with_check',
        'study_edge_deleted_with_idx',
        'study_edge_deleted_with_node_fk',
        'study_edge_identity_immutable',
        'study_edge_identity_immutable',
        'study_edge_live_key',
        'study_edge_no_self_check',
        'study_edge_note_check',
        'study_edge_origin_check',
        'study_edge_owner_id_study_id_id_key',
        'study_edge_owner_id_study_id_id_key',
        'study_edge_pkey',
        'study_edge_pkey',
        'study_edge_revision_check',
        'study_edge_source_idx',
        'study_edge_source_node_fk',
        'study_edge_study_owner_fk',
        'study_edge_suggestion_fk',
        'study_edge_suggestion_key',
        'study_edge_symmetric_order_check',
        'study_edge_target_idx',
        'study_edge_target_node_fk',
        'study_edge_type_check',
      ]);
      // Past BIB-28's step (which refuses first, from latest), the edge migration's own guard refuses.
      await withStudyDataDropAllowed(() => migrator.down({ to: LAYOUT_MIGRATION }));
      const before = await recordedMigrations(db);
      expect(before.at(-1)).toBe(EDGE_MIGRATION);
      const refused = await migrator.down().catch((e: unknown) => e);
      expect((refused as { cause?: unknown }).cause).toMatchObject({
        message: EDGE_REFUSED,
        parent: expect.objectContaining({ code: '23000' }),
      });
      expect(await recordedMigrations(db)).toStrictEqual(before);
      expect(await publicTables(db, ['study_edge'])).toStrictEqual(['study_edge']);

      await withStudyDataDropAllowed(() => migrator.down());
      expect(await publicTables(db, ['study_edge'])).toStrictEqual([]);
      expect(
        await db.query(
          `SELECT proname FROM pg_proc WHERE proname = 'study_edge_identity_immutable'`,
          { type: QueryTypes.SELECT },
        ),
      ).toStrictEqual([]);
      await migrator.up();
      expect(await edgeSchema()).toStrictEqual(schemaBefore);
    } finally {
      await db.query(`DELETE FROM "user" WHERE id = $1`, { bind: [userId] });
      await migrator.up();
    }
  });

  it('reverts and re-applies canonical Scripture nodes (BIB-26) only with the study-data opt-in; up labels later same-reference rows duplicates of the oldest, deleting nothing', async () => {
    const userId = await seedStudyData();
    const migrator = createMigrator(db);
    const schema = async () =>
      db.query<{ name: string }>(
        `SELECT conname AS name FROM pg_constraint
          WHERE conrelid = 'study_node'::regclass AND conname LIKE '%canonical%'
             OR conname = 'study_node_owner_id_study_id_id_scripture_reference_id_key'
         UNION ALL
         SELECT indexname FROM pg_indexes WHERE indexname LIKE 'study_node_canonical%'
          ORDER BY name`,
        { type: QueryTypes.SELECT },
      );
    const scriptureRows = async () =>
      db.query<{ id: string; canonical_node_id: string | null }>(
        `SELECT id, canonical_node_id FROM study_node WHERE owner_id = $1 AND type = 'scripture'
          ORDER BY created_at, id`,
        { bind: [userId], type: QueryTypes.SELECT },
      );
    try {
      const schemaBefore = await schema();
      expect(schemaBefore.map((row) => row.name)).toStrictEqual([
        'study_node_canonical_check',
        'study_node_canonical_node_fk',
        'study_node_canonical_node_idx',
        'study_node_canonical_scripture_key',
        // The no-chains constraint trigger (contype 't').
        'study_node_canonical_target',
        'study_node_owner_id_study_id_id_scripture_reference_id_key',
      ]);
      // Past BIB-27's step (which refuses first, from latest), canonical nodes' own guard refuses.
      await withStudyDataDropAllowed(() => migrator.down({ to: EDGE_MIGRATION }));
      const before = await recordedMigrations(db);
      expect(before.at(-1)).toBe(CANONICAL_MIGRATION);
      const refused = await migrator.down().catch((e: unknown) => e);
      expect((refused as { cause?: unknown }).cause).toMatchObject({
        message: CANONICAL_REFUSED,
        parent: expect.objectContaining({ code: '23000' }),
      });
      expect(await recordedMigrations(db)).toStrictEqual(before);

      await withStudyDataDropAllowed(() => migrator.down());
      expect((await columns(['study_node'])).filter((c) => c.includes('canonical'))).toStrictEqual(
        [],
      );
      expect(await schema()).toStrictEqual([]);
      expect(
        await db.query(
          `SELECT tgname AS name FROM pg_trigger WHERE tgname = 'study_node_canonical_target'
           UNION ALL
           SELECT proname FROM pg_proc WHERE proname = 'study_node_canonical_target'`,
          { type: QueryTypes.SELECT },
        ),
      ).toStrictEqual([]);
      // Rows written by hand before BIB-26: two more live copies of the seeded passage (later),
      // and a deleted one, which stays as it is.
      await db.query(
        `INSERT INTO study_node (study_id, owner_id, type, origin, scripture_reference_id,
                                 created_at, deleted_at)
         SELECT study_id, owner_id, 'scripture', 'scripture', scripture_reference_id,
                now() + make_interval(mins => g), CASE WHEN g = 3 THEN now() END
           FROM study_node, generate_series(1, 3) g
          WHERE owner_id = $1 AND type = 'scripture'`,
        { bind: [userId] },
      );
      const untouched = async () =>
        db.query(
          `SELECT id, revision, updated_at, deleted_at FROM study_node
            WHERE owner_id = $1 ORDER BY created_at, id`,
          { bind: [userId], type: QueryTypes.SELECT },
        );
      const rowsBefore = await untouched();
      await migrator.up();
      expect(await untouched()).toStrictEqual(rowsBefore);
      const [oldest, second, third, deleted] = await scriptureRows();
      expect([
        oldest?.canonical_node_id,
        second?.canonical_node_id,
        third?.canonical_node_id,
        deleted?.canonical_node_id,
      ]).toStrictEqual([null, oldest?.id, oldest?.id, null]);
      expect(await schema()).toStrictEqual(schemaBefore);
    } finally {
      await db.query(`DELETE FROM "user" WHERE id = $1`, { bind: [userId] });
      await migrator.up();
    }
  });

  it('reverts and re-applies typed nodes (BIB-25) only with the study-data opt-in; the columns, constraints and identity trigger come back', async () => {
    const userId = await seedStudyData();
    const migrator = createMigrator(db);
    const nodeSchema = async () =>
      db.query<{ name: string }>(
        `SELECT conname AS name FROM pg_constraint
          WHERE conrelid = 'study_node'::regclass AND contype = 'c'
         UNION ALL
         SELECT tgname FROM pg_trigger WHERE tgname = 'study_node_identity_immutable'
          ORDER BY name`,
        { type: QueryTypes.SELECT },
      );
    const nodes = async () =>
      db.query(
        `SELECT type, title, question_status, scripture_reference_id IS NOT NULL AS has_reference
           FROM study_node WHERE owner_id = $1 ORDER BY type`,
        { bind: [userId], type: QueryTypes.SELECT },
      );
    try {
      // One node of each new type, and a note attached to the thought.
      await db.query(
        `WITH s AS (SELECT id, owner_id FROM study WHERE owner_id = $1),
              t AS (
                INSERT INTO study_node (study_id, owner_id, type, origin, body)
                SELECT id, owner_id, 'thought', 'user', 'Seeded thought' FROM s
                RETURNING id, study_id, owner_id
              ),
              o AS (
                INSERT INTO study_node (study_id, owner_id, type, origin, body, observation_kind)
                SELECT id, owner_id, 'observation', 'user', 'Seeded', 'interpretation' FROM s
              ),
              c AS (
                INSERT INTO study_node (study_id, owner_id, type, origin, title, conclusion_status)
                SELECT id, owner_id, 'conclusion', 'user', 'Seeded', 'tentative' FROM s
              ),
              src AS (
                INSERT INTO study_node (study_id, owner_id, type, origin, title, payload_json)
                SELECT id, owner_id, 'source', 'external', 'Seeded', '{"kind":"book","locator":"p. 1"}'
                  FROM s
              )
         INSERT INTO note (study_id, owner_id, target_node_id, rich_text_json, plain_text, search_text)
         SELECT study_id, owner_id, id, '{"type":"doc","content":[{"type":"paragraph"}]}', '', ''
           FROM t`,
        { bind: [userId] },
      );
      const schemaBefore = await nodeSchema();
      expect(schemaBefore.map((row) => row.name)).toStrictEqual([
        'study_node_body_check',
        'study_node_canonical_check',
        'study_node_conclusion_check',
        'study_node_derived_from_note_check',
        'study_node_established_check',
        'study_node_identity_immutable',
        'study_node_observation_check',
        'study_node_origin_check',
        'study_node_question_check',
        'study_node_scripture_check',
        'study_node_source_check',
        'study_node_title_check',
        'study_node_type_check',
      ]);
      // Past BIB-27's and BIB-26's steps (which refuse first, from latest), typed nodes' own guard
      // refuses.
      await withStudyDataDropAllowed(() => migrator.down({ to: CANONICAL_MIGRATION }));
      const before = await recordedMigrations(db);
      expect(before.at(-1)).toBe(TYPED_NODES_MIGRATION);
      const nodesBefore = await nodes();
      const refused = await migrator.down().catch((e: unknown) => e);
      expect((refused as { cause?: unknown }).cause).toMatchObject({
        message: 'typed nodes drop refused: study data exists (set ALLOW_STUDY_DATA_DROP=1)',
        parent: expect.objectContaining({ code: '23000' }),
      });
      expect([await recordedMigrations(db), await nodes()]).toStrictEqual([before, nodesBefore]);

      await withStudyDataDropAllowed(() => migrator.down());
      expect(
        (await columns(['study_node'])).filter((name) =>
          /origin|body|observation_kind|conclusion_status|payload_json/.test(name),
        ),
      ).toStrictEqual([]);
      // The new types' rows went with their content; the note stays, on the study.
      expect(await nodes()).toStrictEqual([
        {
          type: 'question',
          title: 'Seeded question',
          question_status: 'open',
          has_reference: false,
        },
        { type: 'scripture', title: null, question_status: null, has_reference: true },
      ]);
      expect(
        await db.query(`SELECT target_node_id FROM note WHERE owner_id = $1`, {
          bind: [userId],
          type: QueryTypes.SELECT,
        }),
      ).toStrictEqual([{ target_node_id: null }]);

      await migrator.up();
      expect(await nodeSchema()).toStrictEqual(schemaBefore);
      expect(
        await db.query(`SELECT type, origin FROM study_node WHERE owner_id = $1 ORDER BY type`, {
          bind: [userId],
          type: QueryTypes.SELECT,
        }),
      ).toStrictEqual([
        { type: 'question', origin: 'user' },
        { type: 'scripture', origin: 'scripture' },
      ]);
    } finally {
      await db.query(`DELETE FROM "user" WHERE id = $1`, { bind: [userId] });
      await migrator.up();
    }
  });

  it('reverts and re-applies highlights and note Scripture targets (BIB-24) only with the study-data opt-in; the table, columns and constraints come back', async () => {
    const userId = await seedStudyData();
    const migrator = createMigrator(db);
    const schema = async () =>
      db.query<{ name: string }>(
        `SELECT conname AS name FROM pg_constraint
          WHERE conrelid IN ('annotation'::regclass, 'note'::regclass)
            AND (conrelid = 'annotation'::regclass OR conname LIKE 'note_%target%')
         UNION ALL
         SELECT indexname FROM pg_indexes
          WHERE indexname IN ('annotation_chapter_idx', 'annotation_study_idx')
          ORDER BY name`,
        { type: QueryTypes.SELECT },
      );
    try {
      await db.query(
        `INSERT INTO annotation (study_id, owner_id, reference_id, edition_id, book_code,
                                 start_chapter, end_chapter, anchor_json, color_token)
         SELECT s.id, s.owner_id, r.id, r.edition_id, r.book_code, r.start_chapter,
                r.end_chapter, '{"version":1}', 'yellow'
           FROM study s, (SELECT * FROM scripture_reference LIMIT 1) r
          WHERE s.owner_id = $1`,
        { bind: [userId] },
      );
      const schemaBefore = await schema();
      expect(schemaBefore.map((row) => row.name)).toStrictEqual([
        'annotation_anchor_json_check',
        'annotation_chapter_idx',
        'annotation_chapters_check',
        'annotation_color_token_check',
        'annotation_label_check',
        'annotation_pkey',
        'annotation_reference_id_fkey',
        'annotation_revision_check',
        'annotation_study_idx',
        'annotation_study_owner_fk',
        'note_scripture_target_check',
        'note_target_node_fk',
        'note_target_reference_id_fkey',
      ]);
      // Past BIB-25's step (which refuses first, from latest), the highlights' own guard refuses.
      await withStudyDataDropAllowed(() => migrator.down({ to: TYPED_NODES_MIGRATION }));
      const before = await recordedMigrations(db);
      expect(before.at(-1)).toBe(ANNOTATION_MIGRATION);
      const refused = await migrator.down().catch((e: unknown) => e);
      expect((refused as { cause?: unknown }).cause).toMatchObject({
        message: 'annotation drop refused: study data exists (set ALLOW_STUDY_DATA_DROP=1)',
        parent: expect.objectContaining({ code: '23000' }),
      });
      expect(await recordedMigrations(db)).toStrictEqual(before);
      expect(await db.query('SELECT 1 FROM annotation', { type: QueryTypes.SELECT })).toHaveLength(
        1,
      );

      await withStudyDataDropAllowed(() => migrator.down());
      expect(await publicTables(db, ['annotation'])).toStrictEqual([]);
      expect(
        await db.query(
          `SELECT column_name FROM information_schema.columns
            WHERE table_name = 'note' AND column_name LIKE 'target_%' ORDER BY column_name`,
          { type: QueryTypes.SELECT },
        ),
      ).toStrictEqual([{ column_name: 'target_node_id' }]);
      await migrator.up();
      expect(await schema()).toStrictEqual(schemaBefore);
    } finally {
      await db.query(`DELETE FROM "user" WHERE id = $1`, { bind: [userId] });
      await migrator.up();
    }
  });

  it('reverts and re-applies notes (BIB-23) only with the study-data opt-in; the tables, keys and version trigger come back', async () => {
    const userId = await seedStudyData();
    const migrator = createMigrator(db);
    const noteSchema = async () =>
      db.query<{ name: string }>(
        `SELECT conname AS name FROM pg_constraint
          WHERE conrelid IN ('note'::regclass, 'note_version'::regclass) AND contype IN ('f', 'u')
         UNION ALL
         SELECT tgname FROM pg_trigger WHERE tgname = 'note_version_immutable'
          ORDER BY name`,
        { type: QueryTypes.SELECT },
      );
    try {
      await db.query(
        `WITH n AS (
           INSERT INTO note (study_id, owner_id, rich_text_json, plain_text, search_text)
           SELECT id, owner_id, '{"type":"doc","content":[{"type":"paragraph"}]}', '', ''
             FROM study WHERE owner_id = $1
           RETURNING id, study_id, owner_id
         )
         INSERT INTO note_version (note_id, study_id, owner_id, version_number, rich_text_json, plain_text)
         SELECT id, study_id, owner_id, 1, '{"type":"doc","content":[{"type":"paragraph"}]}', '' FROM n`,
        { bind: [userId] },
      );
      const schemaBefore = await noteSchema();
      expect(schemaBefore.map((row) => row.name)).toStrictEqual([
        'note_owner_id_study_id_id_key',
        'note_study_owner_fk',
        'note_target_node_fk',
        'note_target_reference_id_fkey',
        'note_version_immutable',
        'note_version_note_fk',
        'note_version_note_id_version_number_key',
      ]);
      const before = await recordedMigrations(db);
      // Past BIB-30's, BIB-60's, BIB-28's, BIB-27's, BIB-26's, BIB-25's and BIB-24's steps (which refuse
      // first, from latest), note's own guard refuses too.
      await withStudyDataDropAllowed(() => migrator.down({ to: ANNOTATION_MIGRATION }));
      const refused = await migrator.down().catch((e: unknown) => e);
      expect((refused as { cause?: unknown }).cause).toMatchObject({
        message: 'note drop refused: study data exists (set ALLOW_STUDY_DATA_DROP=1)',
        parent: expect.objectContaining({ code: '23000' }),
      });
      expect(await recordedMigrations(db)).toStrictEqual(
        // Every migration from BIB-24's on was reverted.
        before.filter((name) => name < ANNOTATION_MIGRATION),
      );
      expect(
        await db.query('SELECT 1 FROM note_version', { type: QueryTypes.SELECT }),
      ).not.toHaveLength(0);

      await withStudyDataDropAllowed(() => migrator.down({ to: NOTE_MIGRATION }));
      expect(await publicTables(db, ['note', 'note_version'])).toStrictEqual([]);
      await migrator.up();
      expect(await noteSchema()).toStrictEqual(schemaBefore);
    } finally {
      await db.query(`DELETE FROM "user" WHERE id = $1`, { bind: [userId] });
      await migrator.up();
    }
  });

  it('refuses to drop an active Bible corpus without the explicit opt-in, changing nothing', async () => {
    // A shared reference id exists (rows are never deleted, so a real database keeps them).
    await db.query(
      `INSERT INTO scripture_reference
         (edition_id, book_code, start_chapter, start_verse, end_chapter, end_verse)
       SELECT v.edition_id, v.book_code, v.chapter, v.verse, v.chapter, v.verse
         FROM bible_verse v
         JOIN bible_edition e ON e.id = v.edition_id AND e.activated_at IS NOT NULL
        ORDER BY v.book_code, v.chapter, v.verse
        LIMIT 1
       ON CONFLICT DO NOTHING`,
    );
    const references = async (): Promise<string[]> =>
      (
        await db.query<{ id: string }>(`SELECT id FROM scripture_reference ORDER BY id`, {
          type: QueryTypes.SELECT,
        })
      ).map((row) => row.id);
    const referencesBefore = await references();
    expect(referencesBefore.length).toBeGreaterThan(0);
    const migrator = createMigrator(db);
    // Migrations after the search index are not corpus-bound (BIB-19's study roots): revert them
    // with only the study-data opt-in, so the next `down` is the first corpus-bound one.
    const later = shippedMigrationNames().filter((name) => name > SEARCH_MIGRATION);
    if (later[0]) {
      const first = later[0];
      await withStudyDataDropAllowed(() => migrator.down({ to: first }));
    }
    // Restore latest even when an assertion fails, so later tests and files see the full schema.
    try {
      const before = await recordedMigrations(db);
      expect(before.at(-1)).toBe(SEARCH_MIGRATION);
      const tablesBefore = await publicTables(db, DOMAIN_TABLES);
      const editionsBefore = await activeEditions();
      expect(editionsBefore).toContainEqual({ code: ENGWEBP_RELEASE.code });

      // Every migration's `down` commits on its own, so the first corpus-bound one run on the way
      // to the corpus (the search index) must refuse too, or this would leave a half-reverted
      // database.
      const error = await migrator.down({ to: CORPUS_MIGRATION }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      expect((error as { cause?: unknown }).cause).toMatchObject({
        message:
          'bible search index drop refused: an active edition exists (set ALLOW_CORPUS_DROP=1)',
        parent: expect.objectContaining({ code: '23000' }),
      });
      expect(await recordedMigrations(db)).toStrictEqual(before);
      expect(await publicTables(db, DOMAIN_TABLES)).toStrictEqual(tablesBefore);
      expect(await references()).toStrictEqual(referencesBefore);
      expect(await activeEditions()).toStrictEqual(editionsBefore);
    } finally {
      await migrator.up();
    }
  });

  it('refuses to drop the shared reference ids without the opt-in once the search index is gone', async () => {
    const migrator = createMigrator(db);
    const REFERENCE_MIGRATION = '20261001104810_create_scripture_reference.ts';
    await withAllDropsAllowed(() => migrator.down({ to: SEARCH_MIGRATION }));
    // Restore latest even when an assertion fails, so later tests and files see the full schema.
    try {
      const before = await recordedMigrations(db);
      expect(before.at(-1)).toBe(REFERENCE_MIGRATION);

      const error = await migrator.down({ to: CORPUS_MIGRATION }).catch((e: unknown) => e);
      expect((error as { cause?: unknown }).cause).toMatchObject({
        message:
          'scripture_reference drop refused: shared reference ids exist (set ALLOW_CORPUS_DROP=1)',
        parent: expect.objectContaining({ code: '23000' }),
      });
      expect(await recordedMigrations(db)).toStrictEqual(before);
    } finally {
      await migrator.up();
    }
  });

  it("refuses the corpus migration's own down while an edition is active, changing nothing", async () => {
    const migrator = createMigrator(db);
    // Revert only the migrations after the corpus (with the opt-in, since reference ids exist),
    // so the next `down` reaches the corpus guard itself; `afterAll` and the next test restore latest.
    const later = shippedMigrationNames().filter((name) => name > CORPUS_MIGRATION);
    if (later[0]) {
      const first = later[0];
      await withAllDropsAllowed(() => migrator.down({ to: first }));
    }
    // Restore latest even when an assertion fails, so later tests and files see the full schema.
    try {
      const before = await recordedMigrations(db);
      expect(before.at(-1)).toBe(CORPUS_MIGRATION);
      const tablesBefore = await publicTables(db, DOMAIN_TABLES);
      expect(tablesBefore).toEqual(expect.arrayContaining(['bible_edition', 'bible_verse']));

      const error = await migrator.down({ to: CORPUS_MIGRATION }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      expect((error as { cause?: unknown }).cause).toMatchObject({
        message: 'bible corpus drop refused: an active edition exists (set ALLOW_CORPUS_DROP=1)',
        parent: expect.objectContaining({ code: '23000' }),
      });
      expect(await recordedMigrations(db)).toStrictEqual(before);
      expect(await publicTables(db, DOMAIN_TABLES)).toStrictEqual(tablesBefore);
    } finally {
      await migrator.up();
    }
  });

  it('reverts every migration to zero, then reapplies them all to latest', async () => {
    const migrator = createMigrator(db);
    // Expected set comes from the filesystem, independent of the migrator's own bookkeeping.
    const allNames = readdirSync(MIGRATIONS_DIR)
      .filter((f) => /\.(ts|js)$/.test(f))
      .sort();
    expect(allNames.length).toBeGreaterThan(0);
    expect(await recordedMigrations(db)).toStrictEqual(allNames);
    expect(await publicTables(db, DOMAIN_TABLES)).toStrictEqual(DOMAIN_TABLES);

    // Dropping the active corpus and any study data needs both explicit opt-ins (ADR 0001, BIB-14
    // and BIB-19 addenda).
    const reverted = await withAllDropsAllowed(() => migrator.down({ to: 0 }));
    let reapplied: Awaited<ReturnType<typeof migrator.up>> | undefined;
    // Restore latest even when an assertion fails, so later tests see the full schema.
    try {
      expect(reverted.map((m) => m.name)).toStrictEqual([...allNames].reverse());
      expect(await publicTables(db, DOMAIN_TABLES)).toStrictEqual([]);
      expect(await recordedMigrations(db)).toStrictEqual([]);
      expect(await migrator.pending()).toHaveLength(allNames.length);
    } finally {
      reapplied = await migrator.up();
    }
    expect(reapplied.map((m) => m.name)).toStrictEqual(allNames);
    expect(await publicTables(db, DOMAIN_TABLES)).toStrictEqual(DOMAIN_TABLES);
    expect(await recordedMigrations(db)).toStrictEqual(allNames);
    expect(await migrator.pending()).toStrictEqual([]);
  });

  it("BIB-21's up rewrites stored final sigmas to the new fold and backfills the title sort key; its down restores the word-final form", async () => {
    const migrator = createMigrator(db);
    await withStudyDataDropAllowed(() => migrator.down({ to: LIBRARY_MIGRATION }));
    try {
      // Rows as the BIB-20 fold left them: a word-final sigma is "ς", any other "σ".
      const [user] = await db.query<{ id: string }>(
        `INSERT INTO "user" (normalized_email) VALUES (gen_random_uuid() || '@example.test')
         RETURNING id`,
        { type: QueryTypes.SELECT },
      );
      if (!user) throw new Error('seed returned nothing');
      await db.query(
        `INSERT INTO tag (owner_id, name, normalized_name)
         VALUES ($1, 'Λόγος ΑΣΤΗΡ', 'λόγος αστηρ'), ($1, 'Plain', 'plain')`,
        { bind: [user.id] },
      );
      // Already-lowercase Greek and ASCII, so the SQL backfill's lower() is exact in any locale.
      const title = 'Apple  λόγος';
      await db.query(`INSERT INTO study (owner_id, title) VALUES ($1, $2)`, {
        bind: [user.id, title],
      });
      const stored = async () =>
        db.query<{ tags: string[]; titleSortKey: string; searchText: string }>(
          `SELECT array(SELECT normalized_name FROM tag WHERE owner_id = $1 ORDER BY name COLLATE "C") AS tags,
                  s.title_sort_key AS "titleSortKey", s.search_text AS "searchText"
             FROM study s WHERE s.owner_id = $1`,
          { bind: [user.id], type: QueryTypes.SELECT },
        );

      await migrator.up({ to: LIBRARY_MIGRATION });
      expect(await stored()).toStrictEqual([
        {
          tags: ['plain', tagKey('Λόγος ΑΣΤΗΡ')],
          titleSortKey: studyTitleSortKey(title),
          searchText: studySearchText(title, null),
        },
      ]);
      expect(tagKey('Λόγος ΑΣΤΗΡ')).toBe('λόγοσ αστηρ');

      await withStudyDataDropAllowed(() => migrator.down({ to: LIBRARY_MIGRATION }));
      const [tags] = await db.query<{ tags: string[] }>(
        `SELECT array(SELECT normalized_name FROM tag WHERE owner_id = $1 ORDER BY name COLLATE "C") AS tags`,
        { bind: [user.id], type: QueryTypes.SELECT },
      );
      expect(tags).toStrictEqual({ tags: ['plain', 'λόγος αστηρ'] });
      await db.query(`DELETE FROM "user" WHERE id = $1`, { bind: [user.id] });
    } finally {
      await migrator.up();
    }
  });

  it('rolls a migration that fails midway back completely and does not record it', async () => {
    const before = await recordedMigrations(db);
    const failing = createMigrator(db, {
      dir: path.join(__dirname, 'fixtures/failing-migration'),
    });

    await expect(failing.up()).rejects.toThrow(/29990101000000_fails_midway/);

    // Its first statement (CREATE TABLE) was rolled back with the failing one.
    expect(await publicTables(db, ['migration_rollback_probe'])).toStrictEqual([]);
    expect(await recordedMigrations(db)).toStrictEqual(before);
  });

  it('runs a create-then-index migration on its own transaction via context.query', async () => {
    const before = await recordedMigrations(db);
    const migrator = createMigrator(db, {
      dir: path.join(__dirname, 'fixtures/create-and-index-migration'),
    });
    try {
      const applied = await migrator.up();
      expect(applied.map((m) => m.name)).toStrictEqual(['29990102000000_create_then_index.ts']);
      const indexes = await db.query<{ indexname: string }>(
        `SELECT indexname FROM pg_indexes
         WHERE schemaname = 'public' AND tablename = 'migration_index_probe'
         ORDER BY indexname`,
        { type: QueryTypes.SELECT },
      );
      expect(indexes.map((i) => i.indexname)).toStrictEqual([
        'migration_index_probe_label_idx',
        'migration_index_probe_pkey',
      ]);
      expect(await recordedMigrations(db)).toStrictEqual(
        [...before, '29990102000000_create_then_index.ts'].sort(),
      );
    } finally {
      await migrator.down({ to: 0 });
    }
    expect(await publicTables(db, ['migration_index_probe'])).toStrictEqual([]);
    expect(await recordedMigrations(db)).toStrictEqual(before);
  });

  it("runs migrations without the pool's request-sized statement_timeout", async () => {
    const [pool] = await db.query<{ statement_timeout: string }>('SHOW statement_timeout', {
      type: QueryTypes.SELECT,
    });
    expect(pool).toStrictEqual({ statement_timeout: '30s' });
    const migrator = createMigrator(db, {
      dir: path.join(__dirname, 'fixtures/statement-timeout-migration'),
    });
    try {
      await migrator.up();
      const recorded = await db.query<{ v: string }>('SELECT v FROM migration_timeout_probe', {
        type: QueryTypes.SELECT,
      });
      expect(recorded).toStrictEqual([{ v: '0' }]);
    } finally {
      await migrator.down({ to: 0 });
    }
  });

  it('refuses to revert a migration without down() and keeps its SequelizeMeta row', async () => {
    const before = await recordedMigrations(db);
    const name = '29990103000000_no_down.ts';
    const migrator = createMigrator(db, {
      dir: path.join(__dirname, 'fixtures/missing-down-migration'),
    });
    try {
      await migrator.up();
      await expect(migrator.down()).rejects.toThrow(/does not export down\(\)/);
      expect(await recordedMigrations(db)).toStrictEqual([...before, name].sort());
      expect(await publicTables(db, ['migration_no_down_probe'])).toStrictEqual([
        'migration_no_down_probe',
      ]);
    } finally {
      await db.query(`DROP TABLE IF EXISTS migration_no_down_probe`);
      await db.query(`DELETE FROM "SequelizeMeta" WHERE name = $1`, { bind: [name] });
    }
  });
});
