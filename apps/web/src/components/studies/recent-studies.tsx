'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useId, useState } from 'react';
import { ProblemAlert, type ProblemCopy } from '@/components/bible/problem-alert';
import { type LibraryRequest, libraryQueryKey, listStudies } from '@/lib/studies';
import { StudyCard } from './study-card';
import { useStudyQuickActions } from './study-quick-actions';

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
 * are scoped to the failed component). Each card has its study's quick actions. Continue Studying and the resume card are BIB-34's.
 */
export function RecentStudies() {
  const headingId = useId();
  const recent = useQuery({
    queryKey: libraryQueryKey(RECENT),
    queryFn: () => listStudies(RECENT, null),
  });
  const items = recent.data?.items ?? [];
  const [announcement, setAnnouncement] = useState('');
  const quickActions = useStudyQuickActions({ announce: setAnnouncement });

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id={headingId} className="text-base">
          Recent studies
        </h2>
        <Link href="/studies" className="link text-sm">
          All studies
        </Link>
      </div>
      {recent.data ? (
        items.length === 0 ? (
          <p className="well text-muted">No studies yet.</p>
        ) : (
          <ul className="grid gap-x-4 gap-y-6 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((item) => (
              <StudyCard key={item.id} study={item} menu={quickActions.menu} />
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
      <p role="status" className="sr-only">
        {announcement}
      </p>
      {quickActions.ui}
    </section>
  );
}
