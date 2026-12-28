'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LogOut } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { signOut } from '@/lib/auth';
import { clearLocalAccountData } from '@/lib/exports';
import { downloadDrafts, entryDrafts, listQueued, type QueuedNoteSave } from '@/lib/offline-queue';
import { hasUnsavedWork } from '@/lib/save-status';

export const SIGN_OUT_COPY = {
  busy: 'Signing out…',
  failedTitle: "You're still signed in",
  failed: 'Something went wrong signing out. Try again.',
  unsaved:
    "Something on this page hasn't been saved yet. Signing out now loses it. Stay to save it first.",
  unsynced: (count: number) =>
    `${count} offline note ${count === 1 ? "edit hasn't" : "edits haven't"} synced yet. Signing out removes ${count === 1 ? 'it' : 'them'} from this browser, so download ${count === 1 ? 'it' : 'them'} first to keep a copy.`,
} as const;

/** Where signing out is: on its way, or stopped by work that would be lost or a failed request. */
type Step =
  | { kind: 'busy' }
  | { kind: 'ask'; unsaved: boolean; queued: QueuedNoteSave[] }
  | { kind: 'failed' };

/**
 * Sign out, on the spine and in the phone's menu, so from any page. It asks first only when work
 * would be lost: something on the page not saved yet, or offline note edits still waiting (BIB-36),
 * which can be downloaded. A dialog holds the page from the click until the answer: nothing can be
 * typed that the check has not seen, and nothing can close the menu this is in before a failure shows.
 */
export function SignOut({ accountId }: { accountId: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const button = useRef<HTMLButtonElement>(null);
  const [step, setStep] = useState<Step | null>(null);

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
    onError: () => setStep({ kind: 'failed' }),
  });

  async function start() {
    setStep({ kind: 'busy' });
    const queued = await listQueued(accountId);
    const unsaved = hasUnsavedWork();
    if (unsaved || queued.length > 0) setStep({ kind: 'ask', unsaved, queued });
    else logout.mutate();
  }

  function close() {
    // Gone before the focus moves: nothing behind an open modal dialog can take it.
    flushSync(() => setStep(null));
    button.current?.focus();
  }

  return (
    <>
      <button
        type="button"
        ref={button}
        onClick={() => void start()}
        className="place w-full cursor-pointer text-left"
      >
        <LogOut aria-hidden="true" className="size-5 shrink-0" />
        Sign out
      </button>
      {step ? (
        <SignOutDialog
          // A new dialog for each step, so it is announced and its first button has the focus.
          key={step.kind}
          step={step}
          onStay={close}
          onRetry={() => void start()}
          onSignOut={() => {
            setStep({ kind: 'busy' });
            logout.mutate();
          }}
        />
      ) : null}
    </>
  );
}

const DIALOG =
  'm-auto max-w-md rounded-card border border-line bg-surface p-6 text-ink shadow-popover backdrop:bg-binding/50';

/** Outside the spine, whose colours it does not share. The way that loses nothing has the focus. */
function SignOutDialog({
  step,
  onStay,
  onRetry,
  onSignOut,
}: {
  step: Step;
  onStay: () => void;
  onRetry: () => void;
  onSignOut: () => void;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const stay = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    dialog.current?.showModal();
    stay.current?.focus();
  }, []);
  if (step.kind === 'busy') {
    return createPortal(
      <dialog
        ref={dialog}
        aria-labelledby={`${id}-title`}
        onKeyDown={(event) => {
          if (event.key === 'Escape') event.preventDefault();
        }}
        onCancel={(event) => event.preventDefault()}
        className={`dialog-late ${DIALOG}`}
      >
        <p id={`${id}-title`}>{SIGN_OUT_COPY.busy}</p>
      </dialog>,
      document.body,
    );
  }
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
      className={DIALOG}
    >
      <h2 id={`${id}-title`} className="text-xl">
        {step.kind === 'failed' ? SIGN_OUT_COPY.failedTitle : 'Sign out?'}
      </h2>
      <div id={`${id}-text`} className="mt-2 flex flex-col gap-2">
        {step.kind === 'failed' ? <p>{SIGN_OUT_COPY.failed}</p> : null}
        {step.kind === 'ask' && step.unsaved ? <p>{SIGN_OUT_COPY.unsaved}</p> : null}
        {step.kind === 'ask' && step.queued.length > 0 ? (
          <p>{SIGN_OUT_COPY.unsynced(step.queued.length)}</p>
        ) : null}
      </div>
      <div className="mt-5 flex flex-wrap gap-2">
        <button type="button" ref={stay} onClick={onStay} className="btn">
          Stay signed in
        </button>
        {step.kind === 'ask' && step.queued.length > 0 ? (
          <button
            type="button"
            onClick={() => downloadDrafts(entryDrafts(step.queued))}
            className="btn"
          >
            Download unsynced drafts
          </button>
        ) : null}
        <button
          type="button"
          onClick={step.kind === 'failed' ? onRetry : onSignOut}
          className={`btn ${step.kind === 'failed' ? 'btn-primary' : 'btn-danger'}`}
        >
          {step.kind === 'failed' ? 'Try again' : 'Sign out anyway'}
        </button>
      </div>
    </dialog>,
    document.body,
  );
}
