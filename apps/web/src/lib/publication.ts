import {
  IDEMPOTENCY_KEY_HEADER,
  type PublicationMutationResponse,
  publicationMutationResponseSchema,
  type PublicationPreview,
  publicationPreviewSchema,
  type PublicationResponse,
  publicationResponseSchema,
  type PublishStudyRequest,
  type SavePublicationRequest,
} from '@bible-artisan/contracts';
import { apiFetch } from './api-client';
import { studyHref } from './studies';

/**
 * Publishing a study (ADR 0004), the author's side. Titles, names and words travel only in bodies;
 * URLs carry the opaque study id alone. Every change takes an Idempotency-Key that a retry resends
 * with the identical body.
 */
const path = (studyId: string) => `/studies/${encodeURIComponent(studyId)}/publication`;

/** Under the study's key, like everything about it. */
export function publicationQueryKey(studyId: string) {
  return ['studies', studyId, 'publication'] as const;
}

export function publicationPreviewQueryKey(studyId: string) {
  return ['studies', studyId, 'publication', 'preview'] as const;
}

export function fetchPublication(studyId: string): Promise<PublicationResponse> {
  return apiFetch(path(studyId), publicationResponseSchema);
}

/** Exactly what publishing now would serve, from the saved choices. */
export function fetchPublicationPreview(studyId: string): Promise<PublicationPreview> {
  return apiFetch(`${path(studyId)}/preview`, publicationPreviewSchema);
}

function change(
  studyId: string,
  method: 'PUT' | 'POST' | 'DELETE',
  body: unknown,
  idempotencyKey: string,
): Promise<PublicationMutationResponse> {
  return apiFetch(path(studyId), publicationMutationResponseSchema, {
    method,
    headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
    body: JSON.stringify(body),
  });
}

/** Saves the choices. Changes nothing in public. */
export const savePublication = (studyId: string, body: SavePublicationRequest, key: string) =>
  change(studyId, 'PUT', body, key);

/** Publishes, or updates what is published, as previewed. */
export const publishStudy = (studyId: string, body: PublishStudyRequest, key: string) =>
  change(studyId, 'POST', body, key);

export const unpublishStudy = (studyId: string, expectedRevision: number, key: string) =>
  change(studyId, 'DELETE', { expectedRevision }, key);

export function publishHref(studyId: string): string {
  return `${studyHref(studyId)}/publish`;
}

/** The link to send, on the address this app is open at. */
export function publicStudyUrl(publicId: string): string {
  return new URL(`/p/${encodeURIComponent(publicId)}`, window.location.origin).href;
}

/**
 * The key for a request: the same one while the same body is being retried, so a change whose
 * answer was lost is replayed rather than made twice, and a new one for anything else.
 */
export class RequestKeys {
  private last: { body: string; key: string } | null = null;

  for(body: unknown): string {
    const text = JSON.stringify(body);
    if (this.last?.body !== text) this.last = { body: text, key: crypto.randomUUID() };
    return this.last.key;
  }

  /** The request was answered: sending the same again is a new change. */
  settled(): void {
    this.last = null;
  }
}
