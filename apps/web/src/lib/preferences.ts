import {
  IDEMPOTENCY_KEY_HEADER,
  type PreferencesResponse,
  preferencesResponseSchema,
  type UpdatePreferencesRequest,
} from '@bible-artisan/contracts';
import { apiFetch } from './api-client';
import { preferTranslation } from './bible';
import { setTimeZone } from './dates';

export const PREFERENCES_QUERY_KEY = ['me', 'preferences'] as const;

/** Loads the preferences and puts them to use: `RequireAuth` waits for this before any page. */
export async function fetchPreferences(): Promise<PreferencesResponse> {
  return applied(await apiFetch('/me/preferences', preferencesResponseSchema));
}

/** A retry must resend the same body and `idempotencyKey` (see `updateAiConsent`). */
export async function updatePreferences(
  body: UpdatePreferencesRequest,
  idempotencyKey: string,
): Promise<PreferencesResponse> {
  return applied(
    await apiFetch('/me/preferences', preferencesResponseSchema, {
      method: 'PUT',
      headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
      body: JSON.stringify(body),
    }),
  );
}

function applied(preferences: PreferencesResponse): PreferencesResponse {
  setTimeZone(preferences.timezone);
  preferTranslation(preferences.defaultEditionId);
  // globals.css sizes Scripture by it.
  document.documentElement.dataset.readingSize = preferences.readingSize;
  return preferences;
}
