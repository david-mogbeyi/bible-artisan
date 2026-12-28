'use client';

import type { ReferenceCandidate, ScriptureReference } from '@bible-artisan/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import { classifyError, REFERENCE_ERROR_COPY } from '@/lib/api-errors';
import { fetchTranslations, resolveReference, TRANSLATIONS_QUERY_KEY } from '@/lib/bible';

/**
 * The Passage field shared by the Add node form and "Change to…": typed text becomes a passage
 * only when the server resolves it (never by guessing here), and an ambiguous book is asked about.
 */

export const PASSAGE_COPY = {
  notReference: "That isn't a Bible reference. Try a book and chapter, for example Rom 9:1.",
  resolveFailed: "Couldn't check the passage. Try again.",
} as const;

export type Passage =
  | { state: 'unchecked' }
  | { state: 'checking' }
  | { state: 'resolved'; reference: ScriptureReference }
  | { state: 'ambiguous'; candidates: ReferenceCandidate[] }
  | { state: 'invalid'; message: string };

/**
 * The field's text and what it resolved to, in `preferredEditionId` (the study's starting passage's
 * edition) else the first active translation. Editing the text drops an answer still on its way.
 */
export function usePassageField(preferredEditionId: string | null, enabled: boolean) {
  const queryClient = useQueryClient();
  const [text, setText] = useState('');
  const [passage, setPassage] = useState<Passage>({ state: 'unchecked' });
  const lastCheck = useRef(0);
  const translations = useQuery({
    queryKey: TRANSLATIONS_QUERY_KEY,
    queryFn: fetchTranslations,
    enabled,
  });

  function change(next: string) {
    lastCheck.current += 1;
    setText(next);
    setPassage({ state: 'unchecked' });
  }

  async function resolve(input: string): Promise<Passage> {
    try {
      const edition =
        preferredEditionId ??
        (
          await queryClient.ensureQueryData({
            queryKey: TRANSLATIONS_QUERY_KEY,
            queryFn: fetchTranslations,
          })
        ).translations[0]?.id;
      if (!edition) throw new Error('no active translation');
      const result = await resolveReference(input, edition);
      return result.outcome === 'resolved'
        ? { state: 'resolved', reference: result.reference }
        : result.outcome === 'ambiguous'
          ? { state: 'ambiguous', candidates: result.candidates }
          : { state: 'invalid', message: PASSAGE_COPY.notReference };
    } catch (error) {
      const kind = classifyError(error);
      return {
        state: 'invalid',
        message:
          kind.kind === 'reference' ? REFERENCE_ERROR_COPY[kind.code] : PASSAGE_COPY.resolveFailed,
      };
    }
  }

  async function check(input: string) {
    const trimmed = input.trim();
    if (trimmed === '') return;
    const token = ++lastCheck.current;
    setText(input);
    setPassage({ state: 'checking' });
    const answer = await resolve(trimmed);
    if (token === lastCheck.current) setPassage(answer);
  }

  /** Tries text that may not be a passage at all: kept if it is one, else the field stays empty. */
  async function suggest(input: string) {
    const trimmed = input.trim();
    if (trimmed === '') return;
    const token = ++lastCheck.current;
    const answer = await resolve(trimmed);
    if (token !== lastCheck.current || answer.state === 'invalid') return;
    setText(trimmed);
    setPassage(answer);
  }

  return {
    text,
    passage,
    change,
    check,
    suggest,
    editionName: (id: string) =>
      translations.data?.translations.find((t) => t.id === id)?.name ?? null,
  };
}

export function PassageField({
  field,
  error,
}: {
  field: ReturnType<typeof usePassageField>;
  error?: string | undefined;
}) {
  const id = useId();
  const { text, passage, editionName } = field;
  const edition = passage.state === 'resolved' ? editionName(passage.reference.editionId) : null;
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="font-medium">
        Passage
      </label>
      <div className="flex flex-wrap gap-2">
        <input
          id={id}
          value={text}
          onChange={(event) => field.change(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              void field.check(text);
            }
          }}
          aria-describedby={`${id}-status${error ? ` ${id}-error` : ''}`}
          aria-invalid={error ? true : undefined}
          className="min-w-0 flex-1"
        />
        <button type="button" onClick={() => void field.check(text)} className="btn btn-sm">
          Resolve
        </button>
      </div>
      <p id={`${id}-status`} role="status" className="text-sm text-muted">
        {passage.state === 'checking'
          ? 'Checking the passage…'
          : passage.state === 'resolved'
            ? `Resolved: ${passage.reference.label}${edition ? ` (${edition})` : ''}`
            : 'One passage from one book, for example Rom 9:1.'}
      </p>
      {passage.state === 'invalid' ? <p className="text-accent">{passage.message}</p> : null}
      {passage.state === 'ambiguous' ? (
        <div role="group" aria-label="Which book did you mean?" className="flex flex-col gap-2">
          <p>Which book did you mean?</p>
          <ul className="flex flex-wrap gap-2">
            {passage.candidates.map((candidate) => (
              <li key={candidate.bookCode}>
                <button
                  type="button"
                  onClick={() => void field.check(candidate.input)}
                  className="btn btn-sm"
                >
                  {candidate.bookName}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className="text-accent">
          {error}
        </p>
      ) : null}
    </div>
  );
}
