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
import { ProblemAlert } from '@/components/bible/problem-alert';
import { PasswordField } from '@/components/password-field';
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
import { CLAUDE_QUERY_KEY } from '@/lib/drafts';
import { GoogleSetting, useGoogleResult } from './google-setting';
import { same, Setting, SettingForm, useFirstField } from './setting-form';
import { TwoStepSetting } from './two-step-setting';

const LOAD_COPY = same("Couldn't load how you sign in.");
const DEVICE_COPY = same("Couldn't sign that device out.");
const DEVICES_COPY = same("Couldn't sign your other devices out.");

type Open = 'confirm' | 'email' | 'password' | 'forgot' | 'two-step' | 'google' | null;

/**
 * How the account signs in: its email, its password and the devices it is signed in on. One form is
 * open at a time. What changed is said in one status line, which outlives the form it came from.
 */
export function AccountSettings({ me }: { me: MeResponse }) {
  const id = useId();
  const queryClient = useQueryClient();
  const security = useQuery({ queryKey: SECURITY_QUERY_KEY, queryFn: fetchSecurity });
  const [open, setOpen] = useState<Open>(null);
  /** Recovery codes are on their way or on the page: nothing here may close them. */
  const [held, setHeld] = useState(false);
  const googleResult = useGoogleResult();
  const [notice, setNotice] = useState(googleResult);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  // Back from Google: start where it says what came of it.
  useEffect(() => {
    if (googleResult) noticeRef.current?.focus();
  }, [googleResult]);

  function show(next: Open) {
    setNotice('');
    setOpen(next);
  }
  /** The form is gone, and the focus was in it: it goes to the line that says what happened. */
  function done(message: string) {
    setOpen(null);
    setHeld(false);
    setNotice(message);
    noticeRef.current?.focus();
    void queryClient.invalidateQueries({ queryKey: SECURITY_QUERY_KEY });
    // What signs the other devices out disconnects Claude too.
    void queryClient.invalidateQueries({ queryKey: CLAUDE_QUERY_KEY });
  }
  const cancel = () => show(null);

  const unconfirmed = security.data?.emailConfirmed === false;
  const hasPassword = security.data?.hasPassword !== false;

  return (
    <section aria-labelledby={`${id}-heading`} className="settings-section">
      <h2 id={`${id}-heading`}>Account</h2>
      <div className="flex w-full flex-col gap-5">
        {/* Takes no room while empty, but stays there for a screen reader to announce from. */}
        <p ref={noticeRef} role="status" tabIndex={-1} className="empty:sr-only">
          {notice}
        </p>

        <Setting
          title="Email"
          value={me.email}
          action={
            open === 'email'
              ? null
              : { label: 'Change email', onClick: () => show('email'), disabled: held }
          }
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
                  disabled: held,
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
              onDone={() =>
                done(
                  hasPassword && security.data?.google.connected
                    ? 'Your password is saved. Your other devices are signed out and Google is disconnected.'
                    : 'Your password is saved. Your other devices are signed out.',
                )
              }
            />
          ) : null}
        </Setting>

        {security.data?.twoStep.available || security.data?.twoStep.enabled ? (
          <TwoStepSetting
            status={security.data.twoStep}
            hasPassword={hasPassword}
            emailConfirmed={!unconfirmed}
            open={open === 'two-step'}
            onOpen={() => show('two-step')}
            onHold={setHeld}
            onCancel={cancel}
            onDone={done}
          />
        ) : null}

        {security.data?.google.available || security.data?.google.connected ? (
          <GoogleSetting
            security={security.data}
            open={open === 'google'}
            disabled={held}
            onOpen={() => show('google')}
            onCancel={cancel}
            onDone={done}
          />
        ) : null}

        {security.isError ? (
          <ProblemAlert
            error={security.error}
            copy={LOAD_COPY}
            onRetry={() => void security.refetch()}
          />
        ) : null}
        {security.data ? <Devices devices={security.data.devices} onDone={done} /> : null}
      </div>
    </section>
  );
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
      <button type="button" onClick={onForgot} className="link min-h-8 self-start">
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
