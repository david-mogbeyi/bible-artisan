'use client';

import {
  type BibleTranslation,
  type MeResponse,
  type PreferencesResponse,
  READING_SIZES,
  type ReadingSize,
  type UpdatePreferencesRequest,
  updatePreferencesRequestSchema,
} from '@bible-artisan/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import { ProblemAlert, type ProblemCopy } from '@/components/bible/problem-alert';
import { ApiError } from '@/lib/api-client';
import { ME_QUERY_KEY } from '@/lib/auth';
import { fetchTranslations, TRANSLATIONS_QUERY_KEY } from '@/lib/bible';
import { browserTimeZone } from '@/lib/dates';
import { fetchPreferences, PREFERENCES_QUERY_KEY, updatePreferences } from '@/lib/preferences';

const same = (text: string): ProblemCopy => ({ notFound: text, refused: text, unavailable: text });
const LOAD_COPY = same("Couldn't load your preferences.");
const SAVE_COPY = same("Couldn't save your preferences.");
export const PREFERENCES_CHANGED_ELSEWHERE =
  'Your preferences changed on another device. These are the latest: check them and save again.';

const SIZE_LABELS: Record<ReadingSize, string> = {
  small: 'Small',
  standard: 'Standard',
  large: 'Large',
  extra_large: 'Extra large',
};

/** What the app calls the user and how it shows Scripture and times. */
export function PreferenceSettings() {
  const id = useId();
  const preferences = useQuery({ queryKey: PREFERENCES_QUERY_KEY, queryFn: fetchPreferences });
  const translations = useQuery({ queryKey: TRANSLATIONS_QUERY_KEY, queryFn: fetchTranslations });
  const [notice, setNotice] = useState('');

  return (
    <section aria-labelledby={`${id}-heading`} className="card flex flex-col gap-4 p-5">
      <h2 id={`${id}-heading`} className="text-xl">
        Preferences
      </h2>
      {preferences.isPending ? <p>Loading your preferences…</p> : null}
      {preferences.isError ? (
        <ProblemAlert
          error={preferences.error}
          copy={LOAD_COPY}
          onRetry={() => void preferences.refetch()}
        />
      ) : null}
      {preferences.data ? (
        // A newer revision starts the form again from what is saved.
        <PreferencesForm
          key={preferences.data.revision}
          labelledBy={`${id}-heading`}
          saved={preferences.data}
          translations={translations.data?.translations ?? []}
          onNotice={setNotice}
        />
      ) : null}
      {/* Takes no room while empty, but stays there for a screen reader to announce from. */}
      <p role="status" className="empty:sr-only">
        {notice}
      </p>
    </section>
  );
}

function PreferencesForm({
  labelledBy,
  saved,
  translations,
  onNotice,
}: {
  labelledBy: string;
  saved: PreferencesResponse;
  translations: BibleTranslation[];
  onNotice: (text: string) => void;
}) {
  const id = useId();
  const queryClient = useQueryClient();
  const [displayName, setDisplayName] = useState(saved.displayName ?? '');
  const [timezone, setTimezone] = useState(saved.timezone ?? '');
  const [readingSize, setReadingSize] = useState(saved.readingSize);
  const [defaultEditionId, setDefaultEditionId] = useState(saved.defaultEditionId ?? '');
  const [signInEmails, setSignInEmails] = useState(saved.signInEmails);
  const [reminderEmails, setReminderEmails] = useState(saved.reminderEmails);
  const [invalid, setInvalid] = useState<string | null>(null);
  // One key per intended change, reused by retries of the same body.
  const attempt = useRef<{ json: string; key: string } | null>(null);

  const save = useMutation({
    mutationFn: (body: UpdatePreferencesRequest) => {
      const json = JSON.stringify(body);
      if (attempt.current?.json !== json) attempt.current = { json, key: crypto.randomUUID() };
      return updatePreferences(body, attempt.current.key);
    },
    onSuccess: (next) => {
      onNotice('Your preferences are saved.');
      queryClient.setQueryData<MeResponse>(
        ME_QUERY_KEY,
        (me) => me && { ...me, displayName: next.displayName, timezone: next.timezone },
      );
      queryClient.setQueryData(PREFERENCES_QUERY_KEY, next);
      // Listed in a new order, with the chosen one first.
      void queryClient.invalidateQueries({ queryKey: TRANSLATIONS_QUERY_KEY });
    },
    onError: (error) => {
      if (!(error instanceof ApiError) || error.status !== 409) return;
      onNotice(PREFERENCES_CHANGED_ELSEWHERE);
      void queryClient.invalidateQueries({ queryKey: PREFERENCES_QUERY_KEY });
    },
  });
  const conflicted = save.error instanceof ApiError && save.error.status === 409;

  return (
    <form
      aria-labelledby={labelledBy}
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (save.isPending) return;
        onNotice('');
        const checked = updatePreferencesRequestSchema.safeParse({
          expectedRevision: saved.revision,
          displayName,
          timezone: timezone || null,
          readingSize,
          defaultEditionId: defaultEditionId || null,
          signInEmails,
          reminderEmails,
        });
        setInvalid(checked.success ? null : `${checked.error.issues[0]?.message ?? ''}.`);
        if (checked.success) save.mutate(checked.data);
      }}
    >
      <div className="flex max-w-[26rem] flex-col gap-1.5">
        <label htmlFor={`${id}-name`} className="font-medium">
          Name
        </label>
        <input
          id={`${id}-name`}
          autoComplete="name"
          value={displayName}
          aria-invalid={invalid ? true : undefined}
          aria-describedby={`${id}-name-help`}
          onChange={(event) => setDisplayName(event.target.value)}
          className="w-full"
        />
        <p id={`${id}-name-help`} className="text-sm text-muted">
          Shown in the app in place of your email. You can leave it empty.
        </p>
        {invalid ? <p role="alert">{invalid}</p> : null}
      </div>

      <div className="flex max-w-[26rem] flex-col gap-1.5">
        <label htmlFor={`${id}-zone`} className="font-medium">
          Time zone
        </label>
        <select
          id={`${id}-zone`}
          value={timezone}
          onChange={(event) => setTimezone(event.target.value)}
        >
          <option value="">Automatic ({zoneName(browserTimeZone())})</option>
          {timeZones(saved.timezone).map((zone) => (
            <option key={zone} value={zone}>
              {zoneName(zone)}
            </option>
          ))}
        </select>
      </div>

      <div className="flex max-w-[26rem] flex-col gap-1.5">
        <label htmlFor={`${id}-edition`} className="font-medium">
          Bible translation
        </label>
        <select
          id={`${id}-edition`}
          value={defaultEditionId}
          aria-describedby={`${id}-edition-help`}
          onChange={(event) => setDefaultEditionId(event.target.value)}
        >
          <option value="">Automatic</option>
          {translations.map((translation) => (
            <option key={translation.id} value={translation.id}>
              {translation.name}
            </option>
          ))}
        </select>
        <p id={`${id}-edition-help`} className="text-sm text-muted">
          What the Bible opens in. Passages already in your studies keep theirs.
        </p>
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 font-medium">Scripture text size</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {READING_SIZES.map((size) => (
            <label key={size} className="flex items-center gap-2">
              <input
                type="radio"
                name={`${id}-size`}
                value={size}
                checked={readingSize === size}
                onChange={() => setReadingSize(size)}
              />
              {SIZE_LABELS[size]}
            </label>
          ))}
        </div>
        <p data-reading-size={readingSize} className="font-serif text-lg">
          Scripture will look like this.
        </p>
      </fieldset>

      {saved.emailsAvailable ? (
        <fieldset aria-describedby={`${id}-emails-help`} className="flex flex-col gap-2">
          <legend className="mb-1.5 font-medium">Email me</legend>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={signInEmails}
              onChange={(event) => setSignInEmails(event.target.checked)}
            />
            When someone signs in on a new device
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={reminderEmails}
              onChange={(event) => setReminderEmails(event.target.checked)}
            />
            Once a week, if I haven&apos;t worked on a study
          </label>
          <p id={`${id}-emails-help`} className="text-sm text-muted">
            Sent only to a confirmed email. We always email you when your password or email changes.
          </p>
        </fieldset>
      ) : null}

      {save.isError && !conflicted ? <ProblemAlert error={save.error} copy={SAVE_COPY} /> : null}
      <div>
        <button
          type="submit"
          aria-disabled={save.isPending ? true : undefined}
          className="btn btn-primary btn-sm"
        >
          {save.isPending ? 'Saving…' : 'Save preferences'}
        </button>
      </div>
    </form>
  );
}

const zoneName = (zone: string): string => zone.replaceAll('_', ' ');

/** Every zone this browser knows, and the saved one even if it is not among them. */
function timeZones(saved: string | null): string[] {
  const zones = new Set(['UTC', ...Intl.supportedValuesOf('timeZone')]);
  if (saved) zones.add(saved);
  return [...zones].sort();
}
