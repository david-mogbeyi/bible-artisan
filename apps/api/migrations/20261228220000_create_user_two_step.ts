import type { MigrationContext } from '../src/database/migrator';

// Two-step sign-in: the secret an authenticator app shares with the account, and single-use
// recovery codes for when the app is gone.
//
// `secret_sealed` is encrypted (AES-256-GCM, TWO_STEP_KEY): unlike a password it has to be read
// back. `enabled_at` is null until a first code proves the app was set up. `last_used_step` is the
// 30-second step of the last code taken, so none is taken twice. Wrong codes are counted here, not
// with the passwords, because the right password clears that count. Recovery codes are kept as
// hashes and deleted when used.
//
// Both tables go with their account. `down` drops them, so two-step sign-in ends for everyone.
export async function up({ context }: { context: MigrationContext }): Promise<void> {
  await context.query(`
    CREATE TABLE user_two_step (
      user_id uuid PRIMARY KEY REFERENCES "user" (id) ON DELETE CASCADE,
      secret_sealed text NOT NULL,
      enabled_at timestamptz,
      last_used_step integer NOT NULL DEFAULT 0,
      failed_attempts integer NOT NULL DEFAULT 0,
      attempts_since timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT user_two_step_secret_sealed_check CHECK (secret_sealed LIKE 'v1.%'),
      CONSTRAINT user_two_step_failed_attempts_check CHECK (failed_attempts >= 0)
    );
    CREATE TABLE user_recovery_code (
      user_id uuid NOT NULL REFERENCES user_two_step (user_id) ON DELETE CASCADE,
      code_hash text NOT NULL,
      PRIMARY KEY (user_id, code_hash),
      CONSTRAINT user_recovery_code_hash_check CHECK (code_hash ~ '^[0-9a-f]{64}$')
    );
    ALTER TABLE notification_email
      DROP CONSTRAINT notification_email_kind_check,
      ADD CONSTRAINT notification_email_kind_check
        CHECK (kind IN ('email_changed', 'password_changed', 'new_sign_in', 'study_reminder',
                        'two_step_on', 'two_step_off'));
  `);
}

export async function down({ context }: { context: MigrationContext }): Promise<void> {
  await context.query(`
    DELETE FROM notification_email WHERE kind IN ('two_step_on', 'two_step_off');
    ALTER TABLE notification_email
      DROP CONSTRAINT notification_email_kind_check,
      ADD CONSTRAINT notification_email_kind_check
        CHECK (kind IN ('email_changed', 'password_changed', 'new_sign_in', 'study_reminder'));
    DROP TABLE user_recovery_code;
    DROP TABLE user_two_step;
  `);
}
