import type { MigrationContext } from '../src/database/migrator';

// Emails to send, and which of them the user wants.
//
// `notification_email` is an outbox: a row is written in the transaction of the change it tells
// about, the worker sends it, and it is deleted once sent or given up on, so no address outlives
// its use. `recipient` is copied because an email change is told to the address it left. Rows go
// with their account.
//
// `down` drops only unsent notices and choices that can be made again, no study data.
export async function up({ context }: { context: MigrationContext }): Promise<void> {
  await context.query(`
    CREATE TABLE notification_email (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
      kind text NOT NULL,
      recipient text NOT NULL,
      device_label text,
      attempt_count integer NOT NULL DEFAULT 0,
      next_attempt_at timestamptz NOT NULL DEFAULT now(),
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT notification_email_kind_check
        CHECK (kind IN ('email_changed', 'password_changed', 'new_sign_in', 'study_reminder')),
      CONSTRAINT notification_email_device_label_check
        CHECK (device_label IS NULL OR kind = 'new_sign_in'),
      CONSTRAINT notification_email_attempt_count_check CHECK (attempt_count >= 0)
    );
    CREATE INDEX notification_email_next_attempt_at_idx ON notification_email (next_attempt_at);
    CREATE INDEX notification_email_user_id_idx ON notification_email (user_id);
    ALTER TABLE "user"
      ADD COLUMN sign_in_emails boolean NOT NULL DEFAULT true,
      ADD COLUMN reminder_emails boolean NOT NULL DEFAULT false,
      ADD COLUMN last_reminder_at timestamptz;
  `);
}

export async function down({ context }: { context: MigrationContext }): Promise<void> {
  await context.query(`
    ALTER TABLE "user"
      DROP COLUMN last_reminder_at,
      DROP COLUMN reminder_emails,
      DROP COLUMN sign_in_emails;
    DROP TABLE notification_email;
  `);
}
