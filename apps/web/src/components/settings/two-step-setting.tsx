'use client';

import {
  enableTwoStepRequestSchema,
  startTwoStepRequestSchema,
  type StartTwoStepResponse,
  twoStepProofRequestSchema,
  type TwoStepStatus,
} from '@bible-artisan/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, type Ref, useEffect, useId, useMemo, useRef, useState } from 'react';
import { encode } from 'uqr';
import { PasswordField } from '@/components/password-field';
import {
  disableTwoStep,
  enableTwoStep,
  renewRecoveryCodes,
  SECURITY_QUERY_KEY,
  startTwoStep,
} from '@/lib/auth';
import { Setting, SettingForm, useFirstField } from './setting-form';

interface Props {
  status: TwoStepStatus;
  hasPassword: boolean;
  emailConfirmed: boolean;
  open: boolean;
  onOpen: () => void;
  onCancel: () => void;
  /** Closes it and says what happened. */
  onDone: (message: string) => void;
}

/** Two-step sign-in: setting up an authenticator app, new recovery codes, and turning it off. */
export function TwoStepSetting({
  status,
  hasPassword,
  emailConfirmed,
  open,
  onOpen,
  onCancel,
  onDone,
}: Props) {
  const left = status.recoveryCodesLeft;
  const value = status.enabled
    ? `On. ${left} recovery ${left === 1 ? 'code' : 'codes'} left.`
    : !emailConfirmed
      ? 'Off. Confirm your email first to use it.'
      : !hasPassword
        ? 'Off. Choose a password first to use it.'
        : 'Off. When on, signing in also takes a code from an app on your phone.';
  const canChange = status.enabled || (emailConfirmed && hasPassword);
  return (
    <Setting
      title="Two-step sign-in"
      value={value}
      action={
        open || !canChange
          ? null
          : {
              label: status.enabled ? 'Change two-step sign-in' : 'Set up two-step sign-in',
              onClick: onOpen,
            }
      }
    >
      {open ? (
        // Turned on while it is open, it goes on showing the recovery codes.
        <Steps startedOn={status.enabled} onCancel={onCancel} onDone={onDone} />
      ) : null}
    </Setting>
  );
}

function Steps({
  startedOn,
  onCancel,
  onDone,
}: {
  startedOn: boolean;
  onCancel: () => void;
  onDone: (message: string) => void;
}) {
  const [wasOn] = useState(startedOn);
  return wasOn ? (
    <Change onCancel={onCancel} onDone={onDone} />
  ) : (
    <SetUp onCancel={onCancel} onDone={onDone} />
  );
}

/** The password, then the app and its first code, then the recovery codes. */
function SetUp({ onCancel, onDone }: { onCancel: () => void; onDone: (m: string) => void }) {
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const queryClient = useQueryClient();
  const [started, setStarted] = useState<StartTwoStepResponse | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const first = useFirstField();

  if (recoveryCodes) {
    return (
      <RecoveryCodes
        codes={recoveryCodes}
        intro="Two-step sign-in is on. Save these recovery codes."
        onSaved={() => onDone('Two-step sign-in is on.')}
      />
    );
  }
  if (started) {
    return (
      <SettingForm
        key="code"
        label="Set up two-step sign-in"
        schema={enableTwoStepRequestSchema}
        values={{ code }}
        send={async (body) => {
          setRecoveryCodes((await enableTwoStep(body)).recoveryCodes);
          // It is on from here, whether or not the codes below get saved.
          void queryClient.invalidateQueries({ queryKey: SECURITY_QUERY_KEY });
        }}
        onCancel={onCancel}
        submit={{ idle: 'Turn on', busy: 'Turning on…' }}
      >
        <p>
          Scan this with an authenticator app, such as Google Authenticator, 1Password or Apple
          Passwords.
        </p>
        <QrCode text={started.uri} />
        <div>
          <p className="text-sm text-muted">Can&apos;t scan it? Type this key into the app:</p>
          <p className="font-mono break-words select-all">
            {started.secret.match(/.{1,4}/g)?.join(' ')}
          </p>
        </div>
        <CodeField
          label="Code"
          help="The 6 digits the app shows now."
          value={code}
          onChange={setCode}
        />
      </SettingForm>
    );
  }
  return (
    <SettingForm
      key="password"
      label="Set up two-step sign-in"
      schema={startTwoStepRequestSchema}
      values={{ password }}
      send={async (body) => setStarted(await startTwoStep(body))}
      onCancel={onCancel}
      submit={{ idle: 'Continue', busy: 'Checking…' }}
    >
      <PasswordField
        inputRef={first}
        isNew={false}
        label="Current password"
        value={password}
        onChange={setPassword}
      />
    </SettingForm>
  );
}

/** With it on: the password and a code, for new recovery codes or to turn it off. */
function Change({ onCancel, onDone }: { onCancel: () => void; onDone: (m: string) => void }) {
  const [what, setWhat] = useState<'codes' | 'off'>('codes');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const first = useFirstField();

  if (recoveryCodes) {
    return (
      <RecoveryCodes
        codes={recoveryCodes}
        intro="Save these new recovery codes. Your old ones no longer work."
        onSaved={() => onDone('Your recovery codes are replaced.')}
      />
    );
  }
  return (
    <SettingForm
      label="Change two-step sign-in"
      schema={twoStepProofRequestSchema}
      values={{ password, code }}
      send={async (body) => {
        if (what === 'codes') setRecoveryCodes((await renewRecoveryCodes(body)).recoveryCodes);
        else {
          await disableTwoStep(body);
          onDone('Two-step sign-in is off.');
        }
      }}
      onCancel={onCancel}
      submit={
        what === 'codes'
          ? { idle: 'Get new recovery codes', busy: 'Getting them…' }
          : { idle: 'Turn off two-step sign-in', busy: 'Turning off…' }
      }
    >
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 font-medium">What to change</legend>
        <Choice checked={what === 'codes'} onChoose={() => setWhat('codes')} inputRef={first}>
          Get new recovery codes
        </Choice>
        <Choice checked={what === 'off'} onChoose={() => setWhat('off')}>
          Turn it off, or set up another phone afterwards
        </Choice>
      </fieldset>
      <PasswordField
        isNew={false}
        label="Current password"
        value={password}
        onChange={setPassword}
      />
      <CodeField
        label="Code"
        help="From your authenticator app, or a recovery code."
        value={code}
        onChange={setCode}
      />
    </SettingForm>
  );
}

function Choice({
  checked,
  onChoose,
  inputRef,
  children,
}: {
  checked: boolean;
  onChoose: () => void;
  inputRef?: Ref<HTMLInputElement>;
  children: ReactNode;
}) {
  return (
    <label className="flex items-center gap-2">
      <input ref={inputRef} type="radio" name="two-step" checked={checked} onChange={onChoose} />
      {children}
    </label>
  );
}

function CodeField({
  label,
  help,
  value,
  onChange,
}: {
  label: string;
  help: string;
  value: string;
  onChange: (next: string) => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      <input
        id={id}
        name="code"
        autoComplete="one-time-code"
        autoCapitalize="none"
        spellCheck={false}
        aria-describedby={`${id}-help`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="w-52 tracking-widest"
      />
      <p id={`${id}-help`} className="text-sm text-muted">
        {help}
      </p>
    </div>
  );
}

/** Shown once: the server keeps only their hashes. */
function RecoveryCodes({
  codes,
  intro,
  onSaved,
}: {
  codes: string[];
  intro: string;
  onSaved: () => void;
}) {
  const [copied, setCopied] = useState('');
  const heading = useRef<HTMLParagraphElement>(null);
  // The form that was here is gone, and the focus was in it.
  useEffect(() => heading.current?.focus(), []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(codes.join('\n'));
      setCopied('Copied.');
    } catch {
      setCopied("Couldn't copy them. Select them instead.");
    }
  }
  return (
    <div className="flex max-w-[26rem] flex-col gap-4">
      <p ref={heading} tabIndex={-1} className="font-medium">
        {intro}
      </p>
      <p>
        Each one signs you in once if you don&apos;t have your phone. Without your phone or a code,
        you can&apos;t sign in. You won&apos;t see them again.
      </p>
      <ul
        aria-label="Recovery codes"
        className="panel grid grid-cols-1 gap-x-6 gap-y-1 px-3 py-2 font-mono sm:grid-cols-2"
      >
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-primary btn-sm" onClick={onSaved}>
          I&apos;ve saved them
        </button>
        <button type="button" className="btn btn-sm" onClick={() => void copy()}>
          Copy codes
        </button>
        <span role="status" className="text-sm text-muted">
          {copied}
        </span>
      </div>
    </div>
  );
}

/** Drawn here, so the secret in it never leaves the page. Black on white in any theme. */
function QrCode({ text }: { text: string }) {
  const { size, path } = useMemo(() => {
    const qr = encode(text, { border: 4 });
    const squares = qr.data.flatMap((row, y) =>
      row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : '')),
    );
    return { size: qr.size, path: squares.join('') };
  }, [text]);
  return (
    <svg
      role="img"
      aria-label="QR code for your authenticator app"
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      className="size-48 rounded border border-line"
    >
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}
