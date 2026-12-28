'use client';

import {
  type MeResponse,
  passwordResetRequestSchema,
  passwordSignInRequestSchema,
  passwordSignUpRequestSchema,
} from '@bible-artisan/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { GoogleButton, googleProblem, GoogleResetNote } from '@/components/google-button';
import { PasswordField } from '@/components/password-field';
import { StillBlock } from '@/components/scene/block';
import { ApiError } from '@/lib/api-client';
import { createAccount, ME_QUERY_KEY, resetPassword, signIn, startOtp } from '@/lib/auth';
import { safeNext } from '@/lib/safe-next';

const ERROR_COPY: Record<string, string> = {
  INVALID_CREDENTIALS:
    "That email and password don't match. If you used to sign in with an emailed code, choose “Forgot password?” to set a password.",
  EMAIL_TAKEN:
    "There's already an account with that email. Go back to sign in, or choose “Forgot password?” there to set a new password.",
  ACCOUNT_DELETED: 'This account was deleted and can no longer sign in.',
  OTP_INVALID: "That code isn't right. Check the email and try again.",
  OTP_EXPIRED: 'That code has expired or was already used. Request a new code.',
  OTP_ATTEMPTS_EXHAUSTED: 'Too many attempts for this code. Request a new code.',
  TWO_STEP_INVALID:
    "That code isn't right, or was already used. Wait for the app to show a new one, or use a recovery code.",
  RATE_LIMITED: 'Please wait before requesting another code.',
  VALIDATION: 'Check what you entered and try again.',
};
const GENERIC_ERROR = 'Something went wrong. Try again.';

function messageFor(error: unknown): string {
  return (error instanceof ApiError && error.code && ERROR_COPY[error.code]) || GENERIC_ERROR;
}

/** Too many tries: how long to wait and, for a password, the way round it. */
function waitMessage(seconds: number, mode: Mode): string {
  const minutes = Math.ceil(seconds / 60);
  const next =
    mode === 'sign-in' ? 'or choose “Forgot password?” to set a new password' : 'then try again';
  return `Too many tries. Wait ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}, ${next}.`;
}

/** Seconds until `at` (ms epoch), rounded up; 0 once reached. */
function secondsUntil(at: number | null, now: number): number {
  return at === null ? 0 : Math.max(0, Math.ceil((at - now) / 1000));
}

/**
 * `forgot` asks for the email; `reset` takes the code sent to it and the new password. `two-step`
 * comes after the right password, for an account that also wants a code from an authenticator app.
 */
type Mode = 'sign-in' | 'sign-up' | 'forgot' | 'reset' | 'two-step';

const TITLES: Record<Mode, string> = {
  'sign-in': 'Sign in',
  'sign-up': 'Create an account',
  forgot: 'Forgot your password?',
  reset: 'Choose a new password',
  'two-step': 'Enter your code',
};

/**
 * Email and password sign-in (FR-AUTH-001/002; ADR 0001's "email and password sign-in" addendum):
 * sign in, create an account, or choose a new password with an emailed code. Errors are announced
 * in an alert that takes focus; typed input is never cleared by an error. Paste, password managers
 * and one-time-code autofill all work (WCAG 2.2 accessible authentication).
 */
export function SignInForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const ids = { email: useId(), code: useId(), sent: useId() };

  const [mode, setMode] = useState<Mode>('sign-in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [resendAt, setResendAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [error, setError] = useState(() => googleProblem(searchParams.get('problem')));
  // Bumped on every failure so a repeated identical message still moves focus to the alert.
  const [errorCount, setErrorCount] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);

  const errorRef = useRef<HTMLDivElement>(null);
  const firstFieldRef = useRef<HTMLInputElement>(null);
  const shownMode = useRef<Mode>('sign-in');

  const waitSeconds = secondsUntil(resendAt, now);

  useEffect(() => {
    if (resendAt === null || resendAt <= Date.now()) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [resendAt]);

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error, errorCount]);

  // The button that changed the form is gone: start at the new form's first field.
  useEffect(() => {
    if (shownMode.current === mode) return;
    shownMode.current = mode;
    firstFieldRef.current?.focus();
  }, [mode]);

  function show(next: Mode) {
    setMode(next);
    setPassword('');
    setCode('');
    setError(null);
    setNotice(null);
  }

  /** Keeps the password: it is sent again with the code. */
  function askForTwoStepCode(message: string | null) {
    setMode('two-step');
    setCode('');
    setError(null);
    setNotice(message);
  }

  function fail(message: string) {
    setNotice(null);
    setError(message);
    setErrorCount((count) => count + 1);
  }

  const enter = useMutation({
    mutationFn: (): Promise<MeResponse | undefined> => {
      if (mode === 'sign-up') return createAccount(email, password);
      if (mode === 'reset') return resetPassword(challengeId, code, password);
      return signIn(email, password, mode === 'two-step' ? code : undefined);
    },
    onSuccess: (me) => {
      // The new password is saved, but two-step sign-in wants a code before signing in.
      if (!me) return askForTwoStepCode('Your new password is saved.');
      queryClient.setQueryData(ME_QUERY_KEY, me);
      router.replace(safeNext(searchParams.get('next')));
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'TWO_STEP_REQUIRED') {
        askForTwoStepCode(null);
        return;
      }
      fail(
        err instanceof ApiError && err.code === 'RATE_LIMITED'
          ? waitMessage(err.retryAfterSeconds ?? 60, mode)
          : messageFor(err),
      );
    },
  });

  const send = useMutation({
    mutationFn: () => startOtp(email),
    onSuccess: (result) => {
      setChallengeId(result.challengeId);
      setResendAt(Date.parse(result.resendAvailableAt));
      setNow(Date.now());
      if (mode === 'reset') {
        setCode('');
        setError(null);
        setNotice('A new code was sent.');
        firstFieldRef.current?.focus();
      } else {
        show('reset');
      }
    },
    onError: (err) => {
      if (err instanceof ApiError && err.retryAfterSeconds) {
        setResendAt(Date.now() + err.retryAfterSeconds * 1000);
        setNow(Date.now());
      }
      fail(messageFor(err));
    },
  });

  // While a request is out the email and the form stay put: its answer is about what was sent.
  const busy = enter.isPending || send.isPending;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (mode === 'forgot') {
      if (waitSeconds === 0) send.mutate();
      return;
    }
    // The API checks the same schemas; asking here first says exactly what to change.
    const checked =
      mode === 'sign-up'
        ? passwordSignUpRequestSchema.safeParse({ email, password })
        : mode === 'reset'
          ? passwordResetRequestSchema.safeParse({ challengeId, code, password })
          : passwordSignInRequestSchema.safeParse({
              email,
              password,
              code: mode === 'two-step' ? code : undefined,
            });
    if (checked.success) enter.mutate();
    else fail(`${checked.error.issues[0]?.message ?? ERROR_COPY.VALIDATION}.`);
  }

  function onEmailChange(next: string) {
    setEmail(next);
    // The wait before another code is per email: a different one can be sent to right away.
    setResendAt(null);
  }

  const countdown =
    waitSeconds > 0 ? (
      <p className="text-sm text-muted">You can request a new code in {waitSeconds} s.</p>
    ) : null;

  return (
    <main className="mx-auto grid min-h-dvh w-full max-w-[72rem] content-center items-center gap-6 p-4 sm:p-8 lg:grid-cols-[minmax(0,25rem)_minmax(0,1fr)] lg:gap-10">
      <div className="card flex flex-col gap-5 p-5 sm:p-7">
        <p className="flex items-center gap-2 font-display text-[18px] font-bold tracking-tight">
          {/* eslint-disable-next-line @next/next/no-img-element -- a small local picture */}
          <img src="/scene/cairn.webp" alt="" width={36} height={36} className="-my-1" />
          Bible Artisan
        </p>
        <h1 className="text-[clamp(1.5rem,2.4vw,1.875rem)]">{TITLES[mode]}</h1>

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

        {/* One form per mode, so a password manager never fills one from another. */}
        <form key={mode} onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
          {mode === 'forgot' ? (
            <p>We&apos;ll email you a code to choose a new password with.</p>
          ) : null}
          {mode === 'two-step' ? (
            <div className="flex flex-col gap-1.5">
              <label htmlFor={ids.code} className="font-medium">
                Code
              </label>
              <input
                ref={firstFieldRef}
                id={ids.code}
                name="code"
                autoComplete="one-time-code"
                autoCapitalize="none"
                spellCheck={false}
                aria-describedby={ids.sent}
                required
                value={code}
                onChange={(event) => setCode(event.target.value)}
                className="tracking-widest"
              />
              <p id={ids.sent} className="text-sm text-muted">
                Open your authenticator app for the 6 digits. If you don&apos;t have it, enter one
                of your recovery codes.
              </p>
            </div>
          ) : mode === 'reset' ? (
            <>
              <p id={ids.sent}>Enter the code sent to {email}.</p>
              {/* Tells a password manager whose new password this is. */}
              <input
                type="email"
                name="email"
                autoComplete="username"
                value={email}
                readOnly
                hidden
              />
              <div className="flex flex-col gap-1.5">
                <label htmlFor={ids.code} className="font-medium">
                  Code
                </label>
                <input
                  ref={firstFieldRef}
                  id={ids.code}
                  name="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  aria-describedby={ids.sent}
                  required
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  className="tracking-widest"
                />
              </div>
            </>
          ) : (
            <div className="flex flex-col gap-1.5">
              <label htmlFor={ids.email} className="font-medium">
                Email address
              </label>
              <input
                ref={firstFieldRef}
                id={ids.email}
                type="email"
                name="email"
                autoComplete="username"
                required
                readOnly={busy}
                value={email}
                onChange={(event) => onEmailChange(event.target.value)}
                className="w-full"
              />
            </div>
          )}
          {mode === 'forgot' || mode === 'two-step' ? null : (
            <PasswordField
              isNew={mode !== 'sign-in'}
              label={mode === 'reset' ? 'New password' : 'Password'}
              value={password}
              onChange={setPassword}
            />
          )}

          {mode === 'reset' ? <GoogleResetNote /> : null}
          {mode === 'forgot' ? countdown : null}
          <button
            type="submit"
            disabled={busy || (mode === 'forgot' && waitSeconds > 0)}
            className="btn btn-primary"
          >
            {mode === 'forgot'
              ? send.isPending
                ? 'Sending…'
                : 'Email me a code'
              : enter.isPending
                ? mode === 'sign-up'
                  ? 'Creating your account…'
                  : 'Signing in…'
                : mode === 'sign-up'
                  ? 'Create account'
                  : mode === 'reset'
                    ? 'Save password and sign in'
                    : 'Sign in'}
          </button>
        </form>

        {mode === 'reset' ? (
          <div className="flex flex-col gap-3">
            {countdown}
            <div className="flex flex-wrap gap-x-5 gap-y-3">
              <button
                type="button"
                onClick={() => send.mutate()}
                disabled={busy || waitSeconds > 0}
                className="btn"
              >
                Send a new code
              </button>
              <FormLink disabled={busy} onClick={() => show('forgot')}>
                Use a different email
              </FormLink>
            </div>
          </div>
        ) : null}
        {mode === 'sign-in' ? (
          <div className="flex flex-wrap justify-between gap-x-5 gap-y-2">
            <FormLink disabled={busy} onClick={() => show('sign-up')}>
              Create an account
            </FormLink>
            <FormLink disabled={busy} onClick={() => show('forgot')}>
              Forgot password?
            </FormLink>
          </div>
        ) : (
          <div>
            <FormLink disabled={busy} onClick={() => show('sign-in')}>
              Back to sign in
            </FormLink>
          </div>
        )}
        {mode === 'sign-in' || mode === 'sign-up' ? (
          <GoogleButton next={safeNext(searchParams.get('next'))} />
        ) : null}
        {mode === 'sign-in' || mode === 'sign-up' ? (
          <p className="text-sm text-muted">
            Your studies stay private.{' '}
            <Link href="/privacy" className="text-link underline">
              About and privacy
            </Link>
          </p>
        ) : null}
      </div>
      <StudyIllustration />
    </main>
  );
}

function FormLink({
  disabled,
  onClick,
  children,
}: {
  disabled: boolean;
  onClick: () => void;
  children: string;
}) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className="link min-h-8">
      {children}
    </button>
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
