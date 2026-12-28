'use client';

import type { VisitOrigin } from '@bible-artisan/contracts';
import Link from 'next/link';
import { createContext, type MouseEvent, type ReactNode, useContext } from 'react';
import { bibleHref } from '@/lib/bible';

/** Opens a passage in the reader beside the study, with where the user came from. */
export type OpenPassage = (referenceId: string, origin: VisitOrigin) => void;

/** Set on a study's page, whose Read tab shows the chapter; null elsewhere. */
export const OpenPassageContext = createContext<OpenPassage | null>(null);

/**
 * A link to a passage. On its study's page it opens the chapter in the Read tab, so the scene stays
 * in view; anywhere else, or in a new tab or window, it is an ordinary link to the Bible page.
 */
export function PassageLink({
  referenceId,
  studyId,
  eventId = null,
  className = 'text-link underline',
  children,
}: {
  referenceId: string;
  /** The study it is read in; null reads it on its own. */
  studyId: string | null;
  /** The earlier thread event it is reopened from (BIB-55). */
  eventId?: string | null;
  className?: string;
  children: ReactNode;
}) {
  const open = useContext(OpenPassageContext);
  const onClick = (event: MouseEvent) => {
    if (!open || !studyId || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    open(referenceId, eventId ? { kind: 'event', eventId } : { kind: 'study' });
  };
  return (
    <Link href={bibleHref(referenceId, studyId, eventId)} onClick={onClick} className={className}>
      {children}
    </Link>
  );
}
