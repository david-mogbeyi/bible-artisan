import type { MigrationContext } from '../src/database/migrator';

// `auth_session.device_label`: what Settings calls a signed-in device ("Chrome on Mac"), worked out
// from the User-Agent when the session starts. The User-Agent itself is never stored. NULL: a
// session from before this column, or a client that did not say what it is.
export async function up({ context }: { context: MigrationContext }): Promise<void> {
  await context.query(`
    ALTER TABLE auth_session
      ADD COLUMN device_label text,
      ADD CONSTRAINT auth_session_device_label_check CHECK (length(device_label) <= 40);
  `);
}

export async function down({ context }: { context: MigrationContext }): Promise<void> {
  await context.query(`ALTER TABLE auth_session DROP COLUMN device_label;`);
}
