import type { StudyListItem } from '@bible-artisan/contracts';
import { BookOpen, Ellipsis, Pin } from 'lucide-react';
import Link from 'next/link';
import type { MouseEvent, ReactNode } from 'react';
import { OpenStudyFolder } from '@/components/scene/study-folder';
import { formatNodeTime } from '@/lib/nodes';
import { studyHref } from '@/lib/studies';
import type { StudyMenu } from './study-quick-actions';

/**
 * One study in a list (Home, Your studies): its folder, its title as the link, where it began and
 * when it was last worked on. `children` adds what only that list knows. A right-click anywhere on
 * the card, or its actions button, opens the list's `menu` for this study.
 */
export function StudyCard({
  study,
  menu,
  children,
}: {
  study: StudyListItem;
  menu: StudyMenu;
  children?: ReactNode;
}) {
  function onContextMenu(event: MouseEvent<HTMLElement>) {
    event.preventDefault();
    const link = event.currentTarget.querySelector<HTMLElement>('[data-study-id]');
    if (!link) return;
    const box = link.getBoundingClientRect();
    // Opened from the keyboard, some browsers give no position: then just under the title.
    const placed = event.clientX > 0 || event.clientY > 0;
    menu.open(
      study,
      placed ? { x: event.clientX, y: event.clientY } : { x: box.left, y: box.bottom + 4 },
      link,
    );
  }

  return (
    <li className="group relative flex min-w-0 flex-col gap-2.5" onContextMenu={onContextMenu}>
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
      <button
        type="button"
        aria-label={`Actions for ${study.title}`}
        aria-haspopup="menu"
        aria-expanded={menu.openId === study.id}
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          menu.open(study, { x: box.left, y: box.bottom + 4 }, event.currentTarget);
        }}
        // Out of the way until the card is pointed at; always there where nothing can hover.
        className="btn btn-sm absolute top-2 right-2 z-10 !px-1.5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 [@media(hover:none)]:opacity-100"
      >
        <Ellipsis aria-hidden="true" className="size-4" />
      </button>
    </li>
  );
}
