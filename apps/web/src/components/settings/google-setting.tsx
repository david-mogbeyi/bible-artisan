'use client';

import {
  type AccountSecurityResponse,
  connectGoogleRequestSchema,
  disconnectGoogleRequestSchema,
  type GoogleProblem,
} from '@bible-artisan/contracts';
import { useEffect, useState } from 'react';
import { PasswordField } from '@/components/password-field';
import { disconnectGoogle, startGoogle } from '@/lib/auth';
import { goTo } from '@/lib/go-to';
import { Setting, SettingForm, useFirstField } from './setting-form';

const FAILED = "Google wasn't connected. Try again.";
/** What came of connecting, as Google sends the browser back with it (`?google=`). */
const RESULTS: Record<GoogleProblem | 'connected', string> = {
  connected: 'Google is connected. You can sign in with it now.',
  cancelled: "Google wasn't connected.",
  taken: 'That Google account is connected to another Bible Artisan account.',
  failed: FAILED,
  existing: FAILED,
  unverified: FAILED,
  'two-step': "Google can't be connected while two-step sign-in is on.",
  deleted: FAILED,
};

/** The result in the address, said once: it is taken out of the address too. */
export function useGoogleResult(): string {
  const [result] = useState(() => {
    if (typeof window === 'undefined') return '';
    const google = new URLSearchParams(window.location.search).get('google');
    return google !== null && Object.hasOwn(RESULTS, google)
      ? RESULTS[google as keyof typeof RESULTS]
      : '';
  });
  useEffect(() => {
    if (result) window.history.replaceState(null, '', window.location.pathname);
  }, [result]);
  return result;
}

interface Props {
  security: AccountSecurityResponse;
  open: boolean;
  disabled: boolean;
  onOpen: () => void;
  onCancel: () => void;
  onDone: (message: string) => void;
}

/** Signing in with a Google account: connecting one, or taking it off. */
export function GoogleSetting({ security, open, disabled, onOpen, onCancel, onDone }: Props) {
  const { google, hasPassword, twoStep } = security;
  const { connected } = google;
  const value = connected
    ? !google.available
      ? 'Connected, but signing in with Google is turned off at the moment.'
      : twoStep.enabled
        ? 'Connected, but while two-step sign-in is on you sign in with your password.'
        : 'Connected. You can sign in with Google.'
    : twoStep.enabled
      ? "Not connected. It can't be used while two-step sign-in is on."
      : 'Not connected.';
  const needsPassword = !hasPassword && ' Choose a password first to change this.';
  const canChange = hasPassword && (connected || !twoStep.enabled);
  return (
    <Setting
      title="Google"
      value={`${value}${needsPassword || ''}`}
      action={
        open || !canChange
          ? null
          : { label: connected ? 'Disconnect Google' : 'Connect Google', onClick: onOpen, disabled }
      }
    >
      {!open ? null : connected ? (
        <PasswordForm
          label="Disconnect Google"
          schema={disconnectGoogleRequestSchema}
          submit={{ idle: 'Disconnect', busy: 'Disconnecting…' }}
          send={async (body) => {
            await disconnectGoogle(body);
            onDone('Google is disconnected. Your other devices are signed out.');
          }}
          onCancel={onCancel}
        />
      ) : (
        <PasswordForm
          label="Connect Google"
          schema={connectGoogleRequestSchema}
          submit={{ idle: 'Continue to Google', busy: 'Opening Google…' }}
          send={async (body) => goTo((await startGoogle(body)).url)}
          onCancel={onCancel}
        />
      )}
    </Setting>
  );
}

function PasswordForm({
  label,
  schema,
  submit,
  send,
  onCancel,
}: {
  label: string;
  schema: typeof connectGoogleRequestSchema;
  submit: { idle: string; busy: string };
  send: (body: { password: string }) => Promise<void>;
  onCancel: () => void;
}) {
  const first = useFirstField();
  const [password, setPassword] = useState('');
  return (
    <SettingForm
      label={label}
      schema={schema}
      values={{ password }}
      send={send}
      onCancel={onCancel}
      submit={submit}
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
