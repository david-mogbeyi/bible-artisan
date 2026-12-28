'use client';

import type { MeResponse } from '@bible-artisan/contracts';
import { BookOpen, Home, Library, Menu, Plus, Settings, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type ReactNode, useEffect, useId, useState } from 'react';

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
  { href: '/', label: 'Home', icon: Home, match: (p: string) => p === '/' },
  { href: '/studies', label: 'Studies', icon: Library, match: (p: string) => p === '/studies' },
  { href: '/bible', label: 'Bible', icon: BookOpen, match: (p: string) => p.startsWith('/bible') },
  {
    href: '/settings',
    label: 'Settings',
    icon: Settings,
    match: (p: string) => p.startsWith('/settings'),
  },
] as const;

function Wordmark() {
  return (
    <Link
      href="/"
      className="flex items-center gap-2 font-serif text-[17px] font-semibold text-ink no-underline"
    >
      <span
        aria-hidden="true"
        className="grid size-7 place-items-center rounded-md bg-accent font-serif text-sm text-white"
      >
        B
      </span>
      Bible Artisan
    </Link>
  );
}

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = useCurrentPath() ?? '';
  return (
    <ul className="flex flex-col gap-0.5">
      {NAV.map(({ href, label, icon: Icon, match }) => {
        const current = match(pathname);
        return (
          <li key={href}>
            <Link
              href={href}
              onClick={onNavigate}
              aria-current={current ? 'page' : undefined}
              className={`flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm no-underline transition-colors ${
                current
                  ? 'bg-accent-soft font-semibold text-accent-hover'
                  : 'text-ink hover:bg-subtle'
              }`}
            >
              <Icon aria-hidden="true" className="size-4 shrink-0" strokeWidth={current ? 2.25 : 1.75} />
              {label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The signed-in frame around every authorized page (docs/design/design-system.md): a sidebar with
 * the main places on wide screens, and a top bar whose menu button opens the same links below
 * 1024px. Pages keep their own <main>; the skip link jumps to it.
 */
export function AppShell({ me, children }: { me: MeResponse; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const pathname = useCurrentPath();

  // Close the small-screen menu on navigation.
  useEffect(() => setOpen(false), [pathname]);

  return (
    <div className="lg:grid lg:min-h-dvh lg:grid-cols-[232px_minmax(0,1fr)]">
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-surface px-3 py-2 focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        Skip to content
      </a>

      <aside className="sticky top-0 hidden h-dvh flex-col gap-6 border-r border-line bg-subtle/60 px-3 py-4 lg:flex">
        <div className="px-1.5">
          <Wordmark />
        </div>
        <Link href="/studies/new" className="btn btn-primary w-full no-underline">
          <Plus aria-hidden="true" className="size-4" />
          New study
        </Link>
        <nav aria-label="Main">
          <NavLinks />
        </nav>
        <p className="mt-auto truncate px-2.5 text-xs text-muted" title={me.email}>
          {me.email}
        </p>
      </aside>

      <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-line bg-canvas/95 px-4 py-2.5 backdrop-blur lg:hidden">
        <Wordmark />
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          aria-expanded={open}
          aria-controls={menuId}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? (
            <X aria-hidden="true" className="size-4" />
          ) : (
            <Menu aria-hidden="true" className="size-4" />
          )}
          Menu
        </button>
      </header>
      {open ? (
        <nav
          id={menuId}
          aria-label="Main"
          className="border-b border-line bg-surface px-4 py-3 lg:hidden"
        >
          <NavLinks onNavigate={() => setOpen(false)} />
          <Link href="/studies/new" className="btn btn-primary mt-3 w-full no-underline">
            <Plus aria-hidden="true" className="size-4" />
            New study
          </Link>
        </nav>
      ) : null}

      <div id="main" tabIndex={-1} className="min-w-0 outline-none">
        {children}
      </div>
    </div>
  );
}
