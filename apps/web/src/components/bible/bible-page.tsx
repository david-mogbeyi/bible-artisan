'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { RequireAuth } from '@/components/require-auth';
import {
  bibleHref,
  fromEventIdFromParams,
  referenceIdFromParams,
  studyIdFromParams,
} from '@/lib/bible';
import { fetchStudy, studyQueryKey } from '@/lib/studies';
import { useEndSessionOnLeave } from '@/lib/study-session';
import { ProblemAlert } from './problem-alert';
import { type PendingVisit, ReadingPane } from './reading-pane';

/**
 * `/bible`: reading outside a study (PRD section 9), or in one (`&study=<study id>`, BIB-24: its
 * highlights are drawn and can be added, and a selection can be noted). Reading outside a study
 * records nothing. In an active study (BIB-55), each deliberate navigation records one visit
 * once its text has loaded, with its true origin (search, a reader link, an earlier thread event
 * via `&from=<event id>`, or a direct open) and the previous visit as its parent. A reload,
 * back/forward restoration or re-render records nothing. The URL holds only opaque ids (`?ref=<scripture reference id>`, which also fixes the
 * edition), so links, bookmarks, reload, and back/forward reopen the same passage in the same
 * edition while no Scripture reference, search text, quote or label reaches a URL, history entry,
 * or request log.
 */
export function BiblePage() {
  return <RequireAuth>{() => <BibleWorkspace />}</RequireAuth>;
}

const STUDY_COPY = {
  notFound: "This study isn't available. You can still read here.",
  refused: "We couldn't open this study. You can still read here.",
  unavailable: "We couldn't load this study. You can still read here.",
};
/**
 * True for the first workspace mount after the document itself was reloaded: restoring the page
 * is not a deliberate visit (PRD section 13). Later mounts in the same document are navigations.
 */
let documentMounted = false;
function isReloadRestore(): boolean {
  const first = !documentMounted;
  documentMounted = true;
  if (!first || typeof performance === 'undefined') return false;
  const [entry] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
  return entry?.type === 'reload' || entry?.type === 'back_forward';
}

function BibleWorkspace() {
  const router = useRouter();
  const params = useSearchParams();
  const referenceId = referenceIdFromParams(params);
  const studyId = studyIdFromParams(params);
  const fromEventId = fromEventIdFromParams(params);
  const [initialVisit] = useState<PendingVisit | null>(() =>
    referenceId && studyId && !isReloadRestore()
      ? {
          referenceId,
          origin: fromEventId ? { kind: 'event', eventId: fromEventId } : { kind: 'direct' },
        }
      : null,
  );
  const study = useQuery({
    queryKey: studyId ? studyQueryKey(studyId) : ['studies', 'none'],
    queryFn: () => {
      if (!studyId) throw new Error('no study');
      return fetchStudy(studyId);
    },
    enabled: studyId !== null,
  });
  // BIB-33: leaving the study (not just for its own page) ends this tab's session in it.
  useEndSessionOnLeave(studyId, study.data?.lifecycle === 'active');

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-8">
      <h1 className="text-3xl">Bible</h1>
      {studyId ? (
        study.data ? (
          <p>
            Reading in the study{' '}
            <Link href={`/studies/${study.data.id}`} className="text-link underline">
              {study.data.title}
            </Link>
            . Your highlights in it are shown on the text.
          </p>
        ) : study.isError ? (
          <ProblemAlert
            error={study.error}
            copy={STUDY_COPY}
            onRetry={() => void study.refetch()}
          />
        ) : null
      ) : null}
      <ReadingPane
        studyId={studyId}
        study={study.data ?? null}
        referenceId={referenceId}
        onShow={(id) => router.push(bibleHref(id, studyId), { scroll: false })}
        initialVisit={initialVisit}
      />
    </main>
  );
}
