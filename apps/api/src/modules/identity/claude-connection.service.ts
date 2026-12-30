import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { literal, Op } from 'sequelize';
import { ClaudeConnection } from '../../database/models/claude-connection.model';

/** `last_used_at` moves forward at most this often, so a chat's calls don't each write. */
const TOUCH_INTERVAL_MS = 60_000;
/** Names the key for what it is wherever it is pasted. */
const KEY_PREFIX = 'ba_claude_';
const BEARER = /^Bearer (ba_claude_[A-Za-z0-9_-]{43})$/i;

/**
 * The account's connection to Claude (ADR 0003): one key, of which only the SHA-256 is kept. It
 * works only on routes marked `@ForClaude()` (see `SessionGuard`), until the user disconnects, makes
 * a new one, or signs their other devices out (`SessionService`).
 */
@Injectable()
export class ClaudeConnectionService {
  /** A new key, shown to the user this once. The one before it stops working. */
  async connect(userId: string): Promise<{ key: string; connectedAt: Date }> {
    const key = `${KEY_PREFIX}${randomBytes(32).toString('base64url')}`;
    const connectedAt = new Date();
    await ClaudeConnection.upsert({
      userId,
      keyHash: hashKey(key),
      connectedAt,
      lastUsedAt: null,
    });
    return { key, connectedAt };
  }

  async disconnect(userId: string): Promise<void> {
    await ClaudeConnection.destroy({ where: { userId } });
  }

  find(userId: string): Promise<ClaudeConnection | null> {
    return ClaudeConnection.findByPk(userId);
  }

  /**
   * Whose key an `Authorization` header carries, or null: no key, an unknown or replaced one, or
   * an account whose deletion was asked for (the same rule as `SessionService.resolve`).
   */
  async resolve(
    authorization: string | string[] | undefined,
    now: Date = new Date(),
  ): Promise<string | null> {
    const key = typeof authorization === 'string' ? BEARER.exec(authorization)?.[1] : undefined;
    if (!key) return null;
    const connection = await ClaudeConnection.findOne({
      where: {
        keyHash: hashKey(key),
        [Op.and]: [
          literal(`NOT EXISTS (SELECT 1 FROM "user" u
                                WHERE u.id = "ClaudeConnection".user_id
                                  AND u.deletion_requested_at IS NOT NULL)`),
          literal(`NOT EXISTS (SELECT 1 FROM account_deletion d
                                WHERE d.user_id = "ClaudeConnection".user_id)`),
        ],
      },
    });
    if (!connection) return null;
    const { userId, lastUsedAt } = connection;
    if (!lastUsedAt || now.getTime() - lastUsedAt.getTime() >= TOUCH_INTERVAL_MS) {
      await ClaudeConnection.update({ lastUsedAt: now }, { where: { userId } });
    }
    return userId;
  }
}

function hashKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}
