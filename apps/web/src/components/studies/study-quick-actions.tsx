'use client';

import {
  hasForbiddenUserTextCharacter,
  LIFECYCLE_TRANSITION_INVALID,
  LIMIT_ERROR_MESSAGES,
  MAX_STUDY_TITLE_LENGTH,
  STORAGE_LIMIT_REACHED,
  STUDY_ARCHIVED,
  STUDY_EVENT_LIMIT_REACHED,
  STUDY_TRASHED,
  STUDY_UNCHANGED,
  type StudyListItem,
} from '@bible-artisan/contracts';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import Link from 'next/link';
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from 'react';
import { ProblemAlert, type ProblemCopy } from '@/components/bible/problem-alert';
import { type ItemAction, ItemMenu } from '@/components/graph/item-menu';
import { ApiError } from '@/lib/api-client';
import {
  changeStudyLifecycle,
  duplicateStudy,
  fetchStudy,
  invalidateLibrary,
  type StudyLifecycleChange,
  studyHref,
  studyQueryKey,
  updateStudy,
} from '@/lib/studies';

type StudyRef = Pick<StudyListItem, 'id' | 'title'>;

/** What one action does. `title` is a rename's new title. */
type Change =
  | { kind: 'duplicate' | 'pin' | 'unpin' | StudyLifecycleChange }
  | { kind: 'rename'; title: string };

/**
 * One action, frozen once sent: Retry resends it with the same key and the revision it first went
 * out with, so a change that committed but lost its response is replayed, never applied twice.
 */
interface Attempt {
  study: StudyRef;
  change: Change;
  key: string;
  expectedRevision: number | null;
}

/** Shown after an action, with the one thing likely wanted next. */
interface Notice {
  text: string;
  /** Takes the change back. */
  undo?: { study: StudyRef; kind: StudyLifecycleChange };
  /** A study to go to. */
  open?: string;
}

type Failure = { attempt: Attempt; error: unknown };

/** Fixed copy: a server message is never shown. */
export const QUICK_ACTION_COPY = {
  changed: 'This study changed somewhere else, so nothing was done. The list is up to date now.',
  gone: "This study isn't available any more.",
  unknown: "Couldn't confirm that was saved. Retry won't do it twice.",
  refused: "Couldn't change the study.",
  titleRequired: 'Enter a title.',
  titleTooLong: `Use at most ${MAX_STUDY_TITLE_LENGTH} characters for the title.`,
  titleCharacters: 'Remove control or invalid characters.',
} as const;

const CHANGED_CODES: ReadonlySet<string> = new Set([
  STUDY_ARCHIVED,
  STUDY_TRASHED,
  STUDY_UNCHANGED,
  LIFECYCLE_TRANSITION_INVALID,
]);

function problemCopy(error: unknown): ProblemCopy {
  const code = error instanceof ApiError ? (error.code ?? '') : '';
  const changed = error instanceof ApiError && (error.status === 409 || CHANGED_CODES.has(code));
  return {
    notFound: QUICK_ACTION_COPY.gone,
    refused:
      code === STORAGE_LIMIT_REACHED || code === STUDY_EVENT_LIMIT_REACHED
        ? `${LIMIT_ERROR_MESSAGES[code]}.`
        : changed
          ? QUICK_ACTION_COPY.changed
          : QUICK_ACTION_COPY.refused,
    unavailable: QUICK_ACTION_COPY.unknown,
  };
}

const attemptAt = (study: StudyRef, change: Change): Attempt => ({
  study: { id: study.id, title: study.title },
  change,
  key: crypto.randomUUID(),
  expectedRevision: null,
});

/** Sends one action and returns what to say about it. */
async function perform(attempt: Attempt): Promise<Notice> {
  const { study, change, key } = attempt;
  if (change.kind === 'duplicate') {
    const copy = await duplicateStudy(study.id, key);
    return { text: `Duplicated as “${copy.title}”`, open: copy.studyId };
  }
  // A list holds no revisions, so the study is read just before its first try.
  attempt.expectedRevision ??= (await fetchStudy(study.id)).revision;
  const expectedRevision = attempt.expectedRevision;
  switch (change.kind) {
    case 'rename':
      await updateStudy(study.id, { expectedRevision, title: change.title }, key);
      return { text: `Renamed to “${change.title}”` };
    case 'pin':
    case 'unpin':
      await updateStudy(study.id, { expectedRevision, pinned: change.kind === 'pin' }, key);
      return { text: `${change.kind === 'pin' ? 'Pinned' : 'Unpinned'} “${study.title}”` };
    case 'archive':
      await changeStudyLifecycle(study.id, 'archive', expectedRevision, key);
      return { text: `Archived “${study.title}”`, undo: { study, kind: 'unarchive' } };
    case 'trash':
      await changeStudyLifecycle(study.id, 'trash', expectedRevision, key);
      return { text: `Moved “${study.title}” to trash`, undo: { study, kind: 'restore' } };
    case 'unarchive':
      await changeStudyLifecycle(study.id, 'unarchive', expectedRevision, key);
      return { text: `Unarchived “${study.title}”`, open: study.id };
    case 'restore':
      await changeStudyLifecycle(study.id, 'restore', expectedRevision, key);
      return { text: `Restored “${study.title}”`, open: study.id };
  }
}

/** Every listing and whatever is cached of the study. Settles once what is on screen is fresh. */
const refresh = (queryClient: QueryClient, studyId: string) =>
  Promise.all([
    invalidateLibrary(queryClient),
    queryClient.invalidateQueries({ queryKey: studyQueryKey(studyId) }),
  ]);

/** Whether focus was left where the action began, or dropped with what it was on. */
const focusIsFree = (opener: HTMLElement | null) =>
  document.activeElement === document.body || document.activeElement === opener;

/** How a card opens its study's menu, and which study's is open. */
export interface StudyMenu {
  openId: string | null;
  /** `element` is what gets focus back when the menu closes. */
  open: (study: StudyListItem, at: { x: number; y: number }, element: HTMLElement) => void;
}

/**
 * The quick actions of the studies in a list, for its cards to open with a right-click or their
 * actions button. The list holds them, not the card, because archiving or trashing a study takes
 * its card away while the answer and its Undo still have to be shown.
 *
 * - Nothing changes on screen until the server has answered; then every listing is refetched.
 * - Move to trash and Archive don't ask first: the notice that follows has Undo, and takes focus.
 * - A lost response offers Retry, which resends the same request. Any other failure is said in
 *   fixed copy, and the list refetched when it was out of date.
 */
export function useStudyQuickActions({ announce }: { announce: (text: string) => void }) {
  const queryClient = useQueryClient();
  const [menu, setMenu] = useState<{
    study: StudyListItem;
    at: { x: number; y: number };
    element: HTMLElement;
  } | null>(null);
  const [renaming, setRenaming] = useState<{ study: StudyListItem; opener: HTMLElement } | null>(
    null,
  );
  const [notice, setNotice] = useState<Notice | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  /** What gets focus in the notice: its action, or a problem's box. */
  const noticeFocus = useRef<HTMLElement | null>(null);
  const [focusNotice, setFocusNotice] = useState(0);

  useEffect(() => {
    if (focusNotice > 0 && focusIsFree(opener.current)) noticeFocus.current?.focus();
  }, [focusNotice]);

  /** After a refresh that moved or replaced the study's card, focus is back on its link. */
  async function settle(studyId: string) {
    await refresh(queryClient, studyId);
    // One task later the refetched list is on the page.
    setTimeout(() => {
      if (document.activeElement !== document.body) return;
      document.querySelector<HTMLElement>(`[data-study-id="${studyId}"]`)?.focus();
    }, 0);
  }

  /** Runs an action and shows how it went. */
  async function send(attempt: Attempt) {
    setNotice(null);
    setFailure(null);
    try {
      done(attempt, await perform(attempt));
    } catch (error) {
      failed(attempt, error);
    }
  }

  function done({ study, change }: Attempt, next: Notice) {
    announce(`${next.text}.`);
    // A pin and a rename show on the card itself.
    if (next.undo || next.open) {
      setNotice(next);
      if (change.kind !== 'duplicate') setFocusNotice((n) => n + 1);
    }
    void settle(study.id);
  }

  function failed(attempt: Attempt, error: unknown) {
    setFailure({ attempt, error });
    setFocusNotice((n) => n + 1);
    if (error instanceof ApiError && [404, 409, 422].includes(error.status)) {
      void settle(attempt.study.id);
    }
  }

  const start = (study: StudyRef, change: Change) => void send(attemptAt(study, change));

  function undo(taken: Notice['undo']) {
    if (taken) start(taken.study, { kind: taken.kind });
  }

  function actionsFor(study: StudyListItem, element: HTMLElement): ItemAction[] {
    const act = (label: string, change: Change, danger?: boolean): ItemAction => ({
      label,
      ...(danger ? { danger } : {}),
      run: () => start(study, change),
    });
    const openInTab: ItemAction = {
      label: 'Open in new tab',
      run: () => window.open(studyHref(study.id), '_blank', 'noopener'),
    };
    if (study.lifecycle === 'trashed') return [openInTab, act('Restore', { kind: 'restore' })];
    const duplicate = act('Duplicate', { kind: 'duplicate' });
    const trash = act('Move to trash', { kind: 'trash' }, true);
    // An archived study is read-only until it is unarchived.
    if (study.lifecycle === 'archived') {
      return [openInTab, duplicate, act('Unarchive', { kind: 'unarchive' }), trash];
    }
    return [
      openInTab,
      { label: 'Rename', run: () => setRenaming({ study, opener: element }) },
      study.pinned ? act('Unpin', { kind: 'unpin' }) : act('Pin', { kind: 'pin' }),
      duplicate,
      act('Archive', { kind: 'archive' }),
      trash,
    ];
  }

  const open = useCallback<StudyMenu['open']>((study, at, element) => {
    opener.current = element;
    setMenu({ study, at, element });
  }, []);

  /** Closing the notice or a problem leaves focus on the study it was about, if it is still there. */
  function dismiss() {
    setNotice(null);
    setFailure(null);
    if (opener.current?.isConnected) opener.current.focus();
  }

  const ui = (
    <>
      {menu ? (
        <ItemMenu
          label={`Actions for ${menu.study.title}`}
          heading={menu.study.title}
          at={menu.at}
          actions={actionsFor(menu.study, menu.element)}
          onClose={() => {
            setMenu(null);
            menu.element.focus({ preventScroll: true });
          }}
        />
      ) : null}
      {renaming ? (
        <RenameDialog
          study={renaming.study}
          onClose={() => {
            setRenaming(null);
            renaming.opener.focus({ preventScroll: true });
          }}
          onRename={(title) => start(renaming.study, { kind: 'rename', title })}
        />
      ) : null}
      {notice || failure ? (
        <div className="fixed inset-x-4 bottom-4 z-40 mx-auto flex w-fit max-w-[min(32rem,calc(100vw-2rem))] items-center gap-3 rounded-card border border-line bg-raise py-2 pr-2 pl-4 text-sm text-ink shadow-popover">
          {failure ? (
            <div
              ref={(element) => {
                noticeFocus.current = element;
              }}
              tabIndex={-1}
              className="min-w-0 outline-none [&_.panel]:border-0 [&_.panel]:bg-transparent [&_.panel]:p-0 [&_.panel]:shadow-none"
            >
              <ProblemAlert
                error={failure.error}
                copy={problemCopy(failure.error)}
                onRetry={() => void send(failure.attempt)}
              />
            </div>
          ) : notice ? (
            <>
              <p className="line-clamp-2 min-w-0 break-words">{notice.text}</p>
              {notice.undo ? (
                <button
                  ref={(element) => {
                    noticeFocus.current = element;
                  }}
                  type="button"
                  onClick={() => undo(notice.undo)}
                  className="btn btn-sm shrink-0"
                >
                  Undo
                </button>
              ) : notice.open ? (
                <Link
                  ref={(element) => {
                    noticeFocus.current = element;
                  }}
                  href={studyHref(notice.open)}
                  className="btn btn-sm shrink-0 no-underline"
                >
                  Open
                </Link>
              ) : null}
            </>
          ) : null}
          <button
            type="button"
            aria-label="Dismiss"
            onClick={dismiss}
            className="btn btn-ghost btn-sm shrink-0 !px-2"
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        </div>
      ) : null}
    </>
  );

  const studyMenu: StudyMenu = { openId: menu?.study.id ?? null, open };
  return { menu: studyMenu, ui };
}

function titleProblem(title: string): string | null {
  if (title === '') return QUICK_ACTION_COPY.titleRequired;
  if (hasForbiddenUserTextCharacter(title)) return QUICK_ACTION_COPY.titleCharacters;
  if (title.length > MAX_STUDY_TITLE_LENGTH) return QUICK_ACTION_COPY.titleTooLong;
  return null;
}

/** Asks for a study's new title. Escape and Cancel change nothing; so does the same title. */
function RenameDialog({
  study,
  onClose,
  onRename,
}: {
  study: StudyRef;
  /** The dialog is closed by now: the caller unmounts it and gives focus back. */
  onClose: () => void;
  onRename: (title: string) => void;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState(study.title);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
    input.current?.focus();
    input.current?.select();
  }, []);

  function submit(event: FormEvent) {
    event.preventDefault();
    const next = title.trim();
    const problem = titleProblem(next);
    setError(problem);
    if (problem) {
      input.current?.focus();
      return;
    }
    dialog.current?.close();
    if (next !== study.title) onRename(next);
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby={`${id}-heading`}
      onClose={onClose}
      className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-card border border-line bg-surface p-6 text-ink shadow-popover backdrop:bg-black/40"
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <h2 id={`${id}-heading`} className="text-xl">
          Rename study
        </h2>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-title`}>Title</label>
          <input
            ref={input}
            id={`${id}-title`}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            autoComplete="off"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
          />
          {error ? (
            <p id={`${id}-error`} role="alert">
              {error}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap justify-end gap-3">
          <button type="button" onClick={() => dialog.current?.close()} className="btn btn-sm">
            Cancel
          </button>
          <button type="submit" className="btn btn-primary btn-sm">
            Rename
          </button>
        </div>
      </form>
    </dialog>
  );
}
