import {
  type CreateStudyRequest,
  type CreateStudyResponse,
  createStudyResponseSchema,
  type DuplicateStudyResponse,
  duplicateStudyResponseSchema,
  IDEMPOTENCY_KEY_HEADER,
  type LibraryState,
  type StudyLifecycleResponse,
  studyLifecycleResponseSchema,
  type StudyListResponse,
  studyListResponseSchema,
  type StudyResponse,
  studyResponseSchema,
  type StudySort,
  type UpdateStudyRequest,
  type UpdateStudyResponse,
  updateStudyResponseSchema,
} from '@bible-artisan/contracts';
import type { QueryClient } from '@tanstack/react-query';
import { apiFetch } from './api-client';
import { dateFormat } from './dates';

/**
 * Study data access (BIB-19). The title, question and passage travel only in request bodies;
 * URLs carry the opaque study id alone (PRD section 9, NFR-PRIV-001).
 */

/**
 * `POST /v1/studies`. `idempotencyKey` must be the same for every retry of the same draft, so a
 * retry after a lost response replays the original study instead of creating a second one.
 */
export function createStudy(
  body: CreateStudyRequest,
  idempotencyKey: string,
): Promise<CreateStudyResponse> {
  return apiFetch('/studies', createStudyResponseSchema, {
    method: 'POST',
    headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
    body: JSON.stringify(body),
  });
}

/**
 * `POST /v1/studies/:id/duplicate`: a new active study with everything live in this one. A retry
 * must reuse `idempotencyKey`, or a lost response could leave two copies.
 */
export function duplicateStudy(
  studyId: string,
  idempotencyKey: string,
): Promise<DuplicateStudyResponse> {
  return apiFetch(
    `/studies/${encodeURIComponent(studyId)}/duplicate`,
    duplicateStudyResponseSchema,
    {
      method: 'POST',
      headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
      body: JSON.stringify({}),
    },
  );
}

export function studyQueryKey(studyId: string) {
  return ['studies', studyId] as const;
}

export function fetchStudy(studyId: string): Promise<StudyResponse> {
  return apiFetch(`/studies/${encodeURIComponent(studyId)}`, studyResponseSchema);
}

/**
 * `PATCH /v1/studies/:studyId` (BIB-20). A retry must resend the frozen request: the same body
 * (with its original `expectedRevision`) and the same `idempotencyKey`, so a retry after a lost
 * response replays the original edit instead of applying it again on a revision the edit itself
 * already moved.
 */
export function updateStudy(
  studyId: string,
  body: UpdateStudyRequest,
  idempotencyKey: string,
): Promise<UpdateStudyResponse> {
  return apiFetch(`/studies/${encodeURIComponent(studyId)}`, updateStudyResponseSchema, {
    method: 'PATCH',
    headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
    body: JSON.stringify(body),
  });
}

/** The lifecycle changes a study's page offers (BIB-22). */
export type StudyLifecycleChange = 'archive' | 'unarchive' | 'trash' | 'restore';

/**
 * `POST /v1/studies/:id/archive|unarchive|restore` and `DELETE /v1/studies/:id` (trash), BIB-22.
 * Like `updateStudy`, a retry must resend the same `expectedRevision` with the same
 * `idempotencyKey`, so a change that committed but lost its response is replayed, not refused.
 */
export function changeStudyLifecycle(
  studyId: string,
  change: StudyLifecycleChange,
  expectedRevision: number,
  idempotencyKey: string,
): Promise<StudyLifecycleResponse> {
  const path = `/studies/${encodeURIComponent(studyId)}`;
  return apiFetch(change === 'trash' ? path : `${path}/${change}`, studyLifecycleResponseSchema, {
    method: change === 'trash' ? 'DELETE' : 'POST',
    headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
    body: JSON.stringify({ expectedRevision }),
  });
}

const purgeDateFormat = dateFormat({ dateStyle: 'long' });

/** The day a trashed study is permanently deleted (its `purgeAt`), as the UI shows it. */
export function formatPurgeDate(purgeAt: string): string {
  return purgeDateFormat.format(new Date(purgeAt));
}

export function studyHref(studyId: string): string {
  return `/studies/${encodeURIComponent(studyId)}`;
}

/** What the library asks for (BIB-21). `q` and the tag id stay in memory: never in the page URL. */
export interface LibraryRequest {
  /** Which studies (BIB-22's Show filter). Default `active`. */
  state?: LibraryState;
  q?: string;
  tagId?: string;
  sort: StudySort;
  /** `false`: one list in `sort` order, pins ignored (Home's recent studies). Default `true`. */
  pinnedFirst?: boolean;
  limit?: number;
}

/** The prefix of every library listing (`/studies` and Home's recent studies). */
const LIBRARY_QUERY_PREFIX = ['studies', 'library'] as const;

/** Under `['studies']`, so anything that refreshes studies refreshes the library too. */
export function libraryQueryKey(request: LibraryRequest) {
  return [...LIBRARY_QUERY_PREFIX, request] as const;
}

/**
 * After a study is created, an edit commits (BIB-21), or its lifecycle changes (BIB-22): every
 * cached library listing (each state, search, filter and sort of `/studies`, and Home's recent
 * studies) is stale, since state, titles, pins, tags and last activity order and fill them. Marks them all stale and refetches the ones on
 * screen; the rest refetch when next shown. A single study's own cache is left to its editor.
 */
export function invalidateLibrary(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: LIBRARY_QUERY_PREFIX });
}

/**
 * `GET /v1/studies`: one page of the signed-in user's own studies, pinned first. The search text
 * travels only in this API request's query string (PRD section 24), which the API never logs;
 * the page's own URL never carries it (PRD section 9).
 */
export function listStudies(
  request: LibraryRequest,
  cursor: string | null,
): Promise<StudyListResponse> {
  const params = new URLSearchParams({ sort: request.sort });
  if (request.state !== undefined && request.state !== 'active') params.set('state', request.state);
  if (request.q !== undefined) params.set('q', request.q);
  if (request.tagId !== undefined) params.set('tag', request.tagId);
  if (request.pinnedFirst === false) params.set('pinnedFirst', 'false');
  if (request.limit !== undefined) params.set('limit', String(request.limit));
  if (cursor !== null) params.set('cursor', cursor);
  return apiFetch(`/studies?${params.toString()}`, studyListResponseSchema);
}
