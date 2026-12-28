'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LogOut } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { signOut } from '@/lib/auth';
import { clearLocalAccountData } from '@/lib/exports';
import { downloadDrafts, entryDrafts, listQueued, type QueuedNoteSave } from '@/lib/offline-queue';
import { hasUnsavedWork } from '@/lib/save-status';

export const SIGN_OUT_COPY = {
  failedTitle: "You're still signed in",
  failed: 'Something went wrong signing out. Try again.',
  unsaved:
    "Something on this page hasn't been saved yet. Signing out now loses it. Stay to save it first.",
  unsynced: (count: number) =>
    `${count} offline note ${count === 1 ? "edit hasn't" : "edits haven't"} synced yet. Signing out removes ${count === 1 ? 'it' : 'them'} from this browser, so download ${count === 1 ? 'it' : 'them'} first to keep a copy.`,
} as const;

/** Why signing out stopped: work that would be lost, or a request that failed. */
type Stop = { kind: 'ask'; unsaved: boolean; queued: QueuedNoteSave[] } | { kind: 'failed' };

/**
 * Sign out, on the spine and in the phone's menu, so from any page. It asks first only when work
 * would be lost: something on the page not saved yet, or offline note edits still waiting (BIB-36),
 * which can be downloaded.
 */
export function SignOut({ accountId }: { accountId: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const button = useRef<HTMLButtonElement>(null);
  const [stop, setStop] = useState<Stop | null>(null);

  const logout = useMutation({
    mutationFn: signOut,
    // Offline it fails at once. Waiting for the connection would sign out, and clear the offline
    // queue, long after the check below, and so without asking about edits made since.
    networkMode: 'always',
    // Only a confirmed logout counts as signed out: if the request failed, the session may still
    // be live, so the user stays here and is told, rather than being shown a sign-in page.
    onSuccess: async () => {
      // Drop every cached private response, and this browser's private storage and offline
      // queue, before leaving: a shared browser shows the next account nothing (PRD section 27).
      queryClient.clear();
      await clearLocalAccountData();
      router.replace('/sign-in');
    },
    onError: () => setStop({ kind: 'failed' }),
  });

  async function start() {
    if (logout.isPending) return;
    const queued = await listQueued(accountId);
    const unsaved = hasUnsavedWork();
    if (unsaved || queued.length > 0) setStop({ kind: 'ask', unsaved, queued });
    else logout.mutate();
  }

  function close() {
    // Gone before the focus moves: nothing behind an open modal dialog can take it.
    flushSync(() => setStop(null));
    button.current?.focus();
  }

  return (
    <>
      <button
        type="button"
        ref={button}
        aria-disabled={logout.isPending ? true : undefined}
        onClick={() => void start()}
        className="place w-full cursor-pointer text-left"
      >
        <LogOut aria-hidden="true" className="size-5 shrink-0" />
        {logout.isPending ? 'Signing out…' : 'Sign out'}
      </button>
      {stop ? (
        <SignOutDialog
          stop={stop}
          onStay={close}
          onSignOut={() => {
            close();
            // Trying again looks again: there may be new edits since the first try.
            if (stop.kind === 'failed') void start();
            else logout.mutate();
          }}
        />
      ) : null}
    </>
  );
}

/** Outside the spine, whose colours it does not share. The way that loses nothing has the focus. */
function SignOutDialog({
  stop,
  onStay,
  onSignOut,
}: {
  stop: Stop;
  onStay: () => void;
  onSignOut: () => void;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const stay = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
    stay.current?.focus();
  }, []);
  return createPortal(
    <dialog
      ref={dialog}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-text`}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        onStay();
      }}
      onCancel={(event) => {
        event.preventDefault();
        onStay();
      }}
      className="m-auto max-w-md rounded-card border border-line bg-surface p-6 text-ink shadow-popover backdrop:bg-binding/50"
    >
      <h2 id={`${id}-title`} className="text-xl">
        {stop.kind === 'failed' ? SIGN_OUT_COPY.failedTitle : 'Sign out?'}
      </h2>
      <div id={`${id}-text`} className="mt-2 flex flex-col gap-2">
        {stop.kind === 'failed' ? <p>{SIGN_OUT_COPY.failed}</p> : null}
        {stop.kind === 'ask' && stop.unsaved ? <p>{SIGN_OUT_COPY.unsaved}</p> : null}
        {stop.kind === 'ask' && stop.queued.length > 0 ? (
          <p>{SIGN_OUT_COPY.unsynced(stop.queued.length)}</p>
        ) : null}
      </div>
      <div className="mt-5 flex flex-wrap gap-2">
        <button type="button" ref={stay} onClick={onStay} className="btn">
          Stay signed in
        </button>
        {stop.kind === 'ask' && stop.queued.length > 0 ? (
          <button
            type="button"
            onClick={() => downloadDrafts(entryDrafts(stop.queued))}
            className="btn"
          >
            Download unsynced drafts
          </button>
        ) : null}
        <button
          type="button"
          onClick={onSignOut}
          className={`btn ${stop.kind === 'failed' ? 'btn-primary' : 'btn-danger'}`}
        >
          {stop.kind === 'failed' ? 'Try again' : 'Sign out anyway'}
        </button>
      </div>
    </dialog>,
    document.body,
  );
}
