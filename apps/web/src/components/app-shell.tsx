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
      className="flex shrink-0 items-center gap-2.5 rounded-control font-display text-[19px] font-bold tracking-tight text-on-binding no-underline min-[900px]:max-[1239px]:flex-col min-[900px]:max-[1239px]:gap-1 min-[900px]:max-[1239px]:text-center min-[900px]:max-[1239px]:text-[14px] min-[900px]:max-[1239px]:leading-tight"
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- a small local picture */}
      <img src="/scene/cairn.webp" alt="" width={40} height={40} className="-my-1" />
      Bible Artisan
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
        <Icon aria-hidden="true" className="size-5 shrink-0" />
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
      className={`shell-save flex items-center gap-2 rounded-control px-3 py-1.5 text-[13.5px] font-semibold max-[899px]:ml-auto max-[479px]:px-1.5 ${
        status === 'failed' ? 'bg-danger-soft text-danger' : 'text-on-binding-muted'
      }`}
    >
      <Icon aria-hidden="true" className="size-4" />
      <span className="max-[479px]:sr-only">{text}</span>
    </p>
  );
}

/**
 * The signed-in frame around every page (docs/design/design-system.md): one navy spine on the left
 * with everything you can go to (New study, the places, on wide screens your studies), whether work
 * is saved, and Sign out. Below 900 px it is a bar across the top with the places behind Menu. Pages keep
 * their own <main>; the skip link jumps to it.
 */
export function AppShell({ me, children }: { me: MeResponse; children: ReactNode }) {
  const pathname = useCurrentPath();
  /** The path the menu was opened on: going somewhere else closes it. */
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn !== null && openOn === (pathname ?? '');
  const menuId = useId();
  const menuButton = useRef<HTMLButtonElement>(null);
  const sidebar = useSidebar();

  return (
    <div className="shell">
      <a
        href="#main"
        className="sr-only z-50 rounded-control border border-line-strong bg-raise px-3 py-2 focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to content
      </a>
      <div
        className="shell-spine"
        onKeyDown={(event) => {
          if (!open || event.key !== 'Escape' || event.defaultPrevented) return;
          event.preventDefault();
          setOpenOn(null);
          menuButton.current?.focus();
        }}
      >
        <header className="shell-bar">
          <Wordmark />
          <SaveIndicator />
          <button
            type="button"
            ref={menuButton}
            className="btn btn-sm !border-binding-line !bg-binding-raise !text-on-binding max-[899px]:last:ml-auto max-[899px]:[.shell-save+&]:ml-0 min-[900px]:!hidden"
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
          <NewStudyLink />
          <Link
            href="/bible"
            className="flex h-10 items-center gap-2.5 rounded-control border border-binding-line bg-black/15 px-3 text-[14.5px] text-on-binding-muted no-underline transition-colors hover:border-on-binding-muted hover:text-on-binding max-[1239px]:hidden"
          >
            <Search aria-hidden="true" className="size-4" />
            Find a verse or a word
          </Link>
          <nav aria-label="Main">
            <ul className="flex flex-col gap-1">
              <NavLinks />
            </ul>
          </nav>
        </div>
        {sidebar ? <StudiesSidebar pathname={pathname ?? ''} /> : null}
        <div className="shell-account border-t border-binding-line pt-3 max-[899px]:hidden">
          <p
            className="mb-1 text-on-binding-muted min-[1240px]:truncate min-[1240px]:px-3 min-[1240px]:text-[13px]"
            title={me.email}
          >
            {me.displayName ?? me.email}
          </p>
          <SignOut accountId={me.id} />
        </div>
        {open ? (
          <nav
            id={menuId}
            aria-label="Menu"
            className="flex flex-col gap-3 border-t border-binding-line px-3 py-3 min-[900px]:hidden"
          >
            <ul className="flex flex-col gap-1">
              <NavLinks onNavigate={() => setOpenOn(null)} />
            </ul>
            <NewStudyLink />
            <div className="border-t border-binding-line pt-3">
              <p className="px-3 pb-1 text-[13px] break-words text-on-binding-muted">
                {me.displayName ?? me.email}
              </p>
              <SignOut accountId={me.id} />
            </div>
          </nav>
        ) : null}
      </div>
      {/* An open menu stays over the top of the page, so it closes once the keyboard is in the page.
          Not on a click, which would move the page from under the pointer. */}
      <div
        id="main"
        tabIndex={-1}
        onKeyUp={() => setOpenOn(null)}
        className="min-w-0 flex-1 outline-none"
      >
        {children}
      </div>
    </div>
  );
}

function NewStudyLink() {
  return (
    <Link href="/studies/new" className="shell-new btn btn-gilt no-underline">
      <Plus aria-hidden="true" className="size-4.5" strokeWidth={2.5} />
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
    <aside
      aria-labelledby={headingId}
      className="shell-studies flex flex-col gap-1.5 border-t border-binding-line pt-3.5"
    >
      <h2
        id={headingId}
        className="px-3 !font-sans text-[13px] !font-semibold !tracking-normal text-on-binding-muted"
      >
        My studies
      </h2>
      {studies.isError ? (
        <p className="px-3 text-[13.5px] text-on-binding-muted">Couldn&apos;t load them.</p>
      ) : null}
      {studies.data && items.length === 0 ? (
        <p className="px-3 text-[13.5px] text-on-binding-muted">None yet.</p>
      ) : null}
      <ul className="flex flex-col gap-0.5">
        {items.map((item) => {
          const current = item.id === openId;
          return (
            <li key={item.id}>
              <Link
                href={studyHref(item.id)}
                aria-current={current ? 'page' : undefined}
                className="place !items-start !py-2 !text-[14.5px] !font-medium aria-[current=page]:!font-bold"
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
        <Link href="/studies" className="rounded-control px-3 py-1.5 text-[13.5px] text-on-binding">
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
    <ul aria-label="Questions" className="mt-1 mb-2 ml-[23px] border-l border-binding-line pl-2">
      {questions.slice(0, 8).map((question) => (
        <li key={question.id}>
          <Link
            href={studyNodeHref(studyId, question.id)}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              if (showItem(studyId, question.id)) event.preventDefault();
            }}
            className="flex items-start gap-2 rounded-control px-2 py-1.5 text-[13.5px] leading-snug text-on-binding-muted no-underline transition-colors hover:bg-white/10 hover:text-on-binding"
          >
            <HelpCircle aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            <span className="line-clamp-2 min-w-0 break-words">{question.label}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
