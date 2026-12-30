import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UnauthenticatedError } from '../../common/errors/domain-errors';
import { ClaudeConnectionService } from './claude-connection.service';
import { FOR_CLAUDE, IS_PUBLIC } from './public.decorator';
import { readSessionToken } from './session-cookie';
import { SessionService } from './session.service';

export interface AuthenticatedRequest {
  headers: Record<string, string | string[] | undefined>;
  /** `sessionId` is null on a route for Claude, which signs in with its key, not a session. */
  auth?: { userId: string; sessionId: string | null };
}

/**
 * Global default-deny guard (registered as APP_GUARD by IdentityModule). Resolves the session
 * cookie and attaches `{ sessionId, userId }` to the request; owner scope must come from here,
 * never from the request body or params (NFR-SEC-001). No valid session → 401.
 *
 * A route marked `@ForClaude()` takes the account's Claude key instead (`Authorization: Bearer`),
 * and only that; every other route takes only a session. So Claude's key can never add its own
 * drafts to a study or reach the rest of the API (ADR 0003).
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    private readonly claude: ClaudeConnectionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const forClaude = this.reflector.getAllAndOverride<boolean | undefined>(FOR_CLAUDE, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (forClaude) {
      const userId = await this.claude.resolve(request.headers.authorization);
      if (!userId) throw new UnauthenticatedError();
      request.auth = { userId, sessionId: null };
      return true;
    }
    const token = readSessionToken(request.headers.cookie);
    const session = token ? await this.sessions.resolve(token) : null;
    if (!session) throw new UnauthenticatedError();
    request.auth = session;
    return true;
  }
}
