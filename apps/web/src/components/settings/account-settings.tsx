'use client';

import {
  changeEmailRequestSchema,
  changePasswordRequestSchema,
  confirmEmailRequestSchema,
  type MeResponse,
  passwordResetRequestSchema,
  type SignedInDevice,
  startEmailChangeRequestSchema,
} from '@bible-artisan/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, type Ref, useEffect, useId, useRef, useState } from 'react';
import type { z } from 'zod';
import { ProblemAlert, type ProblemCopy } from '@/components/bible/problem-alert';
import { PasswordField } from '@/components/password-field';
import { ApiError } from '@/lib/api-client';
import {
  changeEmail,
  changePassword,
  confirmEmail,
  fetchSecurity,
  ME_QUERY_KEY,
  resetPassword,
  SECURITY_QUERY_KEY,
  signOutDevices,
  startEmailChange,
  startOtp,
} from '@/lib/auth';
import { dateFormat } from '@/lib/dates';

const same = (text: string): ProblemCopy => ({ notFound: text, refused: text, unavailable: text });
const LOAD_COPY = same("Couldn't load how you sign in.");
const DEVICE_COPY = same("Couldn't sign that device out.");
const DEVICES_COPY = same("Couldn't sign your other devices out.");
const FORM_COPY = same("Couldn't save that change.");

/** Refusals said in fixed copy (the server's message is never shown). */
const REFUSALS: Record<string, string> = {
  INVALID_CREDENTIALS: "That isn't your current password.",
  EMAIL_TAKEN: "There's already an account with that email.",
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

type Open = 'confirm' | 'email' | 'password' | 'forgot' | null;

/**
 * How the account signs in: its email, its password and the devices it is signed in on. One form is
 * open at a time. What changed is said in one status line, which outlives the form it came from.
 */
export function AccountSettings({ me }: { me: MeResponse }) {
  const id = useId();
  const queryClient = useQueryClient();
  const security = useQuery({ queryKey: SECURITY_QUERY_KEY, queryFn: fetchSecurity });
  const [open, setOpen] = useState<Open>(null);
  const [notice, setNotice] = useState('');
  const noticeRef = useRef<HTMLParagraphElement>(null);

  function show(next: Open) {
    setNotice('');
    setOpen(next);
  }
  /** The form is gone, and the focus was in it: it goes to the line that says what happened. */
  function done(message: string) {
    setOpen(null);
    setNotice(message);
    noticeRef.current?.focus();
    void queryClient.invalidateQueries({ queryKey: SECURITY_QUERY_KEY });
  }
  const cancel = () => show(null);

  const unconfirmed = security.data?.emailConfirmed === false;
  const hasPassword = security.data?.hasPassword !== false;

  return (
    <section aria-labelledby={`${id}-heading`} className="card flex flex-col gap-5 p-5">
      <div className="flex flex-col gap-2">
        <h2 id={`${id}-heading`} className="text-xl">
          Account
        </h2>
        {/* Takes no room while empty, but stays there for a screen reader to announce from. */}
        <p ref={noticeRef} role="status" tabIndex={-1} className="empty:sr-only">
          {notice}
        </p>
      </div>

      <Setting
        title="Email"
        value={me.email}
        action={open === 'email' ? null : { label: 'Change email', onClick: () => show('email') }}
      >
        {unconfirmed && open !== 'confirm' && open !== 'email' ? (
          <div className="panel flex flex-wrap items-center justify-between gap-3 px-3 py-2">
            <p>
              <strong>Email not confirmed.</strong> You need it to reset your password or delete
              your account, so check that it&apos;s right.
            </p>
            <button type="button" className="btn btn-sm" onClick={() => show('confirm')}>
              Confirm email
            </button>
          </div>
        ) : null}
        {open === 'confirm' ? (
          <ConfirmEmail
            email={me.email}
            onCancel={cancel}
            onDone={() => done('Your email is confirmed.')}
          />
        ) : null}
        {open === 'email' ? (
          hasPassword ? (
            <ChangeEmail
              onCancel={cancel}
              onDone={(changed) => {
                queryClient.setQueryData(ME_QUERY_KEY, changed);
                done(`Your email is now ${changed.email}.`);
              }}
            />
          ) : (
            <NeedsPassword onChoose={() => show('forgot')} />
          )
        ) : null}
      </Setting>

      <Setting
        title="Password"
        value={
          hasPassword ? 'Changing it signs out your other devices.' : 'You have no password yet.'
        }
        action={
          open === 'password' || open === 'forgot'
            ? null
            : {
                label: hasPassword ? 'Change password' : 'Choose a password',
                onClick: () => show(hasPassword ? 'password' : 'forgot'),
              }
        }
      >
        {open === 'password' ? (
          <ChangePassword
            onCancel={cancel}
            onForgot={() => show('forgot')}
            onDone={() => done('Your password is changed. Your other devices are signed out.')}
          />
        ) : null}
        {open === 'forgot' ? (
          <ForgotPassword
            email={me.email}
            onCancel={cancel}
            onDone={() => done('Your password is saved. Your other devices are signed out.')}
          />
        ) : null}
      </Setting>

      {security.isError ? (
        <ProblemAlert
          error={security.error}
          copy={LOAD_COPY}
          onRetry={() => void security.refetch()}
        />
      ) : null}
      {security.data ? <Devices devices={security.data.devices} onDone={done} /> : null}
    </section>
  );
}

function Setting({
  title,
  value,
  action,
  children,
}: {
  title: string;
  value: string;
  action: { label: string; onClick: () => void } | null;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 border-t border-line pt-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-semibold">{title}</h3>
          <p className="break-words text-muted">{value}</p>
        </div>
        {action ? (
          <button type="button" className="btn btn-sm" onClick={action.onClick}>
            {action.label}
          </button>
        ) : null}
      </div>
      {children}
    </div>
  );
}

/** A form's fields, its error (an alert that takes the focus) and its buttons. */
function SettingForm<T>({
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
        <button type="button" className="btn btn-sm" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** Puts the focus in a form's first field when the form appears. */
function useFirstField(): Ref<HTMLInputElement> {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return ref;
}

function CodeField({
  email,
  value,
  onChange,
}: {
  email: string;
  value: string;
  onChange: (next: string) => void;
}) {
  const id = useId();
  const first = useFirstField();
  return (
    <div className="flex flex-col gap-1.5">
      <p id={`${id}-sent`}>Enter the code sent to {email}.</p>
      <label htmlFor={id} className="font-medium">
        Code
      </label>
      <input
        ref={first}
        id={id}
        name="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        aria-describedby={`${id}-sent`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="w-40 tracking-widest"
      />
    </div>
  );
}

/** Has a code sent to the account's own email, then shows the form that takes it. */
function WithCode({
  email,
  intro,
  onCancel,
  children,
}: {
  email: string;
  intro: string;
  onCancel: () => void;
  children: (challengeId: string) => ReactNode;
}) {
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const start = useMutation({
    mutationFn: () => startOtp(email),
    onSuccess: (started) => setChallengeId(started.challengeId),
  });
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => button.current?.focus(), []);
  const failure = start.isError ? (
    <ProblemAlert
      error={start.error}
      copy={same("Couldn't send a code.")}
      onRetry={() => start.mutate()}
    />
  ) : null;
  const send = (words: string, className: string, ref?: Ref<HTMLButtonElement>) => (
    <button
      ref={ref}
      type="button"
      aria-disabled={start.isPending ? true : undefined}
      onClick={() => {
        if (!start.isPending) start.mutate();
      }}
      className={className}
    >
      {start.isPending ? 'Sending…' : words}
    </button>
  );
  if (challengeId) {
    return (
      <div className="flex flex-col gap-3">
        {/* A new code is a new form: the old one's digits are no use. */}
        <div key={challengeId}>{children(challengeId)}</div>
        <div>{send('Send a new code', 'btn btn-sm')}</div>
        {failure}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <p>{intro}</p>
      <div className="flex flex-wrap gap-3">
        {send('Email me a code', 'btn btn-primary btn-sm', button)}
        <button type="button" className="btn btn-sm" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {failure}
    </div>
  );
}

interface FormProps {
  onDone: () => void;
  onCancel: () => void;
}

function ConfirmEmail({ email, onDone, onCancel }: FormProps & { email: string }) {
  const [code, setCode] = useState('');
  return (
    <WithCode email={email} intro={`We'll email a code to ${email}.`} onCancel={onCancel}>
      {(challengeId) => (
        <SettingForm
          label="Confirm email"
          schema={confirmEmailRequestSchema}
          values={{ challengeId, code }}
          send={async (body) => confirmEmail(body)}
          onDone={onDone}
          onCancel={onCancel}
          submit={{ idle: 'Confirm email', busy: 'Confirming…' }}
        >
          <CodeField email={email} value={code} onChange={setCode} />
        </SettingForm>
      )}
    </WithCode>
  );
}

/** The new email and the password, then the code sent to the new email. */
function ChangeEmail({
  onDone,
  onCancel,
}: {
  onDone: (changed: MeResponse) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const first = useFirstField();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState<{ challengeId: string; email: string } | null>(null);

  if (sent) {
    return (
      <SettingForm
        key="code"
        label="Change email"
        schema={changeEmailRequestSchema}
        values={{ challengeId: sent.challengeId, code, password }}
        send={async (body) => onDone(await changeEmail(body))}
        onCancel={onCancel}
        submit={{ idle: 'Change email', busy: 'Changing…' }}
      >
        <CodeField email={sent.email} value={code} onChange={setCode} />
      </SettingForm>
    );
  }
  return (
    <SettingForm
      key="email"
      label="Change email"
      schema={startEmailChangeRequestSchema}
      values={{ email, password }}
      send={async (body) => {
        const { challengeId } = await startEmailChange(body);
        setSent({ challengeId, email: body.email });
      }}
      onCancel={onCancel}
      submit={{ idle: 'Email me a code', busy: 'Sending…' }}
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className="font-medium">
          New email address
        </label>
        <input
          ref={first}
          id={id}
          type="email"
          name="email"
          autoComplete="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          className="w-full"
        />
      </div>
      <PasswordField
        isNew={false}
        label="Current password"
        value={password}
        onChange={setPassword}
      />
    </SettingForm>
  );
}

function NeedsPassword({ onChoose }: { onChoose: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <p>Choose a password first. Changing your email asks for it.</p>
      <button type="button" className="btn btn-sm" onClick={onChoose}>
        Choose a password
      </button>
    </div>
  );
}

function ChangePassword({ onDone, onCancel, onForgot }: FormProps & { onForgot: () => void }) {
  const first = useFirstField();
  const [currentPassword, setCurrent] = useState('');
  const [newPassword, setNew] = useState('');
  return (
    <SettingForm
      label="Change password"
      schema={changePasswordRequestSchema}
      values={{ currentPassword, newPassword }}
      send={async (body) => changePassword(body)}
      onDone={onDone}
      onCancel={onCancel}
      submit={{ idle: 'Change password', busy: 'Changing…' }}
    >
      <PasswordField
        inputRef={first}
        isNew={false}
        label="Current password"
        value={currentPassword}
        onChange={setCurrent}
      />
      <PasswordField isNew label="New password" value={newPassword} onChange={setNew} />
      <button
        type="button"
        onClick={onForgot}
        className="min-h-8 self-start rounded text-link underline"
      >
        Forgot your current password?
      </button>
    </SettingForm>
  );
}

function ForgotPassword({ email, onDone, onCancel }: FormProps & { email: string }) {
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  return (
    <WithCode
      email={email}
      intro={`We'll email a code to ${email}, to choose a new password with.`}
      onCancel={onCancel}
    >
      {(challengeId) => (
        <SettingForm
          label="Choose a new password"
          schema={passwordResetRequestSchema}
          values={{ challengeId, code, password }}
          send={async (body) => {
            await resetPassword(body.challengeId, body.code, body.password);
          }}
          onDone={onDone}
          onCancel={onCancel}
          submit={{ idle: 'Save password', busy: 'Saving…' }}
        >
          <CodeField email={email} value={code} onChange={setCode} />
          <PasswordField isNew label="New password" value={password} onChange={setPassword} />
        </SettingForm>
      )}
    </WithCode>
  );
}

const timeFormat = dateFormat({ dateStyle: 'medium', timeStyle: 'short' });

function Devices({
  devices,
  onDone,
}: {
  devices: SignedInDevice[];
  onDone: (message: string) => void;
}) {
  const one = useMutation({
    mutationFn: (device: SignedInDevice) => signOutDevices(device.id),
    onSuccess: (_, device) => onDone(`${nameOf(device)} is signed out.`),
  });
  const others = useMutation({
    mutationFn: () => signOutDevices(),
    onSuccess: () => onDone('Your other devices are signed out.'),
  });
  const busy = one.isPending || others.isPending;

  return (
    <div className="flex flex-col gap-3 border-t border-line pt-4">
      <h3 className="text-base font-semibold">Signed-in devices</h3>
      <ul className="flex flex-col gap-3">
        {devices.map((device) => (
          <li key={device.id} className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p>{nameOf(device)}</p>
              <p className="text-sm text-muted">
                {device.current
                  ? 'This device'
                  : `Last used ${timeFormat.format(new Date(device.lastSeenAt))}`}
              </p>
            </div>
            {device.current ? null : (
              <button
                type="button"
                aria-label={`Sign out ${nameOf(device)}, last used ${timeFormat.format(new Date(device.lastSeenAt))}`}
                aria-disabled={busy ? true : undefined}
                onClick={() => {
                  if (!busy) one.mutate(device);
                }}
                className="btn btn-sm"
              >
                Sign out
              </button>
            )}
          </li>
        ))}
      </ul>
      {devices.length > 1 ? (
        <div>
          <button
            type="button"
            aria-disabled={busy ? true : undefined}
            onClick={() => {
              if (!busy) others.mutate();
            }}
            className="btn btn-sm"
          >
            Sign out all other devices
          </button>
        </div>
      ) : null}
      {one.isError ? <ProblemAlert error={one.error} copy={DEVICE_COPY} /> : null}
      {others.isError ? <ProblemAlert error={others.error} copy={DEVICES_COPY} /> : null}
    </div>
  );
}

const nameOf = (device: SignedInDevice): string => device.label ?? 'Unknown device';
