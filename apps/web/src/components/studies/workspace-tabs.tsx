'use client';

import type { PaneName } from '@bible-artisan/contracts';
import {
  BookOpen,
  Footprints,
  History,
  Info,
  LayoutList,
  type LucideIcon,
  NotebookPen,
  Pencil,
  Sparkles,
} from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { useGraphViewStore } from '@/lib/graph-store';

/** The study's side panel, in tab order. Beside the scene from 900 px, under it below that. */
export const WORKSPACE_TABS = [
  'step',
  'read',
  'notes',
  'items',
  'summary',
  'thread',
  'study',
] as const;
export type WorkspaceTab = (typeof WORKSPACE_TABS)[number];

export const WORKSPACE_TAB_LABELS: Record<WorkspaceTab, string> = {
  step: 'Step',
  read: 'Read',
  notes: 'Notes',
  items: 'Nodes',
  summary: 'Summary',
  thread: 'Thread',
  study: 'Details',
};

/** Each tab's picture, and what is in it, for anyone who points at it. */
const TAB_ABOUT: Record<WorkspaceTab, { icon: LucideIcon; title: string }> = {
  step: { icon: Footprints, title: 'The step you are on, and what it changed' },
  read: { icon: BookOpen, title: 'Read the Bible beside your study' },
  notes: { icon: NotebookPen, title: 'Write and find your notes' },
  items: { icon: LayoutList, title: 'Every node in the study: add, open and edit' },
  summary: { icon: Sparkles, title: 'A summary of where the study stands' },
  thread: { icon: History, title: 'Everything that happened, newest first' },
  study: { icon: Info, title: 'Title, tags, export, archive and delete' },
};

/** The saved pane each tab is (BIB-34). The Details tab is never where a study resumes. */
export const PANE_OF_TAB: Partial<Record<WorkspaceTab, PaneName>> = {
  step: 'graph',
  read: 'reader',
  notes: 'notes',
  items: 'nodes',
  summary: 'summary',
  thread: 'thread',
};

/** The sticky tab list's height, which the page keeps as scroll padding (globals.css). */
export const STICKY_HEIGHT_VAR = '--workspace-tabs-height';

/**
 * The tab list sticks to the top only while it takes at most this share of the viewport height.
 * At 200% text on a phone it wraps to one tab per row (about half the screen at 375 px, most of
 * it at 320 px), and a sticky list that tall would leave almost no room for the panel (BIB-53).
 */
export const MAX_STICKY_SHARE = 0.25;

export const tabId = (base: string, tab: WorkspaceTab) => `${base}-tab-${tab}`;
export const panelId = (base: string, tab: WorkspaceTab) => `${base}-panel-${tab}`;

/**
 * The WAI-ARIA tab list for the study's side panel. Automatic activation:
 * Left/Right (wrapping), Home and End move focus and select; only the selected tab is in the Tab
 * order. `unsaved` names tabs holding unsaved work: a pencil on the tab, and words for a screen reader.
 */
export function WorkspaceTabList({
  idBase,
  selected,
  onSelect,
  unsaved,
  narrow,
}: {
  idBase: string;
  selected: WorkspaceTab;
  onSelect: (tab: WorkspaceTab) => void;
  unsaved: ReadonlySet<WorkspaceTab>;
  /** Below 900 px the list sticks under the top bar while the page scrolls (BIB-38). */
  narrow: boolean;
}) {
  const refs = useRef(new Map<WorkspaceTab, HTMLButtonElement>());
  const list = useRef<HTMLDivElement>(null);
  const [sticky, setSticky] = useState(true);

  // BIB-53 (WCAG 2.4.11): while the tab list sticks to the top, the page keeps that much scroll
  // padding (globals.css) so a focused control is never scrolled in under it. It is measured, as
  // it wraps to more rows at 200% text or on a phone; once it would cover more than
  // MAX_STICKY_SHARE of the viewport it scrolls away with the page instead (and needs no padding).
  useEffect(() => {
    const element = list.current;
    if (!element || !narrow) return;
    const root = document.documentElement;
    const measure = () => {
      const height = element.offsetHeight;
      const fits = height <= window.innerHeight * MAX_STICKY_SHARE;
      setSticky(fits);
      root.style.setProperty(STICKY_HEIGHT_VAR, `${fits ? height : 0}px`);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
      root.style.removeProperty(STICKY_HEIGHT_VAR);
    };
  }, [narrow]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = WORKSPACE_TABS.indexOf(selected);
    const last = WORKSPACE_TABS.length - 1;
    const next =
      event.key === 'ArrowRight'
        ? index === last
          ? 0
          : index + 1
        : event.key === 'ArrowLeft'
          ? index === 0
            ? last
            : index - 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : null;
    const tab = next === null ? undefined : WORKSPACE_TABS[next];
    if (tab === undefined) return;
    event.preventDefault();
    onSelect(tab);
    refs.current.get(tab)?.focus();
  };

  return (
    <div
      ref={list}
      role="tablist"
      aria-label="Study workspace"
      onKeyDown={onKeyDown}
      className={`flex flex-wrap gap-0.5 ${
        narrow
          ? `${sticky ? 'sticky top-[var(--shell-header-height)] z-20 ' : ''}-mx-3 border-b border-line bg-surface px-2 py-1.5`
          : 'shrink-0 border-b border-line p-1.5'
      }`}
    >
      {WORKSPACE_TABS.map((tab) => {
        const isSelected = tab === selected;
        const { icon: Icon, title } = TAB_ABOUT[tab];
        const isUnsaved = unsaved.has(tab);
        return (
          <button
            key={tab}
            ref={(element) => {
              if (element) refs.current.set(tab, element);
              else refs.current.delete(tab);
            }}
            type="button"
            role="tab"
            id={tabId(idBase, tab)}
            aria-controls={panelId(idBase, tab)}
            aria-selected={isSelected}
            tabIndex={isSelected ? 0 : -1}
            onClick={() => onSelect(tab)}
            title={isUnsaved ? `${title}. Unsaved work here.` : title}
            className="workspace-tab"
          >
            <Icon aria-hidden="true" className="size-[18px]" />
            {WORKSPACE_TAB_LABELS[tab]}
            {isUnsaved ? (
              <span className="absolute top-0.5 right-0.5 grid size-[18px] place-items-center rounded-full bg-accent text-on-accent">
                <Pencil aria-hidden="true" className="size-2.5" strokeWidth={3} />
                <span className="sr-only"> (unsaved)</span>
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/**
 * One tab's panel: hidden unless selected, never unmounted, so drafts, the pending-save queue and
 * unsaved-work guards survive switching tabs and a rotation across the breakpoint.
 */
export function WorkspacePanel({
  idBase,
  tab,
  selected,
  children,
}: {
  idBase: string;
  tab: WorkspaceTab;
  selected: WorkspaceTab;
  children: ReactNode;
}) {
  return (
    <div
      role="tabpanel"
      id={panelId(idBase, tab)}
      aria-labelledby={tabId(idBase, tab)}
      hidden={tab !== selected}
      tabIndex={0}
      className="flex min-w-0 flex-col gap-3.5"
    >
      {children}
    </div>
  );
}

/**
 * A node's detail lives on the Nodes tab. When a selection asks for that detail to take focus (List
 * View's Open, a link, the step panel's Open), switch to Nodes in the same update, so the detail is
 * visible before its heading is focused. Renders nothing.
 */
export function FollowNodeDetail({ onOpen }: { onOpen: () => void }) {
  const store = useGraphViewStore();
  const open = useRef(onOpen);
  useEffect(() => {
    open.current = onOpen;
  }, [onOpen]);
  useEffect(() => {
    return store.subscribe((state, previous) => {
      if (state.focusDetail && !previous.focusDetail && state.selectedNodeIds.length > 0) {
        open.current();
      }
    });
  }, [store]);
  return null;
}
