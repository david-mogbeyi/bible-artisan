import {
  type AcceptDraftsResponse,
  acceptDraftsResponseSchema,
  type ClaudeConnection,
  claudeConnectionSchema,
  type ConnectClaudeResponse,
  connectClaudeResponseSchema,
  type DecideDraftsRequest,
  type DismissDraftsResponse,
  dismissDraftsResponseSchema,
  type DraftListResponse,
  draftListResponseSchema,
  IDEMPOTENCY_KEY_HEADER,
} from '@bible-artisan/contracts';
import { type QueryClient, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { apiFetch } from './api-client';
import { invalidateLibrary } from './studies';

/**
 * What Claude drafts in a study while the user talks with it (ADR 0003), and the connection that
 * lets it. A draft is not part of the study: it has its own list and is never in the graph snapshot.
 */

export type Draft = DraftListResponse['items'][number];

const draftsPath = (studyId: string) => `/studies/${encodeURIComponent(studyId)}/ai/drafts`;

/** While Claude is connected and the page is in view, how often to look for what it drew. */
export const DRAFTS_POLL_MS = 3000;

/** Under the study's key, so refreshing a study refreshes its drafts too. */
export function draftsQueryKey(studyId: string) {
  return ['studies', studyId, 'ai', 'drafts'] as const;
}

export function fetchDrafts(studyId: string): Promise<DraftListResponse> {
  return apiFetch(draftsPath(studyId), draftListResponseSchema);
}

/**
 * The open drafts, drawn as Claude records them. Without a connection nothing can arrive, so it only
 * looks again when the user comes back to the page (they may have connected it meanwhile).
 */
export function useDrafts(studyId: string, active: boolean) {
  return useQuery({
    queryKey: draftsQueryKey(studyId),
    queryFn: () => fetchDrafts(studyId),
    enabled: active,
    refetchInterval: (query) => (query.state.data?.connected ? DRAFTS_POLL_MS : false),
    refetchOnWindowFocus: 'always',
  });
}

export function acceptDrafts(
  studyId: string,
  body: DecideDraftsRequest,
  idempotencyKey: string,
): Promise<AcceptDraftsResponse> {
  return apiFetch(`${draftsPath(studyId)}/accept`, acceptDraftsResponseSchema, {
    method: 'POST',
    headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
    body: JSON.stringify(body),
  });
}

export function dismissDrafts(
  studyId: string,
  body: DecideDraftsRequest,
  idempotencyKey: string,
): Promise<DismissDraftsResponse> {
  return apiFetch(`${draftsPath(studyId)}/dismiss`, dismissDraftsResponseSchema, {
    method: 'POST',
    headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
    body: JSON.stringify(body),
  });
}

/**
 * After a decision: everything the study shows, then the drafts. In that order an added node is in
 * the graph before its draft goes, so its place in the scene is never empty.
 */
export async function invalidateDrafts(queryClient: QueryClient, studyId: string): Promise<void> {
  const drafts = draftsQueryKey(studyId);
  await Promise.all([
    queryClient.invalidateQueries({
      queryKey: ['studies', studyId],
      predicate: (query) => drafts.some((part, index) => query.queryKey[index] !== part),
    }),
    invalidateLibrary(queryClient),
  ]);
  await queryClient.invalidateQueries({ queryKey: drafts });
}

export const CLAUDE_QUERY_KEY = ['me', 'claude'] as const;

export function fetchClaudeConnection(): Promise<ClaudeConnection> {
  return apiFetch('/me/claude', claudeConnectionSchema);
}

/** A new key, which replaces the one before it. It is in this answer and nowhere else. */
export function connectClaude(): Promise<ConnectClaudeResponse> {
  return apiFetch('/me/claude', connectClaudeResponseSchema, { method: 'POST' });
}

export function disconnectClaude(): Promise<undefined> {
  return apiFetch('/me/claude', z.undefined(), { method: 'DELETE' });
}
