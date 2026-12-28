'use client';

import type { MeResponse } from '@bible-artisan/contracts';
import { useQuery } from '@tanstack/react-query';
import {
  Check,
  CircleAlert,
  HelpCircle,
  Loader,
  Menu,
  Pencil,
  Plus,
  Search,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type ReactNode, useId, useState, useSyncExternalStore } from 'react';
import { showItem } from '@/lib/show-item';
import { fetchGraph, graphQueryKey } from '@/lib/graph';
import { studyNodeHref } from '@/lib/nodes';
import { type SaveStatus, useSaveStatus } from '@/lib/save-status';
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

const NAV = [
  { href: '/studies', label: 'Studies', match: (p: string) => p === '/studies' },
  { href: '/bible', label: 'Bible', match: (p: string) => p.startsWith('/bible') },
  { href: '/settings', label: 'Settings', match: (p: string) => p.startsWith('/settings') },
] as const;

/** From here on there is room for the list of studies beside the page. */
const SIDEBAR_QUERY = '(min-width: 1240px)';

function subscribeSidebar(onChange: () => void): () => void {
  const query = window.matchMedia?.(SIDEBAR_QUERY);
  query?.addEventListener('change', onChange);
  return () => query?.removeEventListener('change', onChange);
}

function useSidebar(): boolean {
  return useSyncExternalStore(
    subscribeSidebar,
    () => window.matchMedia?.(SIDEBAR_QUERY)?.matches ?? false,
    () => false,
  );
}

function Wordmark() {
  return (
    <Link
      href="/"
      className="flex shrink-0 items-center gap-2 text-[17px] font-extrabold tracking-tight text-ink no-underline"
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- a small local picture */}
      <img src="/scene/cairn.webp" alt="" width={36} height={36} className="-my-1" />
      Bible Artisan
    </Link>
  );
}

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = useCurrentPath() ?? '';
  return NAV.map(({ href, label, match }) => (
    <li key={href}>
      <Link
        href={href}
        onClick={onNavigate}
        aria-current={match(pathname) ? 'page' : undefined}
        className="block rounded-control px-2.5 py-1.5 font-semibold text-ink no-underline hover:bg-subtle aria-[current=page]:bg-leaf"
      >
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
      className={`flex items-center gap-1.5 text-[13px] font-semibold ${
        status === 'failed' ? 'text-danger' : 'text-muted'
      }`}
    >
      <Icon aria-hidden="true" className="size-4" />
      <span className="max-sm:sr-only">{text}</span>
    </p>
  );
}

/**
 * The signed-in frame around every page (docs/design/design-system.md): a top bar with the way
 * home, a way into the Bible, the main places and whether work is saved; on wide screens the user's
 * studies beside the page. Below 900 px the places are behind Menu. Pages keep their own <main>;
 * the skip link jumps to it.
 */
export function AppShell({ me, children }: { me: MeResponse; children: ReactNode }) {
  const pathname = useCurrentPath();
  /** The path the menu was opened on: going somewhere else closes it. */
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn !== null && openOn === (pathname ?? '');
  const menuId = useId();
  const sidebar = useSidebar();

  return (
    <div className="flex min-h-dvh flex-col">
      <a
        href="#main"
        className="sr-only z-50 rounded-control border border-ink bg-raise px-3 py-2 focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-40 flex h-[var(--shell-header-height)] items-center gap-3 border-b border-line bg-canvas px-4">
        <Wordmark />
        <Link
          href="/bible"
          className="mx-auto flex h-9 w-full max-w-md items-center gap-2 rounded-control border border-line-strong bg-raise px-3 text-muted no-underline hover:border-ink max-[899px]:hidden"
        >
          <Search aria-hidden="true" className="size-4" />
          Find a verse or a word
        </Link>
        <div className="ml-auto flex items-center gap-3">
          <SaveIndicator />
          <nav aria-label="Main" className="max-[899px]:hidden">
            <ul className="flex items-center gap-1">
              <NavLinks />
            </ul>
          </nav>
          <button
            type="button"
            className="btn btn-sm min-[900px]:hidden"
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
        </div>
      </header>
      {open ? (
        <nav
          id={menuId}
          aria-label="Menu"
          className="flex flex-col gap-3 border-b border-line bg-surface px-4 py-3 min-[900px]:hidden"
        >
          <ul className="flex flex-col gap-0.5">
            <NavLinks onNavigate={() => setOpenOn(null)} />
          </ul>
          <Link href="/studies/new" className="btn btn-primary no-underline">
            <Plus aria-hidden="true" className="size-4" />
            New study
          </Link>
        </nav>
      ) : null}
      <div className="flex flex-1">
        {sidebar ? <StudiesSidebar email={me.email} pathname={pathname ?? ''} /> : null}
        <div id="main" tabIndex={-1} className="min-w-0 flex-1 outline-none">
          {children}
        </div>
      </div>
    </div>
  );
}

const SIDEBAR_STUDIES: LibraryRequest = { sort: 'recent', limit: 12 };
const FOLDERS = [
  ['#a6cfa0', '#3b5f37'],
  ['#8fbde0', '#2c547a'],
  ['#ecc06a', '#7a5412'],
  ['#d99283', '#7a3425'],
] as const;

/** A study keeps its folder's colour wherever it stands in the list. */
function Folder({ studyId }: { studyId: string }) {
  const sum = [...studyId].reduce((total, letter) => total + letter.charCodeAt(0), 0);
  const [fill, stroke] = FOLDERS[sum % FOLDERS.length] ?? FOLDERS[0];
  return (
    <svg aria-hidden="true" viewBox="0 0 22 18" className="h-[18px] w-[22px] shrink-0">
      <path
        d="M1 3a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2z"
        fill={fill}
        stroke={stroke}
        strokeWidth="1.4"
      />
    </svg>
  );
}

const STUDY_PATH = /^\/studies\/([0-9a-f-]{36})$/i;

/** "My studies": the latest ones (pinned first), with the open study's questions under it. */
function StudiesSidebar({ email, pathname }: { email: string; pathname: string }) {
  const headingId = useId();
  const openId = STUDY_PATH.exec(pathname)?.[1]?.toLowerCase() ?? null;
  const studies = useQuery({
    queryKey: libraryQueryKey(SIDEBAR_STUDIES),
    queryFn: () => listStudies(SIDEBAR_STUDIES, null),
  });
  const items = studies.data?.items ?? [];
  return (
    <aside
      aria-labelledby={headingId}
      className="sticky top-[var(--shell-header-height)] flex h-[calc(100dvh-var(--shell-header-height))] w-[256px] shrink-0 flex-col gap-3 overflow-y-auto py-4 pr-1 pl-4"
    >
      <h2 id={headingId} className="text-sm !font-bold !tracking-normal">
        <Link href="/studies" className="text-ink no-underline hover:underline">
          My studies
        </Link>
      </h2>
      <Link href="/studies/new" className="btn btn-primary no-underline">
        <Plus aria-hidden="true" className="size-4" />
        New study
      </Link>
      {studies.isError ? <p className="text-[13px] text-muted">Couldn&apos;t load them.</p> : null}
      {studies.data && items.length === 0 ? (
        <p className="text-[13px] text-muted">None yet.</p>
      ) : null}
      <ul className="flex flex-col gap-0.5">
        {items.map((item) => {
          const current = item.id === openId;
          return (
            <li key={item.id}>
              <Link
                href={studyHref(item.id)}
                aria-current={current ? 'page' : undefined}
                className="flex items-start gap-2.5 rounded-control px-2 py-1.5 leading-snug text-ink no-underline hover:bg-subtle aria-[current=page]:font-bold"
              >
                <Folder studyId={item.id} />
                <span className="line-clamp-2 min-w-0 break-words">{item.title}</span>
              </Link>
              {current ? <OpenQuestions studyId={item.id} /> : null}
            </li>
          );
        })}
      </ul>
      {studies.data?.nextCursor ? (
        <Link href="/studies" className="px-2 text-[13px] text-link">
          All studies
        </Link>
      ) : null}
      <p className="mt-auto truncate text-xs text-muted" title={email}>
        {email}
      </p>
    </aside>
  );
}

function OpenQuestions({ studyId }: { studyId: string }) {
  const graph = useQuery({ queryKey: graphQueryKey(studyId), queryFn: () => fetchGraph(studyId) });
  const questions = (graph.data?.nodes ?? []).filter((node) => node.type === 'question');
  if (questions.length === 0) return null;
  return (
    <ul aria-label="Questions" className="mt-0.5 mb-1.5 ml-[18px] border-l border-line-strong pl-2">
      {questions.slice(0, 8).map((question) => (
        <li key={question.id}>
          <Link
            href={studyNodeHref(studyId, question.id)}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              if (showItem(studyId, question.id)) event.preventDefault();
            }}
            className="flex items-start gap-2 rounded-control px-1.5 py-1 text-[13px] leading-snug text-ink no-underline hover:bg-subtle"
          >
            <HelpCircle aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            <span className="line-clamp-2 min-w-0 break-words">{question.label}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
