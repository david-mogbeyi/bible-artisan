import { randomUUID } from 'node:crypto';
import { QueryTypes } from 'sequelize';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from '../src/database/database';
import { loadEnv } from '../src/config/env';

describe('schema (composite-key owner isolation)', () => {
  let db: Database;
  const created = { users: [] as string[], studies: [] as string[] };

  async function insertUser(): Promise<string> {
    const id = randomUUID();
    await db.query(`INSERT INTO "user" (id, normalized_email) VALUES ($1, $2)`, {
      bind: [id, `${randomUUID()}@example.test`],
      type: QueryTypes.INSERT,
    });
    created.users.push(id);
    return id;
  }

  async function insertStudy(ownerId: string): Promise<string> {
    const id = randomUUID();
    await db.query(`INSERT INTO study (id, owner_id, title) VALUES ($1, $2, 'Study')`, {
      bind: [id, ownerId],
      type: QueryTypes.INSERT,
    });
    created.studies.push(id);
    return id;
  }

  beforeAll(() => {
    db = createDatabase(loadEnv().DATABASE_URL);
  });

  afterAll(async () => {
    // Deleting a user cascades to studies, and a study to its nodes, events and branches (BIB-19).
    await db.query(`DELETE FROM "user" WHERE id = ANY($1)`, { bind: [created.users] });
    await db.close();
  });

  it('creates user, study, study_node, and study_event', async () => {
    const tables = await db.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables
       WHERE schemaname = 'public' AND tablename IN ('user', 'study', 'study_node', 'study_event')
       ORDER BY tablename`,
      { type: QueryTypes.SELECT },
    );
    expect(tables.map((t) => t.tablename)).toStrictEqual([
      'study',
      'study_event',
      'study_node',
      'user',
    ]);
  });

  it('only allows foreign keys into study through the composite (owner_id, id) key', async () => {
    // Guard for AGENTS.md rule 2: `study.id` is a primary key, so a new FK to `study (id)` alone
    // would be accepted by PostgreSQL and silently bypass owner isolation. Fail loudly instead.
    const fks = await db.query<{ name: string; table: string; columns: string[]; refs: string[] }>(
      `SELECT c.conname AS name,
              c.conrelid::regclass::text AS table,
              ARRAY(SELECT a.attname::text
                      FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
                      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
                     ORDER BY k.ord) AS columns,
              ARRAY(SELECT a.attname::text
                      FROM unnest(c.confkey) WITH ORDINALITY AS k(attnum, ord)
                      JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.attnum
                     ORDER BY k.ord) AS refs
         FROM pg_constraint c
        WHERE c.contype = 'f' AND c.confrelid = 'public.study'::regclass
        ORDER BY c.conname`,
      { type: QueryTypes.SELECT },
    );

    expect(fks).toStrictEqual([
      {
        name: 'ai_job_study_owner_fk',
        table: 'ai_job',
        columns: ['owner_id', 'study_id'],
        refs: ['owner_id', 'id'],
      },
      {
        name: 'ai_result_study_owner_fk',
        table: 'ai_result',
        columns: ['owner_id', 'study_id'],
        refs: ['owner_id', 'id'],
      },
      {
        name: 'ai_suggestion_study_owner_fk',
        table: 'ai_suggestion',
        columns: ['owner_id', 'study_id'],
        refs: ['owner_id', 'id'],
      },
      {
        name: 'annotation_study_owner_fk',
        table: 'annotation',
        columns: ['owner_id', 'study_id'],
        refs: ['owner_id', 'id'],
      },
      {
        name: 'context_manifest_study_owner_fk',
        table: 'context_manifest',
        columns: ['owner_id', 'study_id'],
        refs: ['owner_id', 'id'],
      },
      {
        name: 'export_file_study_owner_fk',
        table: 'export_file',
        columns: ['owner_id', 'study_id'],
        refs: ['owner_id', 'id'],
      },
      {
        name: 'node_version_study_owner_fk',
        table: 'node_version',
        columns: ['owner_id', 'study_id'],
        refs: ['owner_id', 'id'],
      },
      {
        name: 'note_study_owner_fk',
        table: 'note',
        columns: ['owner_id', 'study_id'],
        refs: ['owner_id', 'id'],
      },
      {
        name: 'study_ai_setting_study_owner_fk',
        table: 'study_ai_setting',
        columns: ['owner_id', 'study_id'],
        refs: ['owner_id', 'id'],
      },
      {
        name: 'study_branch_member_study_owner_fk',
        table: 'study_branch_member',
        columns: ['owner_id', 'study_id'],
        refs: ['owner_id', 'id'],
      },
      {
        name: 'study_branch_study_owner_fk',
        table: 'study_branch',
        columns: ['owner_id', 'study_id'],
        refs: ['owner_id', 'id'],
      },
      {
        name: 'study_edge_study_owner_fk',
        table: 'study_edge',
        columns: ['owner_id', 'study_id'],
        refs: ['owner_id', 'id'],
      },
      {
        name: 'study_event_study_owner_fk',
        table: 'study_event',
        columns: ['owner_id', 'study_id'],
        refs: ['owner_id', 'id'],
      },
      {
        name: 'study_node_picture_study_owner_fk',
        table: 'study_node_picture',
        columns: ['owner_id', 'study_id'],
        refs: ['owner_id', 'id'],
      },
      {
        name: 'study_node_position_study_owner_fk',
        table: 'study_node_position',
        columns: ['owner_id', 'study_id'],
        refs: ['owner_id', 'id'],
      },
      {
        name: 'study_node_study_owner_fk',
        table: 'study_node',
        columns: ['owner_id', 'study_id'],
        refs: ['owner_id', 'id'],
      },
      {
        name: 'study_publication_study_owner_fk',
        table: 'study_publication',
        columns: ['owner_id', 'study_id'],
        refs: ['owner_id', 'id'],
      },
      {
        name: 'study_session_study_owner_fk',
        table: 'study_session',
        columns: ['owner_id', 'study_id'],
        refs: ['owner_id', 'id'],
      },
      {
        name: 'study_summary_schedule_study_owner_fk',
        table: 'study_summary_schedule',
        columns: ['owner_id', 'study_id'],
        refs: ['owner_id', 'id'],
      },
      {
        name: 'study_summary_study_owner_fk',
        table: 'study_summary',
        columns: ['owner_id', 'study_id'],
        refs: ['owner_id', 'id'],
      },
      {
        name: 'study_tag_study_owner_fk',
        table: 'study_tag',
        columns: ['owner_id', 'study_id'],
        refs: ['owner_id', 'id'],
      },
      {
        name: 'study_view_state_study_owner_fk',
        table: 'study_view_state',
        columns: ['owner_id', 'study_id'],
        refs: ['owner_id', 'id'],
      },
    ]);
  });

  it('backs every composite FK into study with a full (non-partial) index on its columns, so a study purge cascades by index', async () => {
    // A partial index (e.g. live rows only) cannot serve the cascade, which must also find the
    // soft-deleted children; without a full index each purged study scans the child table
    // (BIB-24: `annotation` had only its partial chapter index).
    const unindexed = await db.query<{ name: string }>(
      `SELECT c.conname AS name
         FROM pg_constraint c
        WHERE c.contype = 'f' AND c.confrelid = 'public.study'::regclass
          AND NOT EXISTS (
            SELECT 1 FROM pg_index i
             WHERE i.indrelid = c.conrelid AND i.indpred IS NULL
               AND (
                 -- Led by the column referencing study.id (unique, so enough on its own) …
                 (i.indkey::int2[])[0] = c.conkey[array_position(c.confkey, (
                   SELECT attnum FROM pg_attribute
                    WHERE attrelid = 'public.study'::regclass AND attname = 'id'))]
                 -- … or by all of the FK's columns, in any order.
                 OR ((i.indkey::int2[])[0:cardinality(c.conkey) - 1] @> c.conkey
                     AND (i.indkey::int2[])[0:cardinality(c.conkey) - 1] <@ c.conkey)))
        ORDER BY c.conname`,
      { type: QueryTypes.SELECT },
    );
    expect(unindexed).toStrictEqual([]);

    // And the planner uses it for the cascade's lookup (sequential scans priced out, as on a
    // large table): the annotation cascade reads `annotation_study_idx`.
    const plan = await db.transaction(async (transaction) => {
      await db.query('SET LOCAL enable_seqscan = off', { transaction });
      return db.query<{ 'QUERY PLAN': string }>(
        `EXPLAIN SELECT 1 FROM annotation WHERE owner_id = $1 AND study_id = $2`,
        { bind: [randomUUID(), randomUUID()], transaction, type: QueryTypes.SELECT },
      );
    });
    expect(plan.map((row) => row['QUERY PLAN']).join('\n')).toMatch(/annotation_study_idx/);
  });

  it('rejects a study_node insert whose owner_id does not match its study owner', async () => {
    const owner = await insertUser();
    const otherOwner = await insertUser();
    const studyId = await insertStudy(owner);

    await expect(
      db.query(
        `INSERT INTO study_node (study_id, owner_id, type, origin, body)
         VALUES ($1, $2, 'thought', 'user', 'T')`,
        {
          bind: [studyId, otherOwner],
          type: QueryTypes.INSERT,
        },
      ),
    ).rejects.toThrow(/study_node_study_owner_fk/);
  });

  it('rejects a study_event insert whose owner_id does not match its study owner', async () => {
    const owner = await insertUser();
    const otherOwner = await insertUser();
    const studyId = await insertStudy(owner);

    await expect(
      db.query(
        `INSERT INTO study_event (study_id, owner_id, sequence, event_type)
         VALUES ($1, $2, 1, 'test')`,
        { bind: [studyId, otherOwner], type: QueryTypes.INSERT },
      ),
    ).rejects.toThrow(/study_event_study_owner_fk/);
  });

  async function insertNode(studyId: string, ownerId: string): Promise<string> {
    const [row] = await db.query<{ id: string }>(
      `INSERT INTO study_node (study_id, owner_id, type, origin, title, question_status)
       VALUES ($1, $2, 'question', 'user', 'Q', 'open') RETURNING id`,
      { bind: [studyId, ownerId], type: QueryTypes.SELECT },
    );
    if (!row) throw new Error('no node');
    return row.id;
  }

  it('rejects a study_branch whose owner or root node does not match its study (BIB-19)', async () => {
    const owner = await insertUser();
    const otherOwner = await insertUser();
    const studyId = await insertStudy(owner);
    const otherStudyId = await insertStudy(owner);
    const nodeId = await insertNode(studyId, owner);
    const otherStudyNodeId = await insertNode(otherStudyId, owner);
    const insertBranch = (study: string, branchOwner: string, root: string) =>
      db.query(`INSERT INTO study_branch (study_id, owner_id, root_node_id) VALUES ($1, $2, $3)`, {
        bind: [study, branchOwner, root],
        type: QueryTypes.INSERT,
      });

    await expect(insertBranch(studyId, otherOwner, nodeId)).rejects.toThrow(
      /study_branch_study_owner_fk/,
    );
    await expect(insertBranch(studyId, owner, otherStudyNodeId)).rejects.toThrow(
      /study_branch_root_node_fk/,
    );
    await expect(insertBranch(studyId, owner, nodeId)).resolves.toBeDefined();
  });

  it('only lets a study point at question nodes of its own study and owner (BIB-19)', async () => {
    const owner = await insertUser();
    const studyId = await insertStudy(owner);
    const otherStudyId = await insertStudy(owner);
    const nodeId = await insertNode(studyId, owner);
    const otherStudyNodeId = await insertNode(otherStudyId, owner);
    const point = (column: string, node: string) =>
      db.query(`UPDATE study SET ${column} = $2 WHERE id = $1`, {
        bind: [studyId, node],
        type: QueryTypes.UPDATE,
      });

    await expect(point('original_question_node_id', otherStudyNodeId)).rejects.toThrow(
      /study_original_question_node_fk/,
    );
    await expect(point('main_question_node_id', otherStudyNodeId)).rejects.toThrow(
      /study_main_question_node_fk/,
    );
    await expect(point('main_question_node_id', nodeId)).resolves.toBeDefined();
  });

  it('only lets a question pointer name a Question node, and pins the type of a node it names (BIB-19)', async () => {
    const owner = await insertUser();
    const studyId = await insertStudy(owner);
    const questionId = await insertNode(studyId, owner);
    const [thought] = await db.query<{ id: string }>(
      `INSERT INTO study_node (study_id, owner_id, type, origin, body)
       VALUES ($1, $2, 'thought', 'user', 'T') RETURNING id`,
      { bind: [studyId, owner], type: QueryTypes.SELECT },
    );
    if (!thought) throw new Error('no node');
    const point = (column: string, node: string) =>
      db.query(`UPDATE study SET ${column} = $2 WHERE id = $1`, {
        bind: [studyId, node],
        type: QueryTypes.UPDATE,
      });

    await expect(point('original_question_node_id', thought.id)).rejects.toThrow(
      /study_original_question_node_fk/,
    );
    await expect(point('main_question_node_id', thought.id)).rejects.toThrow(
      /study_main_question_node_fk/,
    );
    await expect(
      db.query(`UPDATE study SET question_node_type = 'thought' WHERE id = $1`, {
        bind: [studyId],
      }),
    ).rejects.toThrow(/question_node_type" can only be updated to DEFAULT/);

    await point('main_question_node_id', questionId);
    // The type of a node a pointer names cannot change underneath it (node type is immutable):
    // since BIB-25 the identity trigger refuses any type change first; the FK stays the backstop.
    await expect(
      db.query(
        `UPDATE study_node SET type = 'thought', title = NULL, question_status = NULL, body = 'T'
          WHERE id = $1`,
        { bind: [questionId] },
      ),
    ).rejects.toThrow(/type, study, owner, origin and reference are immutable/);
  });

  it('cascades hard deletes from user to study to every study-scoped row (BIB-19, BIB-20 tags)', async () => {
    const actions = await db.query<{ name: string; action: string }>(
      `SELECT conname AS name, confdeltype::text AS action
         FROM pg_constraint
        WHERE contype = 'f'
          AND conrelid::regclass::text IN
              ('study', 'study_node', 'study_event', 'study_branch', 'mutation_receipt', 'auth_session',
               'tag', 'study_tag', 'study_session', 'user_password', 'user_two_step',
               'user_recovery_code', 'notification_email')
        ORDER BY conname`,
      { type: QueryTypes.SELECT },
    );
    // c = CASCADE, a = NO ACTION (checked at the end of the statement, after the cascade).
    expect(actions).toStrictEqual([
      { name: 'auth_session_user_id_fkey', action: 'c' },
      { name: 'mutation_receipt_owner_id_fkey', action: 'c' },
      { name: 'notification_email_user_id_fkey', action: 'c' },
      { name: 'study_branch_root_node_fk', action: 'a' },
      { name: 'study_branch_study_owner_fk', action: 'c' },
      { name: 'study_event_parent_visit_fk', action: 'a' },
      { name: 'study_event_study_owner_fk', action: 'c' },
      { name: 'study_main_question_node_fk', action: 'a' },
      { name: 'study_node_canonical_node_fk', action: 'a' },
      { name: 'study_node_derived_from_note_fk', action: 'a' },
      { name: 'study_node_scripture_reference_id_fkey', action: 'a' },
      { name: 'study_node_study_owner_fk', action: 'c' },
      { name: 'study_original_question_node_fk', action: 'a' },
      { name: 'study_owner_id_fkey', action: 'c' },
      { name: 'study_session_last_visit_fk', action: 'a' },
      { name: 'study_session_study_owner_fk', action: 'c' },
      { name: 'study_starting_reference_id_fkey', action: 'a' },
      { name: 'study_tag_study_owner_fk', action: 'c' },
      { name: 'study_tag_tag_owner_fk', action: 'c' },
      { name: 'tag_owner_id_fkey', action: 'c' },
      { name: 'user_password_user_id_fkey', action: 'c' },
      { name: 'user_recovery_code_user_id_fkey', action: 'c' },
      { name: 'user_two_step_user_id_fkey', action: 'c' },
    ]);
  });

  it('refuses to hard-delete on its own a node that a question pointer or a branch names (BIB-19)', async () => {
    const owner = await insertUser();
    const studyId = await insertStudy(owner);
    const pointed = await insertNode(studyId, owner);
    const root = await insertNode(studyId, owner);
    await db.query(`UPDATE study SET main_question_node_id = $2 WHERE id = $1`, {
      bind: [studyId, pointed],
    });
    await db.query(
      `INSERT INTO study_branch (study_id, owner_id, root_node_id) VALUES ($1, $2, $3)`,
      { bind: [studyId, owner, root] },
    );
    await expect(
      db.query(`DELETE FROM study_node WHERE id = $1`, { bind: [pointed] }),
    ).rejects.toThrow(/study_main_question_node_fk/);
    await expect(
      db.query(`DELETE FROM study_node WHERE id = $1`, { bind: [root] }),
    ).rejects.toThrow(/study_branch_root_node_fk/);
  });

  // Columns: type, origin, title, question_status, scripture_reference_id, body,
  // observation_kind, conclusion_status, payload_json. Each row breaks exactly one rule.
  it.each([
    [
      'an unknown type',
      `'note', 'user', NULL, NULL, NULL, NULL, NULL, NULL, NULL`,
      /study_node_type_check/,
    ],
    [
      'a question without a statement',
      `'question', 'user', NULL, 'open', NULL, NULL, NULL, NULL, NULL`,
      /study_node_title_check/,
    ],
    [
      'a question without a status',
      `'question', 'user', 'Q', NULL, NULL, NULL, NULL, NULL, NULL`,
      /study_node_question_check/,
    ],
    [
      'an unknown question status',
      `'question', 'user', 'Q', 'maybe', NULL, NULL, NULL, NULL, NULL`,
      /study_node_question_check/,
    ],
    [
      'an empty question statement',
      `'question', 'user', '', 'open', NULL, NULL, NULL, NULL, NULL`,
      /study_node_title_check/,
    ],
    [
      'a question status on a thought',
      `'thought', 'user', NULL, 'open', NULL, 'T', NULL, NULL, NULL`,
      /study_node_question_check/,
    ],
    [
      'a Scripture node without a reference',
      `'scripture', 'scripture', NULL, NULL, NULL, NULL, NULL, NULL, NULL`,
      /study_node_scripture_check/,
    ],
    // BIB-25: origin and the four remaining types.
    [
      'an unknown origin',
      `'thought', 'robot', NULL, NULL, NULL, 'T', NULL, NULL, NULL`,
      /study_node_origin_check/,
    ],
    [
      'no origin',
      `'thought', NULL, NULL, NULL, NULL, 'T', NULL, NULL, NULL`,
      /null value in column "origin"/,
    ],
    [
      'a thought without text',
      `'thought', 'user', NULL, NULL, NULL, NULL, NULL, NULL, NULL`,
      /study_node_body_check/,
    ],
    [
      'a thought over 10,000 characters',
      `'thought', 'user', NULL, NULL, NULL, repeat('x', 10001), NULL, NULL, NULL`,
      /study_node_body_check/,
    ],
    [
      'a title on a thought',
      `'thought', 'user', 'T', NULL, NULL, 'T', NULL, NULL, NULL`,
      /study_node_title_check/,
    ],
    [
      'text on a question',
      `'question', 'user', 'Q', 'open', NULL, 'T', NULL, NULL, NULL`,
      /study_node_body_check/,
    ],
    [
      'an observation without a kind',
      `'observation', 'user', NULL, NULL, NULL, 'O', NULL, NULL, NULL`,
      /study_node_observation_check/,
    ],
    [
      'an observation kind on a thought',
      `'thought', 'user', NULL, NULL, NULL, 'T', 'interpretation', NULL, NULL`,
      /study_node_observation_check/,
    ],
    [
      'a conclusion without a status',
      `'conclusion', 'user', 'C', NULL, NULL, NULL, NULL, NULL, NULL`,
      /study_node_conclusion_check/,
    ],
    [
      'an unknown conclusion status',
      `'conclusion', 'user', 'C', NULL, NULL, NULL, NULL, 'proven', NULL`,
      /study_node_conclusion_check/,
    ],
    [
      'a source without a citation',
      `'source', 'external', 'S', NULL, NULL, NULL, NULL, NULL, NULL`,
      /study_node_source_check/,
    ],
    [
      'a source citation with neither URL nor locator',
      `'source', 'external', 'S', NULL, NULL, NULL, NULL, NULL, '{"kind": "web"}'`,
      /study_node_source_check/,
    ],
    [
      'a source title over 200 characters',
      `'source', 'external', repeat('x', 201), NULL, NULL, NULL, NULL, NULL, '{"locator": "p. 1"}'`,
      /study_node_title_check/,
    ],
    [
      'a citation on a thought',
      `'thought', 'user', NULL, NULL, NULL, 'T', NULL, NULL, '{"locator": "p. 1"}'`,
      /study_node_source_check/,
    ],
  ])('refuses %s in study_node (BIB-19, BIB-25)', async (_, values, constraint) => {
    const owner = await insertUser();
    const studyId = await insertStudy(owner);
    await expect(
      db.query(
        `INSERT INTO study_node (study_id, owner_id, type, origin, title, question_status,
           scripture_reference_id, body, observation_kind, conclusion_status, payload_json)
         VALUES ($1, $2, ${values})`,
        { bind: [studyId, owner], type: QueryTypes.INSERT },
      ),
    ).rejects.toThrow(constraint);
  });

  describe('canonical Scripture nodes (BIB-26)', () => {
    const CANONICAL_VIOLATION = { code: '23505', constraint: 'study_node_canonical_scripture_key' };

    /**
     * Two shared reference ids, upserted for the first two active verses so this file does not
     * depend on another spec having created references (rows are immutable and never deleted).
     */
    async function references(): Promise<[string, string]> {
      const verses = `SELECT v.edition_id, v.book_code, v.chapter, v.verse
                        FROM bible_verse v
                        JOIN bible_edition e ON e.id = v.edition_id AND e.activated_at IS NOT NULL
                       ORDER BY v.book_code, v.chapter, v.verse
                       LIMIT 2`;
      await db.query(
        `INSERT INTO scripture_reference
           (edition_id, book_code, start_chapter, start_verse, end_chapter, end_verse)
         SELECT edition_id, book_code, chapter, verse, chapter, verse FROM (${verses}) v
         ON CONFLICT DO NOTHING`,
      );
      const rows = await db.query<{ id: string }>(
        `SELECT r.id FROM (${verses}) v
           JOIN scripture_reference r
             ON r.edition_id = v.edition_id AND r.book_code = v.book_code
            AND r.start_chapter = v.chapter AND r.start_verse = v.verse
            AND r.end_chapter = v.chapter AND r.end_verse = v.verse
          ORDER BY v.book_code, v.chapter, v.verse`,
        { type: QueryTypes.SELECT },
      );
      const [first, second] = rows;
      if (!first || !second) throw new Error('expected two scripture references');
      return [first.id, second.id];
    }

    /** Inserts a Scripture node (canonical unless `canonical` is given); returns its id. */
    async function insertScripture(
      studyId: string,
      ownerId: string,
      referenceId: string,
      canonical: string | null = null,
      id: string = randomUUID(),
    ): Promise<string> {
      await db.query(
        `INSERT INTO study_node
           (id, study_id, owner_id, type, origin, scripture_reference_id, canonical_node_id)
         VALUES ($1, $2, $3, 'scripture', 'scripture', $4, $5)`,
        { bind: [id, studyId, ownerId, referenceId, canonical], type: QueryTypes.INSERT },
      );
      return id;
    }

    it('allows one live canonical node per study and reference; a deleted one does not count, and other references and studies are independent', async () => {
      const owner = await insertUser();
      const studyId = await insertStudy(owner);
      const otherStudyId = await insertStudy(owner);
      const [romans, other] = await references();
      const first = await insertScripture(studyId, owner, romans);
      await expect(insertScripture(studyId, owner, romans)).rejects.toMatchObject({
        parent: expect.objectContaining(CANONICAL_VIOLATION),
      });
      await insertScripture(studyId, owner, other);
      await insertScripture(otherStudyId, owner, romans);
      await db.query(`UPDATE study_node SET deleted_at = now() WHERE id = $1`, { bind: [first] });
      await expect(insertScripture(studyId, owner, romans)).resolves.toEqual(expect.any(String));
    });

    it('refuses a second live canonical node from a concurrent transaction once the first commits', async () => {
      const owner = await insertUser();
      const studyId = await insertStudy(owner);
      const [romans] = await references();
      const insert = `INSERT INTO study_node (study_id, owner_id, type, origin, scripture_reference_id)
                      VALUES ($1, $2, 'scripture', 'scripture', $3)`;
      const first = await db.transaction();
      const second = await db.transaction();
      try {
        await db.query(insert, { bind: [studyId, owner, romans], transaction: first });
        // The second insert waits on the first's uncommitted index entry, then fails on COMMIT.
        const racing = db
          .query(insert, { bind: [studyId, owner, romans], transaction: second })
          .then(
            () => 'inserted',
            (error: unknown) => error,
          );
        await first.commit();
        expect(await racing).toMatchObject({
          parent: expect.objectContaining(CANONICAL_VIOLATION),
        });
      } finally {
        await second.rollback();
      }
      const [row] = await db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM study_node WHERE study_id = $1`,
        { bind: [studyId], type: QueryTypes.SELECT },
      );
      expect(row?.n).toBe(1);
    });

    it('lets a duplicate name only a Scripture node of its own study, owner and reference, never itself; no other type can be a duplicate', async () => {
      const owner = await insertUser();
      const studyId = await insertStudy(owner);
      const otherStudyId = await insertStudy(owner);
      const [romans, other] = await references();
      const canonical = await insertScripture(studyId, owner, romans);
      const otherReference = await insertScripture(studyId, owner, other);
      const otherStudy = await insertScripture(otherStudyId, owner, romans);
      const question = await insertNode(studyId, owner);
      for (const target of [otherReference, otherStudy, question, randomUUID()]) {
        await expect(insertScripture(studyId, owner, romans, target)).rejects.toThrow(
          /study_node_canonical_node_fk/,
        );
      }
      const self = randomUUID();
      await expect(insertScripture(studyId, owner, romans, self, self)).rejects.toThrow(
        /study_node_canonical_check/,
      );
      await expect(
        db.query(
          `INSERT INTO study_node (study_id, owner_id, type, origin, body, canonical_node_id)
           VALUES ($1, $2, 'thought', 'user', 'T', $3)`,
          { bind: [studyId, owner, canonical], type: QueryTypes.INSERT },
        ),
      ).rejects.toThrow(/study_node_canonical_check/);
      // Several duplicates of one canonical node are fine, live or deleted.
      await insertScripture(studyId, owner, romans, canonical);
      await insertScripture(studyId, owner, romans, canonical);
      await expect(
        db.query(`DELETE FROM study_node WHERE id = $1`, { bind: [canonical] }),
      ).rejects.toThrow(/study_node_canonical_node_fk/);
    });

    const CHAIN_VIOLATION = {
      code: '23000',
      message: 'a duplicate study node must name a canonical node',
    };

    it('refuses a duplicate of a duplicate, and a node that duplicates name becoming a duplicate', async () => {
      const owner = await insertUser();
      const studyId = await insertStudy(owner);
      const [romans] = await references();
      const canonical = await insertScripture(studyId, owner, romans);
      const duplicate = await insertScripture(studyId, owner, romans, canonical);
      // Forward: a new row naming a duplicate.
      await expect(insertScripture(studyId, owner, romans, duplicate)).rejects.toMatchObject({
        parent: expect.objectContaining(CHAIN_VIOLATION),
      });
      // Forward via UPDATE: an existing canonical-less row re-pointed at a duplicate.
      const second = await insertScripture(studyId, owner, romans, canonical);
      await expect(
        db.query(`UPDATE study_node SET canonical_node_id = $1 WHERE id = $2`, {
          bind: [duplicate, second],
        }),
      ).rejects.toMatchObject({ parent: expect.objectContaining(CHAIN_VIOLATION) });
      // Reverse: once `canonical` is deleted and a new canonical node exists, `canonical` (which
      // duplicates still name) cannot itself become a duplicate of the new one.
      await db.query(`UPDATE study_node SET deleted_at = now() WHERE id = $1`, {
        bind: [canonical],
      });
      const replacement = await insertScripture(studyId, owner, romans);
      await expect(
        db.query(`UPDATE study_node SET canonical_node_id = $1 WHERE id = $2`, {
          bind: [replacement, canonical],
        }),
      ).rejects.toMatchObject({ parent: expect.objectContaining(CHAIN_VIOLATION) });
      // A duplicate may still be re-pointed at a canonical node.
      await db.query(`UPDATE study_node SET canonical_node_id = $1 WHERE id = $2`, {
        bind: [replacement, second],
      });
      const rows = await db.query<{ id: string }>(
        `SELECT d.id FROM study_node d JOIN study_node t ON t.id = d.canonical_node_id
          WHERE d.study_id = $1 AND t.canonical_node_id IS NOT NULL`,
        { bind: [studyId], type: QueryTypes.SELECT },
      );
      expect(rows).toStrictEqual([]);
    });

    it('serializes a node becoming a duplicate against a concurrent duplicate naming it', async () => {
      const owner = await insertUser();
      const studyId = await insertStudy(owner);
      const [romans] = await references();
      const target = await insertScripture(studyId, owner, romans);
      await db.query(`UPDATE study_node SET deleted_at = now() WHERE id = $1`, { bind: [target] });
      const replacement = await insertScripture(studyId, owner, romans);
      const first = await db.transaction();
      const second = await db.transaction();
      try {
        await db.query(`UPDATE study_node SET canonical_node_id = $1 WHERE id = $2`, {
          bind: [replacement, target],
          transaction: first,
        });
        // The second insert's trigger waits on the first's row lock, then sees `target` is now a
        // duplicate.
        const racing = insertScriptureIn(second, studyId, owner, romans, target).then(
          () => 'inserted',
          (error: unknown) => error,
        );
        await first.commit();
        expect(await racing).toMatchObject({ parent: expect.objectContaining(CHAIN_VIOLATION) });
      } finally {
        await second.rollback();
      }
    });

    async function insertScriptureIn(
      transaction: Awaited<ReturnType<typeof db.transaction>>,
      studyId: string,
      ownerId: string,
      referenceId: string,
      canonical: string,
    ): Promise<void> {
      await db.query(
        `INSERT INTO study_node
           (study_id, owner_id, type, origin, scripture_reference_id, canonical_node_id)
         VALUES ($1, $2, 'scripture', 'scripture', $3, $4)`,
        { bind: [studyId, ownerId, referenceId, canonical], type: QueryTypes.INSERT, transaction },
      );
    }

    it('purges a study holding a canonical node and its duplicates in one statement', async () => {
      const owner = await insertUser();
      const studyId = await insertStudy(owner);
      const [romans] = await references();
      const canonical = await insertScripture(studyId, owner, romans);
      await insertScripture(studyId, owner, romans, canonical);
      await insertScripture(studyId, owner, romans, canonical);
      await db.query(`DELETE FROM study WHERE id = $1`, { bind: [studyId] });
      const [row] = await db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM study_node WHERE study_id = $1`,
        { bind: [studyId], type: QueryTypes.SELECT },
      );
      expect(row?.n).toBe(0);
    });
  });

  describe('study_edge (BIB-27)', () => {
    async function insertThought(studyId: string, ownerId: string): Promise<string> {
      const id = randomUUID();
      await db.query(
        `INSERT INTO study_node (id, study_id, owner_id, type, origin, body)
         VALUES ($1, $2, $3, 'thought', 'user', 'T')`,
        { bind: [id, studyId, ownerId], type: QueryTypes.INSERT },
      );
      return id;
    }

    interface EdgeRow {
      studyId: string;
      ownerId: string;
      source: string;
      target: string;
      type?: string;
      note?: string | null;
      deleted?: boolean;
    }

    async function insertEdge(row: EdgeRow): Promise<string> {
      const id = randomUUID();
      await db.query(
        `INSERT INTO study_edge
           (id, study_id, owner_id, source_node_id, target_node_id, type, note, origin, deleted_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'user', CASE WHEN $8 THEN now() END)`,
        {
          bind: [
            id,
            row.studyId,
            row.ownerId,
            row.source,
            row.target,
            row.type ?? 'supports',
            row.note ?? null,
            row.deleted ?? false,
          ],
          type: QueryTypes.INSERT,
        },
      );
      return id;
    }

    const violation = (code: string, constraint?: string) => ({
      parent: expect.objectContaining(constraint ? { code, constraint } : { code }),
    });

    async function fixture() {
      const owner = await insertUser();
      const studyId = await insertStudy(owner);
      const [a, b] = [await insertThought(studyId, owner), await insertThought(studyId, owner)];
      const [low, high] = [a, b].sort() as [string, string];
      return { owner, studyId, a, b, low, high };
    }

    it('refuses a self-edge, an unsorted two-way edge, an unknown type, a 2,001-character note and an unknown origin', async () => {
      const { owner, studyId, a, low, high } = await fixture();
      const base = { studyId, ownerId: owner };
      await expect(insertEdge({ ...base, source: a, target: a })).rejects.toMatchObject(
        violation('23514', 'study_edge_no_self_check'),
      );
      for (const type of ['related_to', 'parallels']) {
        await expect(
          insertEdge({ ...base, source: high, target: low, type }),
        ).rejects.toMatchObject(violation('23514', 'study_edge_symmetric_order_check'));
      }
      await expect(
        insertEdge({ ...base, source: low, target: high, type: 'implies' }),
      ).rejects.toMatchObject(violation('23514', 'study_edge_type_check'));
      await expect(
        insertEdge({ ...base, source: low, target: high, note: 'x'.repeat(2001) }),
      ).rejects.toMatchObject(violation('23514', 'study_edge_note_check'));
      await expect(
        insertEdge({ ...base, source: low, target: high, note: '' }),
      ).rejects.toMatchObject(violation('23514', 'study_edge_note_check'));
      await expect(
        db.query(
          `INSERT INTO study_edge (study_id, owner_id, source_node_id, target_node_id, type, origin)
           VALUES ($1, $2, $3, $4, 'supports', 'external')`,
          { bind: [studyId, owner, low, high] },
        ),
        // BIB-42's provenance CHECK refuses an unknown origin too; PostgreSQL checks CHECKs in
        // name order, so it is the one reported.
      ).rejects.toMatchObject(violation('23514', 'study_edge_ai_provenance_check'));
      // Sorted two-way and both directed directions are fine; a 2,000-character note too.
      await insertEdge({ ...base, source: low, target: high, type: 'related_to' });
      await insertEdge({ ...base, source: high, target: low, note: 'x'.repeat(2000) });
      await insertEdge({ ...base, source: low, target: high });
    });

    it('refuses an endpoint from another study of the same owner, or from another owner, and an edge naming another owner', async () => {
      const { owner, studyId, a } = await fixture();
      const otherStudy = await insertStudy(owner);
      const elsewhere = await insertThought(otherStudy, owner);
      const stranger = await insertUser();
      const strangerStudy = await insertStudy(stranger);
      const foreign = await insertThought(strangerStudy, stranger);
      for (const [source, target] of [
        [a, elsewhere],
        [elsewhere, a],
        [a, foreign],
        [foreign, a],
      ] as const) {
        await expect(insertEdge({ studyId, ownerId: owner, source, target })).rejects.toMatchObject(
          violation('23503'),
        );
      }
      // The stranger cannot write an edge into this study even between its own nodes' ids.
      await expect(
        insertEdge({ studyId, ownerId: stranger, source: a, target: foreign }),
      ).rejects.toMatchObject(violation('23503'));
    });

    it('allows one live edge per study, source, target and type; a removed one does not block, and other types and directions are separate', async () => {
      const { owner, studyId, a, b } = await fixture();
      const base = { studyId, ownerId: owner };
      const first = await insertEdge({ ...base, source: a, target: b });
      await expect(insertEdge({ ...base, source: a, target: b })).rejects.toMatchObject(
        violation('23505', 'study_edge_live_key'),
      );
      await insertEdge({ ...base, source: b, target: a });
      await insertEdge({ ...base, source: a, target: b, type: 'qualifies' });
      await db.query(`UPDATE study_edge SET deleted_at = now() WHERE id = $1`, { bind: [first] });
      await expect(insertEdge({ ...base, source: a, target: b })).resolves.toEqual(
        expect.any(String),
      );
      await insertEdge({ ...base, source: a, target: b, deleted: true });
    });

    it('refuses changing endpoints, study, owner or origin, and allows type, note, revision and deletion', async () => {
      const { owner, studyId, a, b } = await fixture();
      const c = await insertThought(studyId, owner);
      const otherStudy = await insertStudy(owner);
      const edge = await insertEdge({ studyId, ownerId: owner, source: a, target: b });
      const IMMUTABLE = violation('23000');
      for (const [column, value] of [
        ['source_node_id', c],
        ['target_node_id', c],
        ['study_id', otherStudy],
        ['owner_id', await insertUser()],
        ['origin', 'ai'],
      ] as const) {
        await expect(
          db.query(`UPDATE study_edge SET ${column} = $1 WHERE id = $2`, { bind: [value, edge] }),
        ).rejects.toMatchObject(IMMUTABLE);
      }
      await db.query(
        `UPDATE study_edge
            SET type = 'qualifies', note = 'n', revision = revision + 1, deleted_at = now(),
                updated_at = now()
          WHERE id = $1`,
        { bind: [edge] },
      );
    });

    it('purges a study holding nodes and edges in one statement, and refuses to hard-delete a node an edge names on its own', async () => {
      const { owner, studyId, a, b } = await fixture();
      await insertEdge({ studyId, ownerId: owner, source: a, target: b });
      await expect(
        db.query(`DELETE FROM study_node WHERE id = $1`, { bind: [a] }),
      ).rejects.toMatchObject(violation('23503', 'study_edge_source_node_fk'));
      await db.query(`DELETE FROM study WHERE id = $1`, { bind: [studyId] });
      const [row] = await db.query<{ edges: number; nodes: number }>(
        `SELECT (SELECT count(*)::int FROM study_edge WHERE study_id = $1) AS edges,
                (SELECT count(*)::int FROM study_node WHERE study_id = $1) AS nodes`,
        { bind: [studyId], type: QueryTypes.SELECT },
      );
      expect(row).toStrictEqual({ edges: 0, nodes: 0 });
    });
  });
  describe('study_node_position and study_view_state (BIB-28)', () => {
    async function insertThought(studyId: string, ownerId: string): Promise<string> {
      const id = randomUUID();
      await db.query(
        `INSERT INTO study_node (id, study_id, owner_id, type, origin, body)
         VALUES ($1, $2, $3, 'thought', 'user', 'T')`,
        { bind: [id, studyId, ownerId], type: QueryTypes.INSERT },
      );
      return id;
    }

    const insertPosition = (studyId: string, ownerId: string, nodeId: string, x = 0, y = 0) =>
      db.query(
        `INSERT INTO study_node_position (study_id, owner_id, node_id, x, y)
         VALUES ($1, $2, $3, $4, $5)`,
        { bind: [studyId, ownerId, nodeId, x, y], type: QueryTypes.INSERT },
      );

    const violation = (code: string, constraint?: string) => ({
      parent: expect.objectContaining(constraint ? { code, constraint } : { code }),
    });

    it("refuses a position for another study's node, another owner's node, or naming another owner", async () => {
      const owner = await insertUser();
      const studyId = await insertStudy(owner);
      const own = await insertThought(studyId, owner);
      const otherStudy = await insertStudy(owner);
      const elsewhere = await insertThought(otherStudy, owner);
      const stranger = await insertUser();
      const strangerStudy = await insertStudy(stranger);
      const foreign = await insertThought(strangerStudy, stranger);
      for (const nodeId of [elsewhere, foreign]) {
        await expect(insertPosition(studyId, owner, nodeId)).rejects.toMatchObject(
          violation('23503', 'study_node_position_node_fk'),
        );
      }
      await expect(insertPosition(studyId, stranger, own)).rejects.toMatchObject(
        violation('23503'),
      );
      await insertPosition(studyId, owner, own);
      await expect(insertPosition(studyId, owner, own)).rejects.toMatchObject(
        violation('23505', 'study_node_position_pkey'),
      );
    });

    it('refuses coordinates outside ±1,000,000, NaN and the infinities', async () => {
      const owner = await insertUser();
      const studyId = await insertStudy(owner);
      const node = await insertThought(studyId, owner);
      for (const [x, y] of [
        [1_000_000.5, 0],
        [0, -1_000_001],
        ['NaN', 0],
        [0, 'Infinity'],
        ['-Infinity', 0],
      ] as const) {
        await expect(
          db.query(
            `INSERT INTO study_node_position (study_id, owner_id, node_id, x, y)
             VALUES ($1, $2, $3, $4::double precision, $5::double precision)`,
            { bind: [studyId, owner, node, String(x), String(y)], type: QueryTypes.INSERT },
          ),
        ).rejects.toMatchObject(violation('23514', 'study_node_position_bounds_check'));
      }
      await insertPosition(studyId, owner, node, 1_000_000, -1_000_000);
    });

    it('keeps one view state per study, refuses one naming another owner, and a revision below 1', async () => {
      const owner = await insertUser();
      const studyId = await insertStudy(owner);
      const stranger = await insertUser();
      const insert = (ownerId: string, revision = 1) =>
        db.query(
          `INSERT INTO study_view_state (study_id, owner_id, revision) VALUES ($1, $2, $3)`,
          { bind: [studyId, ownerId, revision], type: QueryTypes.INSERT },
        );
      await expect(insert(stranger)).rejects.toMatchObject(
        violation('23503', 'study_view_state_study_owner_fk'),
      );
      await expect(insert(owner, 0)).rejects.toMatchObject(
        violation('23514', 'study_view_state_revision_check'),
      );
      await insert(owner);
      await expect(insert(owner)).rejects.toMatchObject(
        violation('23505', 'study_view_state_study_key'),
      );
    });

    it('a hard node delete removes its position; a soft delete keeps it; a study purge removes positions and view state in one statement', async () => {
      const owner = await insertUser();
      const studyId = await insertStudy(owner);
      const [a, b, c] = [
        await insertThought(studyId, owner),
        await insertThought(studyId, owner),
        await insertThought(studyId, owner),
      ];
      for (const node of [a, b, c]) await insertPosition(studyId, owner, node);
      await db.query(
        `INSERT INTO study_view_state (study_id, owner_id, revision) VALUES ($1, $2, 4)`,
        { bind: [studyId, owner], type: QueryTypes.INSERT },
      );
      await db.query(`DELETE FROM study_node WHERE id = $1`, { bind: [a] });
      await db.query(`UPDATE study_node SET deleted_at = now() WHERE id = $1`, { bind: [b] });
      const count = async () => {
        const [row] = await db.query<{ positions: number; viewStates: number }>(
          `SELECT (SELECT count(*)::int FROM study_node_position WHERE study_id = $1) AS positions,
                  (SELECT count(*)::int FROM study_view_state WHERE study_id = $1) AS "viewStates"`,
          { bind: [studyId], type: QueryTypes.SELECT },
        );
        return row;
      };
      expect(await count()).toStrictEqual({ positions: 2, viewStates: 1 });
      await db.query(`DELETE FROM study WHERE id = $1`, { bind: [studyId] });
      expect(await count()).toStrictEqual({ positions: 0, viewStates: 0 });
    });
  });

  describe('study_branch_member and one branch per root (BIB-60)', () => {
    async function insertNode(studyId: string, ownerId: string, type = 'thought'): Promise<string> {
      const id = randomUUID();
      await db.query(
        type === 'question'
          ? `INSERT INTO study_node (id, study_id, owner_id, type, origin, title, question_status)
             VALUES ($1, $2, $3, 'question', 'user', 'Q', 'open')`
          : `INSERT INTO study_node (id, study_id, owner_id, type, origin, body)
             VALUES ($1, $2, $3, 'thought', 'user', 'T')`,
        { bind: [id, studyId, ownerId], type: QueryTypes.INSERT },
      );
      return id;
    }

    async function insertBranch(studyId: string, ownerId: string, rootNodeId: string) {
      const id = randomUUID();
      await db.query(
        `INSERT INTO study_branch (id, study_id, owner_id, root_node_id) VALUES ($1, $2, $3, $4)`,
        { bind: [id, studyId, ownerId, rootNodeId], type: QueryTypes.INSERT },
      );
      return id;
    }

    const insertMember = (studyId: string, ownerId: string, branchId: string, nodeId: string) =>
      db.query(
        `INSERT INTO study_branch_member (study_id, owner_id, branch_id, node_id)
         VALUES ($1, $2, $3, $4)`,
        { bind: [studyId, ownerId, branchId, nodeId], type: QueryTypes.INSERT },
      );

    const violation = (code: string, constraint: string) => ({
      parent: expect.objectContaining({ code, constraint }),
    });

    it("refuses a member naming another study's branch, another study's or owner's node, or another owner, and a node twice in a branch", async () => {
      const owner = await insertUser();
      const studyId = await insertStudy(owner);
      const branch = await insertBranch(
        studyId,
        owner,
        await insertNode(studyId, owner, 'question'),
      );
      const node = await insertNode(studyId, owner);
      const otherStudy = await insertStudy(owner);
      const otherBranch = await insertBranch(
        otherStudy,
        owner,
        await insertNode(otherStudy, owner, 'question'),
      );
      const elsewhere = await insertNode(otherStudy, owner);
      const stranger = await insertUser();
      const foreign = await insertNode(await insertStudy(stranger), stranger);

      await expect(insertMember(studyId, owner, otherBranch, node)).rejects.toMatchObject(
        violation('23503', 'study_branch_member_branch_fk'),
      );
      for (const nodeId of [elsewhere, foreign]) {
        await expect(insertMember(studyId, owner, branch, nodeId)).rejects.toMatchObject(
          violation('23503', 'study_branch_member_node_fk'),
        );
      }
      await expect(insertMember(studyId, stranger, branch, node)).rejects.toMatchObject(
        violation('23503', 'study_branch_member_study_owner_fk'),
      );
      await insertMember(studyId, owner, branch, node);
      await expect(insertMember(studyId, owner, branch, node)).rejects.toMatchObject(
        violation('23505', 'study_branch_member_pkey'),
      );
    });

    it('refuses a second branch with the same root, and a branch revision below 1', async () => {
      const owner = await insertUser();
      const studyId = await insertStudy(owner);
      const root = await insertNode(studyId, owner, 'question');
      const branch = await insertBranch(studyId, owner, root);
      await expect(insertBranch(studyId, owner, root)).rejects.toMatchObject(
        violation('23505', 'study_branch_root_key'),
      );
      await expect(
        db.query(`UPDATE study_branch SET revision = 0 WHERE id = $1`, { bind: [branch] }),
      ).rejects.toMatchObject(violation('23514', 'study_branch_revision_check'));
    });

    it('purges a study holding branches and members in one statement, and refuses to hard-delete a member node or a branch with members on its own', async () => {
      const owner = await insertUser();
      const studyId = await insertStudy(owner);
      const branch = await insertBranch(
        studyId,
        owner,
        await insertNode(studyId, owner, 'question'),
      );
      const node = await insertNode(studyId, owner);
      await insertMember(studyId, owner, branch, node);
      await expect(
        db.query(`DELETE FROM study_node WHERE id = $1`, { bind: [node] }),
      ).rejects.toMatchObject(violation('23503', 'study_branch_member_node_fk'));
      await expect(
        db.query(`DELETE FROM study_branch WHERE id = $1`, { bind: [branch] }),
      ).rejects.toMatchObject(violation('23503', 'study_branch_member_branch_fk'));
      await db.query(`DELETE FROM study WHERE id = $1`, { bind: [studyId] });
      const [row] = await db.query<{ branches: number; members: number }>(
        `SELECT (SELECT count(*)::int FROM study_branch WHERE study_id = $1) AS branches,
                (SELECT count(*)::int FROM study_branch_member WHERE study_id = $1) AS members`,
        { bind: [studyId], type: QueryTypes.SELECT },
      );
      expect(row).toStrictEqual({ branches: 0, members: 0 });
    });
  });

  describe('node_version, node_version_evidence and study_node.established_at (BIB-30)', () => {
    async function insertConclusion(
      studyId: string,
      ownerId: string,
      status = 'tentative',
      establishedAt: string | null = null,
    ): Promise<string> {
      const id = randomUUID();
      await db.query(
        `INSERT INTO study_node (id, study_id, owner_id, type, origin, title, conclusion_status,
                                 established_at)
         VALUES ($1, $2, $3, 'conclusion', 'user', 'C', $4, $5)`,
        { bind: [id, studyId, ownerId, status, establishedAt], type: QueryTypes.INSERT },
      );
      return id;
    }

    async function insertThought(studyId: string, ownerId: string): Promise<string> {
      const id = randomUUID();
      await db.query(
        `INSERT INTO study_node (id, study_id, owner_id, type, origin, body)
         VALUES ($1, $2, $3, 'thought', 'user', 'T')`,
        { bind: [id, studyId, ownerId], type: QueryTypes.INSERT },
      );
      return id;
    }

    async function insertEdge(studyId: string, ownerId: string, source: string, target: string) {
      const id = randomUUID();
      await db.query(
        `INSERT INTO study_edge (id, study_id, owner_id, source_node_id, target_node_id, type, origin)
         VALUES ($1, $2, $3, $4, $5, 'supports', 'user')`,
        { bind: [id, studyId, ownerId, source, target], type: QueryTypes.INSERT },
      );
      return id;
    }

    const insertVersion = async (
      studyId: string,
      ownerId: string,
      nodeId: string,
      overrides: Partial<{
        number: number;
        action: string;
        status: string;
        established: boolean;
        reason: string | null;
      }> = {},
    ): Promise<string> => {
      const id = randomUUID();
      const o = {
        number: 1,
        action: 'created',
        status: 'tentative',
        established: false,
        reason: null,
        ...overrides,
      };
      await db.query(
        `INSERT INTO node_version (id, node_id, study_id, owner_id, version_number, action,
                                   statement, conclusion_status, established, change_reason)
         VALUES ($1, $2, $3, $4, $5, $6, 'C', $7, $8, $9)`,
        {
          bind: [
            id,
            nodeId,
            studyId,
            ownerId,
            o.number,
            o.action,
            o.status,
            o.established,
            o.reason,
          ],
          type: QueryTypes.INSERT,
        },
      );
      return id;
    };

    const insertEvidence = (
      studyId: string,
      ownerId: string,
      versionId: string,
      edgeId: string,
      nodeId: string,
    ) =>
      db.query(
        `INSERT INTO node_version_evidence (version_id, study_id, owner_id, edge_id, edge_type, role,
                                            node_id, node_revision)
         VALUES ($1, $2, $3, $4, 'supports', 'supporting', $5, 1)`,
        { bind: [versionId, studyId, ownerId, edgeId, nodeId], type: QueryTypes.INSERT },
      );

    const violation = (code: string, constraint: string) => ({
      parent: expect.objectContaining({ code, constraint }),
    });

    it('allows established_at only on a supported conclusion', async () => {
      const owner = await insertUser();
      const studyId = await insertStudy(owner);
      await insertConclusion(studyId, owner, 'supported', '2026-10-08T10:00:00Z');
      await expect(
        insertConclusion(studyId, owner, 'challenged', '2026-10-08T10:00:00Z'),
      ).rejects.toMatchObject(violation('23514', 'study_node_established_check'));
      const thought = await insertThought(studyId, owner);
      await expect(
        db.query(`UPDATE study_node SET established_at = now() WHERE id = $1`, { bind: [thought] }),
      ).rejects.toMatchObject(violation('23514', 'study_node_established_check'));
    });

    it("refuses a version of a non-conclusion node or of another study's or owner's node, a duplicate number, and the checks on status, marker and reason", async () => {
      const owner = await insertUser();
      const studyId = await insertStudy(owner);
      const conclusion = await insertConclusion(studyId, owner);
      await insertVersion(studyId, owner, conclusion);
      const otherStudy = await insertStudy(owner);
      const elsewhere = await insertConclusion(otherStudy, owner);
      const thought = await insertThought(studyId, owner);
      const stranger = await insertUser();

      for (const nodeId of [elsewhere, thought]) {
        await expect(insertVersion(studyId, owner, nodeId)).rejects.toMatchObject(
          violation('23503', 'node_version_node_fk'),
        );
      }
      await expect(
        insertVersion(studyId, stranger, conclusion, { number: 2 }),
      ).rejects.toMatchObject(violation('23503', 'node_version_study_owner_fk'));
      await expect(insertVersion(studyId, owner, conclusion)).rejects.toMatchObject(
        violation('23505', 'node_version_node_id_version_number_key'),
      );
      await expect(
        insertVersion(studyId, owner, conclusion, { number: 2, established: true }),
      ).rejects.toMatchObject(violation('23514', 'node_version_established_check'));
      for (const action of ['revised', 'abandoned']) {
        await expect(
          insertVersion(studyId, owner, conclusion, { number: 2, action, status: action }),
        ).rejects.toMatchObject(violation('23514', 'node_version_reason_required_check'));
      }
      await expect(
        insertVersion(studyId, owner, conclusion, { number: 2, status: 'open' }),
      ).rejects.toMatchObject(violation('23514', 'node_version_status_check'));
    });

    it("refuses evidence naming another study's edge or node, and refuses every update of a version or its evidence", async () => {
      const owner = await insertUser();
      const studyId = await insertStudy(owner);
      const conclusion = await insertConclusion(studyId, owner);
      const thought = await insertThought(studyId, owner);
      const edge = await insertEdge(studyId, owner, thought, conclusion);
      const version = await insertVersion(studyId, owner, conclusion);
      const otherStudy = await insertStudy(owner);
      const otherThought = await insertThought(otherStudy, owner);
      const otherConclusion = await insertConclusion(otherStudy, owner);
      const otherEdge = await insertEdge(otherStudy, owner, otherThought, otherConclusion);

      await expect(
        insertEvidence(studyId, owner, version, otherEdge, thought),
      ).rejects.toMatchObject(violation('23503', 'node_version_evidence_edge_fk'));
      await expect(
        insertEvidence(studyId, owner, version, edge, otherThought),
      ).rejects.toMatchObject(violation('23503', 'node_version_evidence_node_fk'));
      await insertEvidence(studyId, owner, version, edge, thought);
      await expect(
        db.query(`UPDATE node_version SET statement = 'Rewritten' WHERE id = $1`, {
          bind: [version],
        }),
      ).rejects.toMatchObject({ parent: expect.objectContaining({ code: '23000' }) });
      await expect(
        db.query(`UPDATE node_version_evidence SET node_revision = 2 WHERE version_id = $1`, {
          bind: [version],
        }),
      ).rejects.toMatchObject({ parent: expect.objectContaining({ code: '23000' }) });
    });

    it('purges nodes, edges, versions and evidence in one statement', async () => {
      const owner = await insertUser();
      const studyId = await insertStudy(owner);
      const conclusion = await insertConclusion(studyId, owner);
      const thought = await insertThought(studyId, owner);
      const edge = await insertEdge(studyId, owner, thought, conclusion);
      const version = await insertVersion(studyId, owner, conclusion);
      await insertEvidence(studyId, owner, version, edge, thought);
      await db.query(`DELETE FROM study WHERE id = $1`, { bind: [studyId] });
      const [row] = await db.query<Record<string, number>>(
        `SELECT (SELECT count(*)::int FROM study_node WHERE study_id = $1) AS nodes,
                (SELECT count(*)::int FROM study_edge WHERE study_id = $1) AS edges,
                (SELECT count(*)::int FROM node_version WHERE study_id = $1) AS versions,
                (SELECT count(*)::int FROM node_version_evidence WHERE study_id = $1) AS evidence`,
        { bind: [studyId], type: QueryTypes.SELECT },
      );
      expect(row).toStrictEqual({ nodes: 0, edges: 0, versions: 0, evidence: 0 });
    });
  });
});
