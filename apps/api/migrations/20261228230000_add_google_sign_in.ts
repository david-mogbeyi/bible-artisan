import type { MigrationContext } from '../src/database/migrator';

// The Google account a user signs in with, by Google's id for it (`sub`), never by its email:
// an email can change hands. Null: none is connected.
//
// `down` forgets the connections. An account that has no password keeps its studies and gets one
// with an emailed code.
export async function up({ context }: { context: MigrationContext }): Promise<void> {
  await context.query(`
    ALTER TABLE "user"
      ADD COLUMN google_subject text,
      ADD CONSTRAINT user_google_subject_key UNIQUE (google_subject);
    ALTER TABLE notification_email
      DROP CONSTRAINT notification_email_kind_check,
      ADD CONSTRAINT notification_email_kind_check
        CHECK (kind IN ('email_changed', 'password_changed', 'new_sign_in', 'study_reminder',
                        'two_step_on', 'two_step_off', 'google_connected', 'google_disconnected'));
  `);
}

export async function down({ context }: { context: MigrationContext }): Promise<void> {
  await context.query(`
    DELETE FROM notification_email WHERE kind IN ('google_connected', 'google_disconnected');
    ALTER TABLE notification_email
      DROP CONSTRAINT notification_email_kind_check,
      ADD CONSTRAINT notification_email_kind_check
        CHECK (kind IN ('email_changed', 'password_changed', 'new_sign_in', 'study_reminder',
                        'two_step_on', 'two_step_off'));
    ALTER TABLE "user" DROP COLUMN google_subject;
  `);
}
