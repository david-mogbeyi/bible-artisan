import { QueryTypes } from 'sequelize';
import { RateLimitedError } from '../../common/errors/domain-errors';
import type { Database } from '../../database/database';

export const ATTEMPT_WINDOW_MINUTES = 15;
const WINDOW_SQL = `interval '${ATTEMPT_WINDOW_MINUTES} minutes'`;

/** Tables that count wrong tries for an account, in `failed_attempts` and `attempts_since`. */
type AttemptTable = 'user_password' | 'user_two_step';

/**
 * Counts one try, atomically and BEFORE it is checked, so guesses sent at once can't exceed `max`
 * within the window; then it is a 429 with `Retry-After`. A window that has passed starts again at
 * one. Whoever finds the try was right sets the count back to 0.
 */
export async function countAttempt(
  db: Database,
  table: AttemptTable,
  userId: string,
  max: number,
): Promise<void> {
  const counted = await db.query(
    `UPDATE ${table}
        SET failed_attempts = CASE WHEN attempts_since <= now() - ${WINDOW_SQL} THEN 1
                                   ELSE failed_attempts + 1 END,
            attempts_since = CASE WHEN failed_attempts = 0
                                    OR attempts_since <= now() - ${WINDOW_SQL} THEN now()
                                  ELSE attempts_since END
      WHERE user_id = $1
        AND (failed_attempts < $2 OR attempts_since <= now() - ${WINDOW_SQL})
      RETURNING user_id`,
    { bind: [userId, max], type: QueryTypes.SELECT },
  );
  if (counted.length > 0) return;
  const [wait] = await db.query<{ seconds: number }>(
    `SELECT ceil(extract(epoch FROM attempts_since + ${WINDOW_SQL} - now()))::int AS seconds
       FROM ${table} WHERE user_id = $1`,
    { bind: [userId], type: QueryTypes.SELECT },
  );
  throw new RateLimitedError(Math.max(1, wait?.seconds ?? 1));
}
