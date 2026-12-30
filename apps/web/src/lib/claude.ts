import {
  type ClaudeConnection,
  claudeConnectionSchema,
  type ConnectClaudeResponse,
  connectClaudeResponseSchema,
  type StudyResponse,
} from '@bible-artisan/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { z } from 'zod';
import { apiFetch } from './api-client';
import { fetchStudy, invalidateLibrary, studyQueryKey } from './studies';

/** The user's own Claude (ADR 0003): its connection, and showing what it adds as it adds it. */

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

/** While Claude is connected and the page is in view, how often to ask whether the study grew. */
export const CLAUDE_POLL_MS = 3000;

/**
 * Keeps an open study up to date while Claude adds to it: asks for the study's content revision,
 * and refreshes everything the page shows when it is past `shownRevision`, the one on screen.
 * Returns whether what is on screen was found this way: the user's own change is on screen before it
 * is asked about. Without a connection nothing is asked for again.
 */
export function useClaudeAdditions(
  study: Pick<StudyResponse, 'id' | 'lifecycle'>,
  shownRevision: number | undefined,
): boolean {
  const queryClient = useQueryClient();
  const active = study.lifecycle === 'active';
  const connection = useQuery({
    queryKey: CLAUDE_QUERY_KEY,
    queryFn: fetchClaudeConnection,
    enabled: active,
    // It may have been connected in Settings, in another tab.
    refetchOnWindowFocus: 'always',
  });
  const connected = active && connection.data?.connected === true;
  // Not under the study's own key: refreshing the study must not start this again.
  const latest = useQuery({
    queryKey: ['claude', 'content-revision', study.id],
    queryFn: () => fetchStudy(study.id),
    select: (data) => data.contentRevision,
    enabled: connected,
    refetchInterval: CLAUDE_POLL_MS,
    refetchOnWindowFocus: 'always',
  }).data;
  const behind =
    connected && latest !== undefined && shownRevision !== undefined && latest > shownRevision;
  useEffect(() => {
    if (!behind) return;
    void queryClient.invalidateQueries({ queryKey: studyQueryKey(study.id) });
    void invalidateLibrary(queryClient);
    // `latest`: it may have grown again before the page caught up.
  }, [behind, latest, queryClient, study.id]);
  return (
    connected && latest !== undefined && shownRevision !== undefined && latest >= shownRevision
  );
}
