import { type AboutResponse, aboutResponseSchema } from '@bible-artisan/contracts';
import { apiFetch } from './api-client';

/** TanStack Query key for what this server says about itself (`GET /v1/about`). */
export const ABOUT_QUERY_KEY = ['about'] as const;

export function fetchAbout(): Promise<AboutResponse> {
  return apiFetch('/about', aboutResponseSchema);
}
