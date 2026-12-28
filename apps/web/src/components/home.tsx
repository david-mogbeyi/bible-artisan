'use client';

import type { StudyNodeType } from '@bible-artisan/contracts';
import { BookOpen, Plus } from 'lucide-react';
import Link from 'next/link';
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
          <Welcome />
          <ContinueStudying />
          <RecentStudies />
        </main>
      )}
    </RequireAuth>
  );
}

/** The kinds of item a study moves through, standing either side of the greeting on a wide screen. */
const AROUND: { type: StudyNodeType; place: string }[] = [
  { type: 'question', place: 'left-[1%] top-8 w-36' },
  { type: 'scripture', place: 'left-[17%] bottom-0 w-32' },
  { type: 'thought', place: 'right-[17%] top-3 w-32' },
  { type: 'conclusion', place: 'right-[1%] bottom-1 w-36' },
];

function Welcome() {
  return (
    <header className="welcome relative flex flex-col items-center justify-center gap-5 py-10 text-center md:min-h-72">
      <div aria-hidden="true" className="welcome-ground absolute inset-0 max-md:hidden">
        {AROUND.map(({ type, place }) => (
          <StillBlock key={type} type={type} className={`absolute ${place}`} />
        ))}
      </div>
      <div className="relative">
        <h1 className="!text-[clamp(1.75rem,3vw,2.25rem)] !tracking-[-0.03em]">Welcome back</h1>
        <p className="mt-2 text-[15px] text-balance text-muted">
          Pick up your study exactly where you left it.
        </p>
      </div>
      <nav aria-label="Quick actions" className="relative flex flex-wrap justify-center gap-2">
        <Link href="/studies/new" className="btn no-underline">
          <Plus aria-hidden="true" className="size-4" />
          New study
        </Link>
        <Link href="/bible" className="btn no-underline">
          <BookOpen aria-hidden="true" className="size-4" />
          Read the Bible
        </Link>
      </nav>
    </header>
  );
}
