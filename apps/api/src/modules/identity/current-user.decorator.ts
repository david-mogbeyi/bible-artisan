import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { UnauthenticatedError } from '../../common/errors/domain-errors';
import type { AuthenticatedRequest } from './session.guard';

/** The signed-in user's ID from the session (set by SessionGuard). Use it as `owner_id`. */
export const CurrentUserId = createParamDecorator((_: unknown, context: ExecutionContext) => {
  const userId = context.switchToHttp().getRequest<AuthenticatedRequest>().auth?.userId;
  if (!userId) throw new UnauthenticatedError();
  return userId;
});

/** The ID of the session the request came with (set by SessionGuard): this very device. */
export const CurrentSessionId = createParamDecorator((_: unknown, context: ExecutionContext) => {
  const sessionId = context.switchToHttp().getRequest<AuthenticatedRequest>().auth?.sessionId;
  if (!sessionId) throw new UnauthenticatedError();
  return sessionId;
});
