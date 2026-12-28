'use client';

import { useMutation } from '@tanstack/react-query';
import { type ReactNode, type Ref, useEffect, useRef, useState } from 'react';
import type { z } from 'zod';
import { ProblemAlert, type ProblemCopy } from '@/components/bible/problem-alert';
import { ApiError } from '@/lib/api-client';

export const same = (text: string): ProblemCopy => ({
  notFound: text,
  refused: text,
  unavailable: text,
});
const FORM_COPY = same("Couldn't save that change.");

/** Refusals said in fixed copy (the server's message is never shown). */
const REFUSALS: Record<string, string> = {
  INVALID_CREDENTIALS: "That isn't your current password.",
  EMAIL_TAKEN: "There's already an account with that email.",
  TWO_STEP_INVALID:
    "That code isn't right, or was already used. Wait for the app to show a new one, then try again.",
  TWO_STEP_ALREADY_ON:
    'Two-step sign-in is already on. Cancel, then choose “Change two-step sign-in” to get new recovery codes.',
  TWO_STEP_NOT_STARTED: 'This setup is out of date. Cancel, then start again.',
  EMAIL_NOT_CONFIRMED: 'Confirm your email first.',
  OTP_INVALID: "That code isn't right. Check the latest email and try again.",
  OTP_EXPIRED: 'That code has expired or was already used. Send a new code.',
  OTP_ATTEMPTS_EXHAUSTED: 'Too many attempts for this code. Send a new code.',
};

function refusal(error: unknown): string | undefined {
  if (!(error instanceof ApiError)) return undefined;
  if (error.code === 'RATE_LIMITED') {
    const minutes = Math.ceil((error.retryAfterSeconds ?? 60) / 60);
    return `Too many tries. Wait ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}, then try again.`;
  }
  return REFUSALS[error.code ?? ''];
}

export function Setting({
  title,
  value,
  action,
  children,
}: {
  title: string;
  value: string;
  action: { label: string; onClick: () => void; disabled?: boolean } | null;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 border-t border-line pt-5 first-of-type:border-t-0 first-of-type:pt-0">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-semibold">{title}</h3>
          <p className="break-words text-muted">{value}</p>
        </div>
        {action ? (
          <button
            type="button"
            className="btn btn-sm"
            aria-disabled={action.disabled ? true : undefined}
            onClick={() => {
              if (!action.disabled) action.onClick();
            }}
          >
            {action.label}
          </button>
        ) : null}
      </div>
      {children}
    </div>
  );
}

/** A form's fields, its error (an alert that takes the focus) and its buttons. */
export function SettingForm<T>({
  label,
  schema,
  values,
  send,
  onDone,
  onCancel,
  submit,
  children,
}: {
  label: string;
  schema: z.ZodType<T>;
  /** What is typed so far; checked with the schema the API uses before it is sent. */
  values: unknown;
  send: (body: T) => Promise<void>;
  onDone?: () => void;
  onCancel: () => void;
  submit: { idle: string; busy: string };
  children: ReactNode;
}) {
  const [invalid, setInvalid] = useState<string | null>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const sending = useMutation({ mutationFn: send, onSuccess: () => onDone?.() });
  const message = invalid ?? (sending.isError ? refusal(sending.error) : undefined);

  // Every refusal moves the focus, a second identical one too.
  useEffect(() => {
    if (message) errorRef.current?.focus();
  }, [message, sending.failureCount, sending.submittedAt]);

  return (
    <form
      aria-label={label}
      noValidate
      className="flex max-w-[26rem] flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (sending.isPending) return;
        const checked = schema.safeParse(values);
        if (checked.success) {
          setInvalid(null);
          sending.mutate(checked.data);
        } else setInvalid(`${checked.error.issues[0]?.message ?? 'Check what you entered'}.`);
      }}
    >
      {message ? (
        <p ref={errorRef} role="alert" tabIndex={-1} className="panel px-3 py-2 text-ink">
          {message}
        </p>
      ) : sending.isError ? (
        <ProblemAlert error={sending.error} copy={FORM_COPY} />
      ) : null}
      {children}
      <div className="flex flex-wrap gap-3">
        <button
          type="submit"
          aria-disabled={sending.isPending ? true : undefined}
          className="btn btn-primary btn-sm"
        >
          {sending.isPending ? submit.busy : submit.idle}
        </button>
        <button
          type="button"
          // What was sent may be done already, and its answer is still needed.
          aria-disabled={sending.isPending ? true : undefined}
          className="btn btn-sm"
          onClick={() => {
            if (!sending.isPending) onCancel();
          }}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

/** Puts the focus in a form's first field when the form appears. */
export function useFirstField(): Ref<HTMLInputElement> {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return ref;
}
