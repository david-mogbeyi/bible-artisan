import {
  biblePassageResponseSchema,
  bibleReferenceResponseSchema,
  bibleTranslationsResponseSchema,
  resolveReferenceResponseSchema,
  searchBibleResponseSchema,
  type BibleReferenceRequest,
  type BiblePassageResponse,
  type BibleTranslationsResponse,
  type ResolveReferenceResponse,
  type ScriptureReference,
  type SearchBibleResponse,
  type SearchMode,
} from '@bible-artisan/contracts';
import { apiFetch } from './api-client';

/**
 * Reader data access (BIB-17). The reader is always positioned on a resolved reference: an opaque
 * `scripture_reference` id, which also fixes the edition. Typed text is resolved through
 * `POST /bible/resolve`; a chapter or verse chosen by structure (picker, translation change,
 * search result) through `POST /bible/references`; previous/next links already carry their id.
 * Request bodies are never logged, so no Scripture reference appears in any page or API URL,
 * browser history entry, or request log (NFR-PRIV-001).
 */

export interface SearchRequest {
  q: string;
  mode: SearchMode;
  editionId: string;
  book?: string;
}

export const TRANSLATIONS_QUERY_KEY = ['bible', 'translations'] as const;

let preferredEditionId: string | null = null;

/** The translation chosen in Settings, which `fetchTranslations` then lists first. */
export function preferTranslation(editionId: string | null): void {
  preferredEditionId = editionId;
}

/** Every translation. The first is the one to open with when nothing else decides it. */
export async function fetchTranslations(): Promise<BibleTranslationsResponse> {
  const { translations } = await apiFetch('/bible/translations', bibleTranslationsResponseSchema);
  const preferred = translations.filter((t) => t.id === preferredEditionId);
  return { translations: [...preferred, ...translations.filter((t) => !preferred.includes(t))] };
}

export function passageQueryKey(referenceId: string) {
  return ['bible', 'passage', referenceId] as const;
}

/** The chapter holding the reference; the reference fixes the edition. */
export function fetchPassage(referenceId: string): Promise<BiblePassageResponse> {
  const params = new URLSearchParams({ referenceId });
  return apiFetch(`/bible/passages?${params.toString()}`, biblePassageResponseSchema);
}

export function resolveReference(
  input: string,
  editionId: string,
): Promise<ResolveReferenceResponse> {
  return apiFetch('/bible/resolve', resolveReferenceResponseSchema, {
    method: 'POST',
    body: JSON.stringify({ input, editionId }),
  });
}

/** A whole chapter, or one verse of it, chosen by structure (no text, no client-side rules). */
export type ChapterTarget = BibleReferenceRequest;

export async function referenceFor(target: ChapterTarget): Promise<ScriptureReference> {
  const { reference } = await apiFetch('/bible/references', bibleReferenceResponseSchema, {
    method: 'POST',
    body: JSON.stringify(target),
  });
  return reference;
}

export function searchBible(
  request: SearchRequest,
  cursor: string | null,
): Promise<SearchBibleResponse> {
  const params = new URLSearchParams({
    q: request.q,
    mode: request.mode,
    editionId: request.editionId,
  });
  if (request.book) params.set('book', request.book);
  if (cursor) params.set('cursor', cursor);
  return apiFetch(`/bible/search?${params.toString()}`, searchBibleResponseSchema);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The well-formed reference id from the `/bible` query parameters, or null. */
export function referenceIdFromParams(params: URLSearchParams): string | null {
  const value = params.get('ref');
  return value !== null && UUID.test(value) ? value : null;
}

/** The well-formed study id from the `/bible` query parameters (reading in a study), or null. */
export function studyIdFromParams(params: URLSearchParams): string | null {
  const value = params.get('study');
  return value !== null && UUID.test(value) ? value : null;
}

/** The thread event a reader visit was opened from (BIB-55), or null. */
export function fromEventIdFromParams(params: URLSearchParams): string | null {
  const value = params.get('from');
  return value !== null && UUID.test(value) ? value : null;
}

/**
 * The `/bible` URL: opaque ids only. The reference fixes the edition, so a bookmark keeps opening
 * the same edition whichever editions are active; `studyId` (BIB-24) reads it in that study, with
 * its highlights. Search text, references, quotes and labels never go in the URL (PRD section 9,
 * NFR-PRIV-001).
 */
export function bibleHref(
  referenceId: string | null,
  studyId: string | null = null,
  fromEventId: string | null = null,
): string {
  const params = new URLSearchParams();
  if (referenceId) params.set('ref', referenceId);
  if (studyId) params.set('study', studyId);
  // BIB-55: opened from an earlier thread event (an opaque id), recorded as the visit's origin.
  if (studyId && fromEventId) params.set('from', fromEventId);
  const search = params.toString();
  return search ? `/bible?${search}` : '/bible';
}
