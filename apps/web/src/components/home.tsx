'use client';

import type { StudyNodeType } from '@bible-artisan/contracts';
import Link from 'next/link';
import { ApiStatus } from '@/components/api-status';
import { StillBlock } from '@/components/scene/block';
import { RequireAuth } from '@/components/require-auth';
import { ContinueStudying } from '@/components/studies/continue-studying';
import { RecentStudies } from '@/components/studies/recent-studies';

/**
 * Home (authorized). New Study starts one (BIB-19); Recent studies and the library link come from
 * BIB-21; Continue studying (the deterministic resume card) is BIB-34's.
 */
export function Home() {
  return (
    <RequireAuth>
      {() => (
        <main className="page">
          <header>
            <h1>Welcome back</h1>
            <p className="mt-1 text-muted">Pick up your study exactly where you left it.</p>
          </header>
          <ContinueStudying />
          <nav aria-label="Quick actions" className="grid gap-3 sm:grid-cols-2">
            <QuickAction
              href="/studies/new"
              label="New study"
              about="Start from a passage or a question."
              block="question"
            />
            <QuickAction
              href="/bible"
              label="Read the Bible"
              about="World English Bible, with search."
              block="scripture"
            />
          </nav>
          <RecentStudies />
          <footer className="mt-4 border-t border-line pt-5 text-sm text-muted">
            <ApiStatus />
          </footer>
        </main>
      )}
    </RequireAuth>
  );
}

/** A place to go, with the kind of item it starts from. */
function QuickAction({
  href,
  label,
  about,
  block,
}: {
  href: string;
  label: string;
  about: string;
  block: StudyNodeType;
}) {
  return (
    <Link
      href={href}
      aria-label={label}
      className="card flex min-w-0 items-center gap-4 px-4 py-3 text-ink no-underline transition-colors hover:border-accent"
    >
      <StillBlock type={block} className="w-20" />
      <span className="flex min-w-0 flex-1 flex-col break-words">
        <span className="font-display text-[18px] font-bold">{label}</span>
        <span className="text-muted">{about}</span>
      </span>
    </Link>
  );
}
