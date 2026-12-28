'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { StillBlock } from '@/components/scene/block';
import { ApiError } from '@/lib/api-client';
import { ME_QUERY_KEY, startOtp, verifyOtp } from '@/lib/auth';
import { safeNext } from '@/lib/safe-next';

const ERROR_COPY: Record<string, string> = {
  OTP_INVALID: "That code isn't right. Check the email and try again.",
  OTP_EXPIRED: 'That code has expired or was already used. Request a new code.',
  OTP_ATTEMPTS_EXHAUSTED: 'Too many attempts for this code. Request a new code.',
  RATE_LIMITED: 'Please wait before requesting another code.',
  VALIDATION: 'Check what you entered and try again.',
};
const GENERIC_ERROR = 'Something went wrong. Try again.';

function messageFor(error: unknown): string {
  return (error instanceof ApiError && error.code && ERROR_COPY[error.code]) || GENERIC_ERROR;
}

/** Seconds until `at` (ms epoch), rounded up; 0 once reached. */
function secondsUntil(at: number | null, now: number): number {
  return at === null ? 0 : Math.max(0, Math.ceil((at - now) / 1000));
}

/**
 * Email OTP sign-in (FR-AUTH-001/002, PRD §11/§29). Two steps: email, then the 6-digit code.
 * Errors are announced in an alert that takes focus; typed input is never cleared by an error.
 * Paste and one-time-code autofill are allowed (WCAG 2.2 accessible authentication).
 */
export function SignInForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const ids = { email: useId(), code: useId(), hint: useId() };

  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [resendAt, setResendAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  // Bumped on every failure so a repeated identical message still moves focus to the alert.
  const [errorCount, setErrorCount] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);

  const errorRef = useRef<HTMLDivElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  const waitSeconds = secondsUntil(resendAt, now);

  useEffect(() => {
    if (resendAt === null || resendAt <= Date.now()) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [resendAt]);

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error, errorCount]);

  useEffect(() => {
    if (step === 'code') codeRef.current?.focus();
  }, [step]);

  const send = useMutation({
    mutationFn: () => startOtp(email),
    onSuccess: (result) => {
      setChallengeId(result.challengeId);
      setResendAt(Date.parse(result.resendAvailableAt));
      setNow(Date.now());
      setError(null);
      if (step === 'code') {
        setCode('');
        setNotice('A new code was sent.');
        codeRef.current?.focus();
      } else {
        setStep('code');
      }
    },
    onError: (err) => {
      setNotice(null);
      if (err instanceof ApiError && err.retryAfterSeconds) {
        setResendAt(Date.now() + err.retryAfterSeconds * 1000);
        setNow(Date.now());
      }
      setError(messageFor(err));
      setErrorCount((count) => count + 1);
    },
  });

  const verify = useMutation({
    mutationFn: () => verifyOtp(challengeId ?? '', code),
    onSuccess: (me) => {
      queryClient.setQueryData(ME_QUERY_KEY, me);
      router.replace(safeNext(searchParams.get('next')));
    },
    onError: (err) => {
      setNotice(null);
      setError(messageFor(err));
      setErrorCount((count) => count + 1);
    },
  });

  function onSubmitEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (waitSeconds > 0) return;
    send.mutate();
  }

  function onSubmitCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    verify.mutate();
  }

  function changeEmail() {
    setStep('email');
    setCode('');
    setChallengeId(null);
    // The resend window is per email; a different address may be sent to right away.
    setResendAt(null);
    setError(null);
    setNotice(null);
  }

  const countdown =
    waitSeconds > 0 ? (
      <p className="text-sm text-muted">You can request a new code in {waitSeconds} s.</p>
    ) : null;

  return (
    <main className="mx-auto grid min-h-dvh w-full max-w-[72rem] content-center items-center gap-6 p-4 sm:p-8 lg:grid-cols-[minmax(0,25rem)_minmax(0,1fr)] lg:gap-10">
      <div className="card flex flex-col gap-5 p-5 sm:p-7">
        <p className="flex items-center gap-2 text-[17px] font-extrabold tracking-tight">
          {/* eslint-disable-next-line @next/next/no-img-element -- a small local picture */}
          <img src="/scene/cairn.webp" alt="" width={36} height={36} className="-my-1" />
          Bible Artisan
        </p>
        <h1 className="text-[clamp(1.5rem,2.4vw,1.875rem)]">Sign in</h1>

        {error ? (
          <div ref={errorRef} role="alert" tabIndex={-1} className="panel px-3 py-2 text-ink">
            {error}
          </div>
        ) : null}
        {notice ? (
          <p role="status" className="text-sm text-muted">
            {notice}
          </p>
        ) : null}

        {step === 'email' ? (
          <form onSubmit={onSubmitEmail} className="flex flex-col gap-3" noValidate>
            <label htmlFor={ids.email} className="font-medium">
              Email address
            </label>
            <input
              id={ids.email}
              type="email"
              name="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full"
            />
            {countdown}
            <button
              type="submit"
              disabled={send.isPending || waitSeconds > 0}
              className="btn btn-primary"
            >
              {send.isPending ? 'Sending…' : 'Send code'}
            </button>
          </form>
        ) : (
          <form onSubmit={onSubmitCode} className="flex flex-col gap-3" noValidate>
            <p id={ids.hint}>Enter the 6-digit code sent to {email}.</p>
            <label htmlFor={ids.code} className="font-medium">
              Sign-in code
            </label>
            <input
              ref={codeRef}
              id={ids.code}
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              aria-describedby={ids.hint}
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="tracking-widest"
            />
            <button type="submit" disabled={verify.isPending} className="btn btn-primary">
              {verify.isPending ? 'Signing in…' : 'Sign in'}
            </button>
            {countdown}
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => send.mutate()}
                disabled={send.isPending || waitSeconds > 0}
                className="btn"
              >
                Send a new code
              </button>
              <button
                type="button"
                onClick={changeEmail}
                className="rounded px-4 py-2 text-link underline"
              >
                Use a different email
              </button>
            </div>
          </form>
        )}
      </div>
      <StudyIllustration />
    </main>
  );
}

const STEPS = [
  ['scripture', 'Read a passage'],
  ['question', 'Ask a question'],
  ['conclusion', 'Keep what you find'],
] as const;

/** How a study goes, in the pictures the reader will meet inside. */
function StudyIllustration() {
  return (
    <ol
      aria-label="How a study goes"
      className="scene-stage scene-ground grid grid-cols-3 items-end gap-x-1 px-3 pt-6 pb-8 max-sm:hidden lg:min-h-[30rem] lg:content-center"
    >
      {STEPS.map(([type, words], index) => (
        <li
          key={type}
          className={`flex flex-col items-center gap-1 ${['', 'lg:mb-16', 'lg:mb-32'][index] ?? ''}`}
        >
          <StillBlock type={type} className="w-full max-w-56" />
          <span className="still-label font-bold">{words}</span>
        </li>
      ))}
    </ol>
  );
}
