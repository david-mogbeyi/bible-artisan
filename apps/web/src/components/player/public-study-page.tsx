'use client';

import type { PublishedStudy } from '@bible-artisan/contracts';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { ProblemAlert, type ProblemCopy } from '@/components/bible/problem-alert';
import { classifyError } from '@/lib/api-errors';
import { fetchPublishedStudy, publishedStudyQueryKey } from '@/lib/published-study';
import { type PublishedViewName, stepAt, viewAt } from '@/lib/published-view';
import { PublishedPlayer } from './published-player';

const LOAD_COPY: ProblemCopy = {
  notFound: "This study isn't available.",
  refused: "Couldn't load this study.",
  unavailable: "Couldn't load this study.",
};

/**
 * `/p/:publicId`: a published study, for anyone with its link (ADR 0004). It asks only the public
 * route, as a stranger, and keeps nothing about who is reading. An unknown, unpublished or
 * malformed link all read the same.
 */
export function PublicStudyPage() {
  const { publicId } = useParams<{ publicId: string }>();
  const study = useQuery({
    queryKey: publishedStudyQueryKey(publicId),
    queryFn: () => fetchPublishedStudy(publicId),
    retry: false,
    // What the reader has open stays as it is until they load the page again.
    staleTime: Infinity,
  });

  if (study.data) return <Reader study={study.data} />;

  if (study.isError) {
    return (
      <main className="mx-auto flex max-w-2xl flex-col gap-4 px-4 py-12">
        {classifyError(study.error).kind === 'not_found' ? (
          <>
            <h1 className="text-3xl">This study isn&apos;t available.</h1>
            <p className="text-muted">
              Its author may have stopped sharing it, or the link may be wrong.
            </p>
          </>
        ) : (
          <ProblemAlert error={study.error} copy={LOAD_COPY} onRetry={() => void study.refetch()} />
        )}
      </main>
    );
  }

  return (
    <main aria-busy="true" className="mx-auto flex max-w-2xl flex-col gap-4 px-4 py-12">
      <p role="status" className="text-muted">
        Loading the study…
      </p>
    </main>
  );
}

function Reader({ study }: { study: PublishedStudy }) {
  const params = useSearchParams();
  const [at, setAt] = useState(() => {
    const view = viewAt(study, params.get('view'));
    return { view, step: stepAt(study, view, params.get('step')) };
  });

  useEffect(() => {
    document.title = `${study.title} · Bible Artisan`;
  }, [study.title]);

  // The address says where the reader is, so one step can be sent to someone. It replaces the last
  // one: the browser's Back leaves the study, as from any page.
  const move = useCallback((view: PublishedViewName, step: number) => {
    setAt({ view, step });
    // The view is named even when there is only one: the author can add a lesson under this link.
    const query = new URLSearchParams({ step: String(step + 1), view });
    window.history.replaceState(null, '', `${window.location.pathname}?${query.toString()}`);
  }, []);

  return (
    <main>
      <PublishedPlayer
        study={study}
        view={at.view}
        step={at.step}
        onMove={move}
        aside={
          <Link
            href="/privacy"
            className="inline-flex items-center gap-1.5 rounded-control pt-1.5 text-[13px] text-muted no-underline hover:text-ink"
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- a small local picture */}
            <img src="/scene/cairn.webp" alt="" width={20} height={20} />
            Made with Bible Artisan
          </Link>
        }
      />
    </main>
  );
}
