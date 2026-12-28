import type { StudyListItem } from '@bible-artisan/contracts';
import { BookOpen, Pin } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { OpenStudyFolder } from '@/components/scene/study-folder';
import { formatNodeTime } from '@/lib/nodes';
import { studyHref } from '@/lib/studies';

/**
 * One study in a list (Home, Your studies): its folder, its title as the link, where it began and
 * when it was last worked on. `children` adds what only that list knows.
 */
export function StudyCard({ study, children }: { study: StudyListItem; children?: ReactNode }) {
  return (
    <li className="group relative flex min-w-0 flex-col gap-2.5">
      <div className="grid h-36 place-items-center rounded-card border border-line bg-sheet transition-colors group-hover:bg-subtle">
        <OpenStudyFolder studyId={study.id} passage={study.startingReference !== null} />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 px-0.5">
        <Link
          href={studyHref(study.id)}
          data-study-id={study.id}
          // The whole tile opens the study; what else is on the card stays above it.
          className="leading-snug font-medium break-words text-ink no-underline before:absolute before:inset-x-0 before:top-0 before:h-36 before:rounded-card hover:underline"
        >
          {study.title}
        </Link>
        {study.startingReference ? (
          <p className="flex items-center gap-1.5 text-[13px] text-muted">
            <BookOpen aria-hidden="true" className="size-3.5 shrink-0" />
            <span>Began at {study.startingReference.label}</span>
          </p>
        ) : null}
        {study.pinned ? (
          <p className="flex items-center gap-1.5 text-[13px] text-muted">
            <Pin aria-hidden="true" className="size-3.5 shrink-0" />
            Pinned
          </p>
        ) : null}
        <p className="text-[13px] text-muted">
          Last activity {formatNodeTime(study.lastActivityAt)}
        </p>
        {children}
      </div>
    </li>
  );
}
