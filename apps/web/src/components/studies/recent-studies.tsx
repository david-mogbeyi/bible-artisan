'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useId } from 'react';
import { ProblemAlert, type ProblemCopy } from '@/components/bible/problem-alert';
import { type LibraryRequest, libraryQueryKey, listStudies, studyHref } from '@/lib/studies';

const COPY: ProblemCopy = {
  notFound: "Couldn't load your recent studies.",
  refused: "Couldn't load your recent studies.",
  unavailable: "Couldn't load your recent studies.",
};

/**
 * PRD section 11 (Home): the three most recently active studies, whatever their pin. Pinning
 * orders the library; it does not make an old study recent.
 */
export const RECENT: LibraryRequest = { sort: 'recent', pinnedFirst: false, limit: 3 };

/**
 * Home's "Recent studies" (BIB-21): the three studies with the latest activity, each a link,
 * plus a link to the whole library. Its errors stay inside this section (PRD section 11: errors
 * are scoped to the failed component). Continue Studying and the resume card are BIB-34's.
 */
export function RecentStudies() {
  const headingId = useId();
  const recent = useQuery({
    queryKey: libraryQueryKey(RECENT),
    queryFn: () => listStudies(RECENT, null),
  });
  const items = recent.data?.items ?? [];

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id={headingId} className="font-serif text-xl">
          Recent studies
        </h2>
        <Link href="/studies" className="text-sm text-link underline">
          All studies
        </Link>
      </div>
      {recent.data ? (
        items.length === 0 ? (
          <p className="well text-muted">No studies yet.</p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-3">
            {items.map((item) => (
              <li key={item.id} className="card flex flex-col gap-1 p-4">
                <Link
                  href={studyHref(item.id)}
                  className="break-words font-semibold text-ink no-underline hover:underline"
                >
                  {item.title}
                </Link>
                {item.pinned ? <span className="text-sm text-muted">Pinned</span> : null}
              </li>
            ))}
          </ul>
        )
      ) : recent.isError ? (
        <ProblemAlert error={recent.error} copy={COPY} onRetry={() => void recent.refetch()} />
      ) : (
        <p aria-busy="true" className="text-muted">
          Loading recent studies…
        </p>
      )}
    </section>
  );
}
