import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ME_QUERY_KEY } from '@/lib/auth';
import { jsonResponse, renderWithQuery } from '@/test/render';
import { AccountSettings } from './account-settings';

const ME = {
  id: '0b7c0a8e-5d7b-4c1e-9a3f-2f7e1c9d4b60',
  email: 'reader@example.test',
  displayName: null,
  timezone: 'UTC',
};
const CHALLENGE = '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b';
const PHONE = '7a1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b';
const STARTED = {
  challengeId: CHALLENGE,
  expiresAt: '2026-12-28T00:10:00.000Z',
  resendAvailableAt: '2026-12-28T00:01:00.000Z',
};
const device = (id: string, label: string, current: boolean) => ({
  id,
  label,
  signedInAt: '2026-12-27T00:00:00.000Z',
  lastSeenAt: '2026-12-28T00:00:00.000Z',
  current,
});
const SECURITY = {
  emailConfirmed: true,
  hasPassword: true,
  twoStep: { available: false, enabled: false, recoveryCodesLeft: 0 },
  google: { available: false, connected: false },
  devices: [device(ME.id, 'Chrome on Mac', true), device(PHONE, 'Safari on iPhone', false)],
};
const refused = (code: string): Response =>
  jsonResponse(422, { code, message: 'x', retryable: false, correlationId: 'c' });

let security: object;
/** Answers by "METHOD /path", taken in order. */
let answers: Record<string, Response[]>;
let sent: { route: string; body: unknown }[];

beforeEach(() => {
  security = SECURITY;
  answers = {};
  sent = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string, init?: RequestInit) => {
      const route = `${init?.method ?? 'GET'} ${input.slice(input.indexOf('/v1') + 3)}`;
      if (route === 'GET /me/security') return Promise.resolve(jsonResponse(200, security));
      sent.push({
        route,
        body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
      });
      const next = answers[route]?.shift();
      if (!next) throw new Error(`unexpected ${route}`);
      return Promise.resolve(next);
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const form = (name: string) => within(screen.getByRole('form', { name }));
/** The line that says what changed. */
const said = (text: string) =>
  waitFor(() => {
    const line = screen.getByRole('status');
    expect(line.textContent).toBe(text);
    expect(document.activeElement).toBe(line);
  });

describe('Account settings', () => {
  it('changes the password, after saying what was wrong with the first try', async () => {
    answers['PUT /me/password'] = [refused('INVALID_CREDENTIALS'), jsonResponse(204, null)];
    renderWithQuery(<AccountSettings me={ME} />);
    await screen.findByText('Chrome on Mac');
    press('Change password');
    expect(document.activeElement).toBe(screen.getByLabelText('Current password'));

    type('Current password', 'wrong');
    type('New password', 'short');
    const submit = () =>
      fireEvent.click(form('Change password').getByRole('button', { name: 'Change password' }));
    submit();
    expect(screen.getByRole('alert').textContent).toBe('Use a password of at least 8 characters.');
    expect(sent).toStrictEqual([]);

    type('New password', 'a brand new password');
    submit();
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe("That isn't your current password."),
    );
    type('Current password', 'right');
    submit();
    await said('Your password is changed. Your other devices are signed out.');
    expect(sent).toStrictEqual(
      ['wrong', 'right'].map((currentPassword) => ({
        route: 'PUT /me/password',
        body: { currentPassword, newPassword: 'a brand new password' },
      })),
    );
  });

  it('changes the email with the password and the code sent to the new address', async () => {
    const changed = { ...ME, email: 'new@example.test' };
    answers['POST /me/email/start'] = [jsonResponse(202, STARTED)];
    answers['PUT /me/email'] = [jsonResponse(200, changed)];
    const { queryClient } = renderWithQuery(<AccountSettings me={ME} />);
    await screen.findByText('Chrome on Mac');
    press('Change email');
    type('New email address', ' New@Example.test ');
    type('Current password', 'secret');
    press('Email me a code');

    expect(await screen.findByText('Enter the code sent to new@example.test.')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText('Code'));
    type('Code', '0000');
    press('Change email');
    await said('Your email is now new@example.test.');
    expect(queryClient.getQueryData(ME_QUERY_KEY)).toStrictEqual(changed);
    expect(sent).toStrictEqual([
      { route: 'POST /me/email/start', body: { email: 'new@example.test', password: 'secret' } },
      {
        route: 'PUT /me/email',
        body: { challengeId: CHALLENGE, code: '0000', password: 'secret' },
      },
    ]);
  });

  it('asks to confirm an email that never was, and stops asking once it is', async () => {
    security = { ...SECURITY, emailConfirmed: false };
    answers['POST /auth/otp/start'] = [jsonResponse(202, STARTED)];
    answers['POST /me/email/confirm'] = [jsonResponse(204, null)];
    renderWithQuery(<AccountSettings me={ME} />);
    expect(await screen.findByText('Email not confirmed.')).toBeTruthy();
    press('Confirm email');
    press('Email me a code');
    fireEvent.change(await screen.findByLabelText('Code'), { target: { value: '0000' } });
    security = SECURITY;
    press('Confirm email');
    await said('Your email is confirmed.');
    await waitFor(() => expect(screen.queryByText('Email not confirmed.')).toBeNull());
    expect(sent).toStrictEqual([
      { route: 'POST /auth/otp/start', body: { email: ME.email } },
      { route: 'POST /me/email/confirm', body: { challengeId: CHALLENGE, code: '0000' } },
    ]);
  });

  it('lets an account without a password choose one with an emailed code', async () => {
    security = { ...SECURITY, hasPassword: false };
    answers['POST /auth/otp/start'] = [jsonResponse(202, STARTED)];
    answers['POST /auth/password/reset'] = [jsonResponse(200, ME)];
    renderWithQuery(<AccountSettings me={ME} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Choose a password' }));
    press('Email me a code');
    fireEvent.change(await screen.findByLabelText('Code'), { target: { value: '0000' } });
    type('New password', 'a brand new password');
    press('Save password');
    await said('Your password is saved. Your other devices are signed out.');
    expect(sent.at(-1)).toStrictEqual({
      route: 'POST /auth/password/reset',
      body: { challengeId: CHALLENGE, code: '0000', password: 'a brand new password' },
    });
  });

  it('signs out one device or all the others, never offering this one', async () => {
    answers[`DELETE /me/devices/${PHONE}`] = [jsonResponse(204, null)];
    answers['DELETE /me/devices'] = [jsonResponse(204, null)];
    renderWithQuery(<AccountSettings me={ME} />);
    expect(await screen.findByText('This device')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Sign out Chrome on Mac/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Sign out Safari on iPhone/ }));
    await said('Safari on iPhone is signed out.');
    press('Sign out all other devices');
    await said('Your other devices are signed out.');
  });
});
