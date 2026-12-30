import { type PublishedStudy, publishedStudySchema } from '@bible-artisan/contracts';
import { apiFetch } from './api-client';

/** A published study by its link id. Asked for as a stranger, whoever is signed in. */
export function publishedStudyQueryKey(publicId: string) {
  return ['published', publicId] as const;
}

export function fetchPublishedStudy(publicId: string): Promise<PublishedStudy> {
  return apiFetch(`/public/studies/${encodeURIComponent(publicId)}`, publishedStudySchema, {
    credentials: 'omit',
  });
}
