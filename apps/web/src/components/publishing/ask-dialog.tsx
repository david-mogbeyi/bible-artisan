'use client';

import { type ReactNode, useId, useLayoutEffect, useRef } from 'react';

/**
 * Asks before something that reaches other people. Focus starts on Cancel; Cancel and Escape change
 * nothing. The caller gives focus back when it closes.
 */
export function AskDialog({
  title,
  confirm,
  danger = false,
  onConfirm,
  onCancel,
  children,
}: {
  title: string;
  /** The button that goes ahead, in words. */
  confirm: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children: ReactNode;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    dialog.current?.showModal();
    cancel.current?.focus();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-text`}
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
      className="m-auto max-w-md rounded-card border border-line bg-surface p-6 text-ink shadow-popover backdrop:bg-black/40"
    >
      <h2 id={`${id}-title`} className="text-lg">
        {title}
      </h2>
      <div id={`${id}-text`} className="mt-2 flex flex-col gap-2">
        {children}
      </div>
      <div className="mt-5 flex flex-wrap justify-end gap-2.5">
        <button type="button" ref={cancel} onClick={onCancel} className="btn">
          Cancel
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`}
        >
          {confirm}
        </button>
      </div>
    </dialog>
  );
}
