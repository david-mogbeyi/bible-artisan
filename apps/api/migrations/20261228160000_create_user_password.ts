import type { MigrationContext } from '../src/database/migrator';

// `user_password`: the hash a user signs in with (ADR 0001, "email and password sign-in" addendum).
// A table of its own, so no read of `user` (GET /me, the account export) can ever carry a hash.
// - PK user_id -> user ON DELETE CASCADE: one password per account, gone with it (BIB-48's purge).
// - No row: the account never chose a password (it signed in with emailed codes) and has to set one
//   with an emailed code before it can sign in.
// - failed_attempts counts sign-in tries since attempts_since: the limit on guessing.
//
// `down` needs no study-data opt-in, like the other auth tables: it loses no study data, and a
// password can always be chosen again with an emailed code.
export async function up({ context }: { context: MigrationContext }): Promise<void> {
  await context.query(`
    CREATE TABLE user_password (
      user_id uuid PRIMARY KEY REFERENCES "user" (id) ON DELETE CASCADE,
      password_hash text NOT NULL,
      failed_attempts integer NOT NULL DEFAULT 0,
      attempts_since timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT user_password_hash_check CHECK (password_hash LIKE 'scrypt$%'),
      CONSTRAINT user_password_failed_attempts_check CHECK (failed_attempts >= 0)
    );
  `);
}

export async function down({ context }: { context: MigrationContext }): Promise<void> {
  await context.query(`DROP TABLE IF EXISTS user_password;`);
}
