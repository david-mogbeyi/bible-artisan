'use client';

import type { StudyNodeType } from '@bible-artisan/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { ApiStatus } from '@/components/api-status';
import { StillBlock } from '@/components/scene/block';
import { RequireAuth } from '@/components/require-auth';
import { ContinueStudying } from '@/components/studies/continue-studying';
import { RecentStudies } from '@/components/studies/recent-studies';
import { signOut } from '@/lib/auth';
import { clearLocalAccountData } from '@/lib/exports';
import { downloadDrafts, entryDrafts, listQueued, type QueuedNoteSave } from '@/lib/offline-queue';

const SIGN_OUT_ERROR = "You're still signed in. Something went wrong signing out. Try again.";

export const SIGN_OUT_UNSYNCED = (count: number) =>
  `${count} offline note ${count === 1 ? "edit hasn't" : "edits haven't"} synced yet. Signing out removes ${count === 1 ? 'it' : 'them'} from this browser, so download ${count === 1 ? 'it' : 'them'} first to keep a copy.`;

/**
 * Home (authorized). New Study starts one (BIB-19); Recent studies and the library link come from
 * BIB-21; Continue studying (the deterministic resume card) is BIB-34's.
 */
export function Home() {
  const router = useRouter();
  const queryClient = useQueryClient();
  // Bumped on every failure so a repeated failure still moves focus to the alert.
  const [errorCount, setErrorCount] = useState(0);
  const errorRef = useRef<HTMLDivElement>(null);

  // Unsynced offline edits found when Sign out was chosen (BIB-36): offered as a download first.
  const [unsynced, setUnsynced] = useState<QueuedNoteSave[] | null>(null);

  const logout = useMutation({
    mutationFn: signOut,
    // Only a confirmed logout counts as signed out: if the request failed, the session may still
    // be live, so the user stays here and is told, rather than being shown a sign-in page.
    onSuccess: async () => {
      // Drop every cached private response, and this browser's private storage and offline
      // queue, before leaving: a shared browser shows the next account nothing (PRD section 27).
      queryClient.clear();
      await clearLocalAccountData();
      router.replace('/sign-in');
    },
    onError: () => setErrorCount((count) => count + 1),
  });

  useEffect(() => {
    if (errorCount > 0) errorRef.current?.focus();
  }, [errorCount]);

  return (
    <RequireAuth>
      {(me) => (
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
          {logout.isError ? (
            <div ref={errorRef} role="alert" tabIndex={-1} className="panel px-3 py-2 text-ink">
              {SIGN_OUT_ERROR}
            </div>
          ) : null}
          <footer className="mt-4 flex flex-col gap-3 border-t border-line pt-5 text-sm text-muted">
            <div className="flex flex-wrap items-center gap-3">
              <p>Signed in as {me.email}</p>
              <button
                type="button"
                onClick={() => {
                  void listQueued(me.id).then((queued) => {
                    if (queued.length > 0) setUnsynced(queued);
                    else logout.mutate();
                  });
                }}
                disabled={logout.isPending}
                className="btn btn-sm"
              >
                {logout.isPending ? 'Signing out…' : 'Sign out'}
              </button>
            </div>
            {unsynced ? (
              <section aria-label="Unsynced edits" className="panel flex flex-col gap-2 p-3">
                <p role="alert">{SIGN_OUT_UNSYNCED(unsynced.length)}</p>
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => downloadDrafts(entryDrafts(unsynced))}
                    className="text-link underline"
                  >
                    Download unsynced drafts
                  </button>
                  <button
                    type="button"
                    onClick={() => logout.mutate()}
                    disabled={logout.isPending}
                    className="text-link underline"
                  >
                    Sign out anyway
                  </button>
                  <button
                    type="button"
                    onClick={() => setUnsynced(null)}
                    className="text-link underline"
                  >
                    Stay signed in
                  </button>
                </div>
              </section>
            ) : null}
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
