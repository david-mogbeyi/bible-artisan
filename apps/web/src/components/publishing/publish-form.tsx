'use client';

import {
  MAX_PUBLICATION_NAME_LENGTH,
  MAX_PUBLICATION_TITLE_LENGTH,
  type PublicationMutationResponse,
  type PublicationResponse,
} from '@bible-artisan/contracts';
import { useMutation } from '@tanstack/react-query';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { ProblemAlert, type ProblemCopy } from '@/components/bible/problem-alert';
import { ApiError } from '@/lib/api-client';
import { RequestKeys, savePublication } from '@/lib/publication';
import { useUnsavedWork } from '@/lib/save-status';
import {
  draftFrom,
  isChanged,
  type PublicationDraft,
  sharedNodeIds,
  toRequest,
} from './publication-draft';
import { PublishLesson } from './publish-lesson';
import { PublishSteps } from './publish-steps';

export const FORM_COPY = {
  titleRequired: 'Give readers a title.',
  nothingShared: 'Share at least one step to preview and publish.',
  conflict:
    "Your choices changed in another tab. Reload to see the latest. What you haven't saved here will be lost.",
  saved: 'Saved. Nothing changes for readers until you publish.',
  changedSince: 'You changed something while this was saving. Preview again to include it.',
} as const;

const SAVE_COPY: ProblemCopy = {
  notFound: "This study isn't available any more.",
  refused: "Couldn't save your choices. Check them and try again.",
  unavailable: "Couldn't confirm your choices were saved. Try again.",
};

/** What readers get: a title, a name, which steps and notes, and the lesson. Saved before it is previewed. */
export function PublishForm({
  publication,
  revision,
  suggestedName,
  onSaved,
  onPreview,
  onReload,
}: {
  publication: PublicationResponse;
  /** What the next change must expect. */
  revision: number;
  suggestedName: string | null;
  onSaved: (now: PublicationMutationResponse) => void;
  /** The choices are saved: show them as a reader would see them. */
  onPreview: () => void;
  onReload: () => void;
}) {
  const id = useId();
  /** What the server has. */
  const [saved, setSaved] = useState(() => ({
    draft: draftFrom(publication, suggestedName),
    // A suggested name is only a suggestion until it is saved.
    known: publication.saved,
  }));
  const [draft, setDraft] = useState<PublicationDraft>(saved.draft);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const title = useRef<HTMLInputElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const [keys] = useState(() => new RequestKeys());
  const changed = isChanged(draft, saved.draft);
  /** The choices as they are now, for an answer that arrives after another change. */
  const current = useRef(draft);
  useEffect(() => {
    current.current = draft;
  }, [draft]);
  useUnsavedWork(changed);

  const save = useMutation({
    mutationFn: ({ sent }: { sent: PublicationDraft; preview: boolean }) => {
      const body = toRequest(sent, revision);
      return savePublication(publication.studyId, body, keys.for(body));
    },
    onSuccess: (now, { sent, preview }) => {
      keys.settled();
      setSaved({ draft: sent, known: true });
      onSaved(now);
      const changedSince = isChanged(current.current, sent);
      if (preview && !changedSince) onPreview();
      else setNotice(preview ? FORM_COPY.changedSince : FORM_COPY.saved);
    },
  });
  const conflict =
    save.error instanceof ApiError && save.error.status === 409 ? FORM_COPY.conflict : null;

  const update = (change: (now: PublicationDraft) => PublicationDraft) => {
    setNotice('');
    setProblem(null);
    setDraft(change);
  };
  useEffect(() => {
    if (problem === FORM_COPY.titleRequired) title.current?.focus();
    else if (problem) alert.current?.focus();
  }, [problem]);

  function submit(preview: boolean) {
    if (save.isPending) return;
    setNotice('');
    if (draft.title.trim() === '') {
      setProblem(FORM_COPY.titleRequired);
      return;
    }
    if (preview && sharedNodeIds(draft).size === 0) {
      setProblem(FORM_COPY.nothingShared);
      return;
    }
    if (saved.known && !changed) {
      if (preview) onPreview();
      else setNotice(FORM_COPY.saved);
      return;
    }
    save.mutate({ sent: draft, preview });
  }

  const titleProblem = problem === FORM_COPY.titleRequired;
  return (
    <form
      noValidate
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        submit(true);
      }}
      className="flex flex-col gap-7"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-title`} className="font-medium">
            Title for readers
          </label>
          <input
            id={`${id}-title`}
            ref={title}
            value={draft.title}
            maxLength={MAX_PUBLICATION_TITLE_LENGTH}
            required
            aria-invalid={titleProblem ? true : undefined}
            aria-describedby={titleProblem ? `${id}-title-error` : undefined}
            onChange={(event) => {
              const { value } = event.target;
              update((now) => ({ ...now, title: value }));
            }}
          />
          {titleProblem ? (
            <p id={`${id}-title-error`} className="text-[13px] text-danger">
              {FORM_COPY.titleRequired}
            </p>
          ) : null}
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-name`} className="font-medium">
            Name shown (optional)
          </label>
          <input
            id={`${id}-name`}
            value={draft.authorName}
            maxLength={MAX_PUBLICATION_NAME_LENGTH}
            autoComplete="name"
            onChange={(event) => {
              const { value } = event.target;
              update((now) => ({ ...now, authorName: value }));
            }}
          />
        </div>
      </div>
      <PublishSteps draft={draft} notes={publication.notes} onChange={update} />
      <PublishLesson draft={draft} onChange={update} />
      <div className="publish-actions sticky bottom-0 z-10 -mx-4 flex flex-col gap-3 border-t border-line bg-canvas px-4 py-3">
        {problem && !titleProblem ? (
          <p ref={alert} role="alert" tabIndex={-1}>
            {problem}
          </p>
        ) : null}
        {conflict ? (
          <p role="alert" className="flex flex-wrap items-center gap-3">
            {conflict}
            <button type="button" onClick={onReload} className="btn btn-sm">
              Reload
            </button>
          </p>
        ) : save.isError ? (
          <ProblemAlert
            error={save.error}
            copy={SAVE_COPY}
            onRetry={() => save.mutate(save.variables)}
          />
        ) : null}
        <div className="flex flex-wrap items-center justify-end gap-2.5">
          <p role="status" className="mr-auto text-[13px] text-muted">
            {save.isPending ? 'Saving…' : notice}
          </p>
          <button
            type="button"
            aria-disabled={save.isPending ? true : undefined}
            onClick={() => submit(false)}
            className="btn"
          >
            Save
          </button>
          <button
            type="submit"
            aria-disabled={save.isPending ? true : undefined}
            className="btn btn-primary"
          >
            Preview as a reader
          </button>
        </div>
      </div>
    </form>
  );
}
