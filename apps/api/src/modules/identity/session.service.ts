import { Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { literal, Op, type Transaction } from 'sequelize';
import { AuthSession } from '../../database/models/auth-session.model';
import { ClaudeConnection } from '../../database/models/claude-connection.model';

const DAY_MS = 24 * 60 * 60 * 1000;
/** PRD §29: 30-day absolute expiry. */
export const SESSION_ABSOLUTE_TTL_MS = 30 * DAY_MS;
/** PRD §29: 7-day inactivity expiry. */
export const SESSION_IDLE_TTL_MS = 7 * DAY_MS;
/** `last_seen_at` is moved forward at most this often, so reads don't write on every request. */
const TOUCH_INTERVAL_MS = 60_000;

export interface ResolvedSession {
  sessionId: string;
  userId: string;
}

/**
 * Server-side sessions behind the session cookie. The cookie carries a random token; only its
 * SHA-256 is stored, so a database read never yields a usable cookie.
 */
@Injectable()
export class SessionService {
  async create(
    userId: string,
    transaction: Transaction,
    now: Date = new Date(),
    deviceLabel: string | null = null,
  ): Promise<{ token: string }> {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(now.getTime() + SESSION_ABSOLUTE_TTL_MS);
    await AuthSession.create(
      {
        userId,
        tokenHash: hashToken(token),
        createdAt: now,
        lastSeenAt: now,
        expiresAt,
        deviceLabel,
      },
      { transaction },
    );
    return { token };
  }

  /**
   * The live session for `token`, or null when unknown, revoked, idle > 7 d, or > 30 d old, or
   * when its account's deletion was confirmed or matches a deletion tombstone (BIB-48: a deleted
   * account, even one a backup restore brought back with its sessions, is never served).
   */
  async resolve(token: string, now: Date = new Date()): Promise<ResolvedSession | null> {
    const session = await AuthSession.findOne({
      where: {
        tokenHash: hashToken(token),
        revokedAt: null,
        expiresAt: { [Op.gt]: now },
        lastSeenAt: { [Op.gt]: new Date(now.getTime() - SESSION_IDLE_TTL_MS) },
        [Op.and]: [
          literal(`NOT EXISTS (SELECT 1 FROM "user" u
                                WHERE u.id = "AuthSession".user_id
                                  AND u.deletion_requested_at IS NOT NULL)`),
          literal(`NOT EXISTS (SELECT 1 FROM account_deletion d
                                WHERE d.user_id = "AuthSession".user_id)`),
        ],
      },
    });
    if (!session) return null;
    if (now.getTime() - session.lastSeenAt.getTime() >= TOUCH_INTERVAL_MS) {
      await AuthSession.update({ lastSeenAt: now }, { where: { id: session.id } });
    }
    return { sessionId: session.id, userId: session.userId };
  }

  /** Whether a session that `resolve` found is still not revoked. */
  async isLive(sessionId: string, transaction: Transaction): Promise<boolean> {
    const where = { id: sessionId, revokedAt: null };
    return (await AuthSession.count({ where, transaction })) > 0;
  }

  /**
   * Revokes every live session of the user (BIB-48: account deletion signs out everywhere), and
   * their Claude key (ADR 0003): whoever got in may have made it.
   */
  async revokeAll(userId: string, transaction: Transaction, now: Date = new Date()): Promise<void> {
    await AuthSession.update(
      { revokedAt: now },
      { where: { userId, revokedAt: null }, transaction },
    );
    await ClaudeConnection.destroy({ where: { userId }, transaction });
  }

  /** Whether the user has ever signed in on a device of this name. */
  async knowsDevice(
    userId: string,
    deviceLabel: string | null,
    transaction: Transaction,
  ): Promise<boolean> {
    return (await AuthSession.count({ where: { userId, deviceLabel }, transaction })) > 0;
  }

  /** The user's live sessions, the most recently used first. */
  async list(userId: string, now: Date = new Date()): Promise<AuthSession[]> {
    return AuthSession.findAll({
      where: {
        userId,
        revokedAt: null,
        expiresAt: { [Op.gt]: now },
        lastSeenAt: { [Op.gt]: new Date(now.getTime() - SESSION_IDLE_TTL_MS) },
      },
      order: [
        ['lastSeenAt', 'DESC'],
        ['id', 'ASC'],
      ],
    });
  }

  /**
   * Revokes every live session of the user but `keepSessionId`: the device asking stays in. Their
   * Claude key goes with the others.
   */
  async revokeOthers(
    userId: string,
    keepSessionId: string,
    transaction?: Transaction,
    now: Date = new Date(),
  ): Promise<void> {
    await AuthSession.update(
      { revokedAt: now },
      { where: { userId, revokedAt: null, id: { [Op.ne]: keepSessionId } }, transaction },
    );
    await ClaudeConnection.destroy({ where: { userId }, transaction });
  }

  /** Revokes one of the user's own live sessions; false when they have no such session. */
  async revokeOwned(userId: string, sessionId: string, now: Date = new Date()): Promise<boolean> {
    const [revoked] = await AuthSession.update(
      { revokedAt: now },
      { where: { id: sessionId, userId, revokedAt: null } },
    );
    return revoked > 0;
  }

  /** Revokes the session for `token` if it exists and is not already revoked. */
  async revoke(token: string, transaction?: Transaction, now: Date = new Date()): Promise<void> {
    await AuthSession.update(
      { revokedAt: now },
      { where: { tokenHash: hashToken(token), revokedAt: null }, transaction },
    );
  }
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
