'use client';

import type { ResumeResponse, StudyResponse, VisitOrigin } from '@bible-artisan/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type Ref, useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  type ChapterTarget,
  fetchTranslations,
  referenceFor,
  TRANSLATIONS_QUERY_KEY,
} from '@/lib/bible';
import { resumeQueryKey } from '@/lib/resume';
import { invalidateThread, recordActivity } from '@/lib/thread';
import { patchViewState } from '@/lib/view-revision';
import { BibleReader, type FocusRequest, usePassage } from './bible-reader';
import { type Navigation, ReferenceSearch } from './bible-search';
import { ProblemAlert } from './problem-alert';

/** A passage the user deliberately opened, recorded once its text has loaded. */
export interface PendingVisit {
  referenceId: string;
  origin: VisitOrigin;
}

/** Opens a passage from outside the pane, as the user's latest navigation. */
export interface ReadingHandle {
  open: (referenceId: string, origin: VisitOrigin) => void;
}

const OPEN_COPY = {
  notFound: 'That passage is not available.',
  refused: "We couldn't open that passage.",
  unavailable: "We couldn't open that passage.",
};
const TRANSLATIONS_COPY = {
  notFound: 'No Bible translation is available yet.',
  refused: "We couldn't load the Bible translations.",
  unavailable: "We couldn't load the Bible translations.",
};
const SEARCH: VisitOrigin = { kind: 'search' };

/**
 * Finding and reading passages: the search, the reader and what connects them. The host says which
 * passage is open and moves when asked (`onShow`): the Bible page through its URL, a study's Read
 * tab through its own state. In an active study (BIB-55), each deliberate navigation records one
 * visit once its text has loaded, with its true origin and the previous visit as its parent;
 * reading outside a study records nothing.
 */
export function ReadingPane({
  studyId,
  study,
  referenceId,
  onShow,
  initialVisit = null,
  compact = false,
  ref,
}: {
  studyId: string | null;
  /** The study being read in, once loaded: its highlights are drawn and can be added. */
  study: StudyResponse | null;
  referenceId: string | null;
  onShow: (referenceId: string) => void;
  /** The visit the host opened with, when opening it was deliberate. */
  initialVisit?: PendingVisit | null;
  /** Beside a study: the search is folded away. */
  compact?: boolean;
  ref?: Ref<ReadingHandle>;
}) {
  const queryClient = useQueryClient();
  // Beside a study the pane first appears because a passage was opened: its heading takes focus.
  const [focusRequest, setFocusRequest] = useState<FocusRequest | null>(() =>
    compact && initialVisit ? { referenceId: initialVisit.referenceId, n: 1 } : null,
  );
  const [opening, setOpening] = useState(false);
  const [openProblem, setOpenProblem] = useState<{ error: unknown; retry: () => void } | null>(
    null,
  );
  const [chosenEditionId, setChosenEditionId] = useState<string | null>(null);
  const translations = useQuery({ queryKey: TRANSLATIONS_QUERY_KEY, queryFn: fetchTranslations });
  const passage = usePassage(referenceId);
  const [pendingVisit, setPendingVisit] = useState<PendingVisit | null>(initialVisit);
  const lastVisitEventId = useRef<string | null>(null);
  /** The pending visit already sent, so each deliberate navigation is recorded once. */
  const sentVisit = useRef<PendingVisit | null>(null);

  const list = translations.data?.translations ?? [];
  // The open reference fixes the edition; with nothing open, the user's pick or the first one.
  const editionId =
    (referenceId ? passage.data?.edition.id : undefined) ?? chosenEditionId ?? list[0]?.id;
  const translation = list.find((t) => t.id === editionId) ?? list[0];

  // BIB-55: record the pending deliberate visit once its passage text has loaded.
  const loaded = passage.isSuccess && !passage.isPlaceholderData;
  const studyActive = study?.lifecycle === 'active';
  useEffect(() => {
    if (!pendingVisit || sentVisit.current === pendingVisit) return;
    if (!studyId || !loaded || pendingVisit.referenceId !== referenceId) return;
    if (!studyActive) {
      // Read while the study is archived or in the trash: never recorded, even if it is restored.
      if (study) sentVisit.current = pendingVisit;
      return;
    }
    sentVisit.current = pendingVisit;
    const visited = pendingVisit.referenceId;
    recordActivity(studyId, {
      kind: 'visit',
      clientMutationId: crypto.randomUUID(),
      occurredAt: new Date().toISOString(),
      referenceId: pendingVisit.referenceId,
      origin: pendingVisit.origin,
      parentVisitEventId: lastVisitEventId.current,
    }).then(
      (recorded) => {
        lastVisitEventId.current = recorded.eventId;
        void invalidateThread(queryClient, studyId);
        // BIB-34: where to reopen the reader in this study, saved after the visit (best effort).
        patchViewState(queryClient, studyId, { readerReferenceId: visited }).then(
          () => {
            // Coming back to the study opens it here, also before that is read again. The rest of
            // what Home resumes from (the last passage, where to go) changed too, so it is.
            const key = resumeQueryKey(studyId);
            queryClient.setQueryData<ResumeResponse>(key, (old) =>
              old ? { ...old, viewState: { ...old.viewState, readerReferenceId: visited } } : old,
            );
            void queryClient.invalidateQueries({ queryKey: key });
          },
          () => undefined,
        );
      },
      // Capture is best effort: a failed visit never blocks reading (the offline queue, BIB-36,
      // will retry it).
      () => undefined,
    );
  }, [pendingVisit, studyId, study, studyActive, loaded, referenceId, queryClient]);

  /**
   * Navigation order: every navigation the user starts takes the next token, and a result is
   * applied only while its token is still the latest. So when requests overlap, the last one the
   * user initiated wins, whatever order the responses arrive in; nothing is disabled or debounced.
   */
  const latest = useRef(0);
  const begin = (): number => {
    latest.current += 1;
    setOpening(false);
    setOpenProblem(null);
    return latest.current;
  };
  // The host may move by itself (Back/Forward changes the URL); that supersedes a pending lookup.
  const shownReferenceId = useRef(referenceId);
  useEffect(() => {
    if (referenceId === shownReferenceId.current) return;
    shownReferenceId.current = referenceId;
    latest.current += 1;
    setOpening(false);
  }, [referenceId]);

  const open = (token: number, id: string, focus: boolean, origin: VisitOrigin) => {
    if (token !== latest.current) return;
    if (focus) setFocusRequest((prev) => ({ referenceId: id, n: (prev?.n ?? 0) + 1 }));
    shownReferenceId.current = id;
    setPendingVisit({ referenceId: id, origin });
    onShow(id);
  };
  useImperativeHandle(ref, () => ({ open: (id, origin) => open(begin(), id, true, origin) }));
  const fromReader = (): VisitOrigin =>
    referenceId ? { kind: 'reader', referenceId } : { kind: 'reader' };
  const navigation: Navigation = { begin, open: (token, id) => open(token, id, true, SEARCH) };

  /** Asks the API for a chapter's reference (a request body, never logged), then opens it. */
  const openChapter = (target: ChapterTarget, focus: boolean, origin: VisitOrigin) => {
    const token = begin();
    setOpening(true);
    referenceFor(target).then(
      (reference) => {
        if (token !== latest.current) return;
        setOpening(false);
        open(token, reference.id, focus, origin);
      },
      (error: unknown) => {
        if (token !== latest.current) return;
        setOpening(false);
        setOpenProblem({ error, retry: () => openChapter(target, focus, origin) });
      },
    );
  };

  const status = translations.isPending
    ? 'Loading translations…'
    : opening
      ? 'Opening the passage…'
      : '';
  const search = translation ? (
    <ReferenceSearch
      translation={translation}
      navigation={navigation}
      onOpenVerse={(target) => openChapter(target, true, SEARCH)}
    />
  ) : null;

  return (
    <>
      {/* One live region, mounted from the first render; only its text changes. */}
      <p role="status" aria-live="polite" className={status ? 'text-muted' : 'sr-only'}>
        {status}
      </p>
      {translations.isError ? (
        <ProblemAlert
          error={translations.error}
          copy={TRANSLATIONS_COPY}
          onRetry={() => void translations.refetch()}
        />
      ) : null}
      {translations.isSuccess && !translation ? (
        <p role="alert">No Bible translation is available yet.</p>
      ) : null}

      {translation ? (
        <>
          {compact ? null : <div className="card p-4 sm:p-5">{search}</div>}
          {openProblem ? (
            <ProblemAlert error={openProblem.error} copy={OPEN_COPY} onRetry={openProblem.retry} />
          ) : null}
          <BibleReader
            translations={list}
            editionId={translation.id}
            referenceId={referenceId}
            onOpenChapter={(target, focus) => openChapter(target, focus, fromReader())}
            onOpenReference={(id) => open(begin(), id, true, fromReader())}
            onChangeEdition={(id) => {
              begin();
              setChosenEditionId(id);
            }}
            focusRequest={focusRequest}
            study={study}
            finder={compact ? search : undefined}
          />
        </>
      ) : null}
    </>
  );
}
