'use client';

import type { MeResponse } from '@bible-artisan/contracts';
import { useQuery } from '@tanstack/react-query';
import {
  BookOpen,
  Check,
  CircleAlert,
  FolderOpen,
  HelpCircle,
  House,
  Loader,
  Menu,
  PanelLeft,
  Pencil,
  Plus,
  Search,
  Settings,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type ReactNode, useId, useRef, useState, useSyncExternalStore } from 'react';
import { StudyFolder } from '@/components/scene/study-folder';
import { SignOut } from '@/components/sign-out';
import { showItem } from '@/lib/show-item';
import { fetchGraph, graphQueryKey } from '@/lib/graph';
import { studyNodeHref } from '@/lib/nodes';
import { type SaveStatus, useSaveStatus } from '@/lib/save-status';
import { collapseSidebar, useSidebarCollapsed } from '@/lib/sidebar';
import { type LibraryRequest, libraryQueryKey, listStudies, studyHref } from '@/lib/studies';

/**
 * The current path, or null where the router isn't available (component tests mock
 * next/navigation with only what each test needs). Always called, so hook order is stable.
 */
function useCurrentPath(): string | null {
  try {
    return usePathname();
  } catch {
    return null;
  }
}

/** The places, in order. `match` says how the current page belongs to one, for `aria-current`. */
const NAV = [
  { href: '/', label: 'Home', icon: House, match: (p: string) => p === '/' },
  { href: '/studies', label: 'Studies', icon: FolderOpen, match: (p: string) => p === '/studies' },
  { href: '/bible', label: 'Bible', icon: BookOpen, match: (p: string) => p.startsWith('/bible') },
  {
    href: '/settings',
    label: 'Settings',
    icon: Settings,
    match: (p: string) => p.startsWith('/settings'),
  },
] as const;

/** The sidebar and the bar over the page; below it, one bar across the top. */
const DESKTOP_QUERY = '(min-width: 900px)';
/** From here on there is room for the list of studies beside the page, unless it was collapsed. */
const SIDEBAR_QUERY = '(min-width: 1240px)';

function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const media = window.matchMedia?.(query);
      media?.addEventListener('change', onChange);
      return () => media?.removeEventListener('change', onChange);
    },
    () => window.matchMedia?.(query)?.matches ?? false,
    () => false,
  );
}

function Wordmark({ full }: { full: boolean }) {
  return (
    <Link
      href="/"
      className="flex shrink-0 items-center gap-2 rounded-control text-[15px] font-bold tracking-tight text-ink no-underline"
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- a small local picture */}
      <img src="/scene/cairn.webp" alt="" width={28} height={28} />
      {/* The mark stands for the name on the narrow sidebar. */}
      <span className={full ? undefined : 'min-[900px]:sr-only'}>Bible Artisan</span>
    </Link>
  );
}

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = useCurrentPath() ?? '';
  return NAV.map(({ href, label, icon: Icon, match }) => (
    <li key={href}>
      <Link
        href={href}
        onClick={onNavigate}
        // Inside a study, Studies is the place you are in but not the page itself.
        aria-current={
          match(pathname) ? 'page' : href !== '/' && pathname.startsWith(href) ? 'true' : undefined
        }
        className="place"
      >
        <Icon aria-hidden="true" className="size-[18px] shrink-0" />
        {label}
      </Link>
    </li>
  ));
}

const SAVE_TEXT: Record<Exclude<SaveStatus, 'idle'>, { text: string; icon: typeof Check }> = {
  saving: { text: 'Saving…', icon: Loader },
  saved: { text: 'Saved', icon: Check },
  failed: { text: 'Not saved', icon: CircleAlert },
  unsaved: { text: 'Unsaved changes', icon: Pencil },
};

/** What the requests say about saving. Each form announces its own outcome; this is not live. */
function SaveIndicator() {
  const status = useSaveStatus();
  if (status === 'idle') return null;
  const { text, icon: Icon } = SAVE_TEXT[status];
  return (
    <p
      className={`shell-save flex items-center gap-1.5 rounded-control px-2 py-1 text-[13px] whitespace-nowrap max-[899px]:ml-auto max-[479px]:px-1.5 ${
        status === 'failed' ? 'bg-danger-soft font-semibold text-danger' : 'text-muted'
      }`}
    >
      <Icon aria-hidden="true" className="size-4" />
      <span className="max-[479px]:sr-only">{text}</span>
    </p>
  );
}

/**
 * The signed-in frame around every page (docs/design/design-system.md): a sidebar with the places, on
 * wide screens your studies (unless collapsed to the places), and Sign out; and over the page a bar with Bible search, whether work is
 * saved, and New study. Below 900 px it is one bar across the top with the places behind Menu. Pages
 * keep their own <main>; the skip link jumps to it.
 */
export function AppShell({ me, children }: { me: MeResponse; children: ReactNode }) {
  const pathname = useCurrentPath();
  /** The path the menu was opened on: going somewhere else closes it. */
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn !== null && openOn === (pathname ?? '');
  const menuId = useId();
  const menuButton = useRef<HTMLButtonElement>(null);
  const desktop = useMedia(DESKTOP_QUERY);
  const roomy = useMedia(SIDEBAR_QUERY);
  const collapsed = useSidebarCollapsed();
  const full = roomy && !collapsed;

  return (
    <div className="shell" data-sidebar={full ? 'full' : 'places'}>
      <a
        href="#main"
        className="sr-only z-50 rounded-control border border-line-strong bg-raise px-3 py-2 focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to content
      </a>
      <div
        className="shell-side"
        onKeyDown={(event) => {
          if (!open || event.key !== 'Escape' || event.defaultPrevented) return;
          event.preventDefault();
          setOpenOn(null);
          menuButton.current?.focus();
        }}
      >
        <header className="shell-head">
          <Wordmark full={full} />
          {desktop ? null : <SaveIndicator />}
          <button
            type="button"
            ref={menuButton}
            className="btn btn-sm max-[899px]:last:ml-auto max-[899px]:[.shell-save+&]:ml-0 min-[900px]:!hidden"
            aria-expanded={open}
            aria-controls={menuId}
            onClick={() => setOpenOn(open ? null : (pathname ?? ''))}
          >
            {open ? (
              <X aria-hidden="true" className="size-4" />
            ) : (
              <Menu aria-hidden="true" className="size-4" />
            )}
            Menu
          </button>
        </header>
        <div className="shell-places">
          <nav aria-label="Main">
            <ul className="flex flex-col gap-0.5">
              <NavLinks />
            </ul>
          </nav>
        </div>
        {full ? <StudiesSidebar pathname={pathname ?? ''} /> : null}
        <div className="shell-account pt-3 max-[899px]:hidden">
          <p className="mb-1 text-muted" title={me.email}>
            {me.displayName ?? me.email}
          </p>
          <SignOut accountId={me.id} />
        </div>
        {open ? (
          <nav
            id={menuId}
            aria-label="Menu"
            className="flex flex-col gap-3 border-t border-line px-3 py-3 min-[900px]:hidden"
          >
            <ul className="flex flex-col gap-0.5">
              <NavLinks onNavigate={() => setOpenOn(null)} />
            </ul>
            <NewStudyLink />
            <div className="border-t border-line pt-3">
              <p className="px-2.5 pb-1 text-[13px] break-words text-muted">
                {me.displayName ?? me.email}
              </p>
              <SignOut accountId={me.id} />
            </div>
          </nav>
        ) : null}
      </div>
      <div className="min-w-0 flex-1">
        {desktop ? <TopBar sidebar={roomy ? full : null} /> : null}
        {/* An open menu stays over the top of the page, so it closes once the keyboard is in the page.
          Not on a click, which would move the page from under the pointer. */}
        <div id="main" tabIndex={-1} onKeyUp={() => setOpenOn(null)} className="outline-none">
          {children}
        </div>
      </div>
    </div>
  );
}

/**
 * Over every page: Bible search in the middle, saving and the one thing to start on the right. On the
 * left, where it stays put either way, what collapses the sidebar; `sidebar` is null where the window
 * has room only for the places.
 */
function TopBar({ sidebar }: { sidebar: boolean | null }) {
  return (
    <div className="shell-top">
      {sidebar === null ? null : (
        <button
          type="button"
          className="btn btn-ghost btn-sm -ml-2 justify-self-start !px-2 text-muted hover:text-ink"
          aria-label="Sidebar"
          aria-expanded={sidebar}
          title={sidebar ? 'Collapse sidebar' : 'Expand sidebar'}
          onClick={() => collapseSidebar(sidebar)}
        >
          <PanelLeft aria-hidden="true" className="size-[18px]" />
        </button>
      )}
      <Link
        href="/bible"
        className="col-start-2 flex h-9 items-center gap-2 rounded-full border border-edge bg-raise px-3.5 text-muted no-underline shadow-(--shadow-control) transition-colors hover:bg-sheet hover:text-ink"
      >
        <Search aria-hidden="true" className="size-4 shrink-0" />
        <span className="truncate">Find a verse or a word</span>
      </Link>
      <div className="flex items-center justify-end gap-2">
        <SaveIndicator />
        <NewStudyLink />
      </div>
    </div>
  );
}

function NewStudyLink() {
  return (
    <Link href="/studies/new" className="btn btn-primary no-underline">
      <Plus aria-hidden="true" className="size-4" />
      New study
    </Link>
  );
}

const SIDEBAR_STUDIES: LibraryRequest = { sort: 'recent', limit: 12 };
const STUDY_PATH = /^\/studies\/([0-9a-f-]{36})$/i;

/** "My studies": the latest ones (pinned first), with the open study's questions under it. */
function StudiesSidebar({ pathname }: { pathname: string }) {
  const headingId = useId();
  const openId = STUDY_PATH.exec(pathname)?.[1]?.toLowerCase() ?? null;
  const studies = useQuery({
    queryKey: libraryQueryKey(SIDEBAR_STUDIES),
    queryFn: () => listStudies(SIDEBAR_STUDIES, null),
  });
  const items = studies.data?.items ?? [];
  return (
    <aside aria-labelledby={headingId} className="shell-studies flex flex-col gap-1">
      <h2 id={headingId} className="px-2.5 text-[13px] !tracking-normal text-muted">
        My studies
      </h2>
      {studies.isError ? (
        <p className="px-2.5 text-[13px] text-muted">Couldn&apos;t load them.</p>
      ) : null}
      {studies.data && items.length === 0 ? (
        <p className="px-2.5 text-[13px] text-muted">None yet.</p>
      ) : null}
      <ul className="flex flex-col gap-0.5">
        {items.map((item) => {
          const current = item.id === openId;
          return (
            <li key={item.id}>
              <Link
                href={studyHref(item.id)}
                aria-current={current ? 'page' : undefined}
                className="place !items-start"
              >
                <StudyFolder studyId={item.id} />
                <span className="line-clamp-2 min-w-0 break-words">{item.title}</span>
              </Link>
              {current ? <OpenQuestions studyId={item.id} /> : null}
            </li>
          );
        })}
      </ul>
      {studies.data?.nextCursor ? (
        <Link href="/studies" className="place">
          All studies
        </Link>
      ) : null}
    </aside>
  );
}

function OpenQuestions({ studyId }: { studyId: string }) {
  const graph = useQuery({ queryKey: graphQueryKey(studyId), queryFn: () => fetchGraph(studyId) });
  const questions = (graph.data?.nodes ?? []).filter((node) => node.type === 'question');
  if (questions.length === 0) return null;
  return (
    <ul aria-label="Questions" className="mt-0.5 mb-1.5 ml-[21px] border-l border-line pl-2">
      {questions.slice(0, 8).map((question) => (
        <li key={question.id}>
          <Link
            href={studyNodeHref(studyId, question.id)}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              if (showItem(studyId, question.id)) event.preventDefault();
            }}
            className="flex items-start gap-2 rounded-control px-2 py-1.5 text-[13px] leading-snug text-muted no-underline transition-colors hover:bg-subtle hover:text-ink"
          >
            <HelpCircle aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            <span className="line-clamp-2 min-w-0 break-words">{question.label}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
