import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { goTo } from '@/lib/go-to';
import { expectNoA11yViolations } from '@/test/axe';
import { jsonResponse, renderWithQuery } from '@/test/render';
import { AccountSettings } from './account-settings';

vi.mock('@/lib/go-to', () => ({ goTo: vi.fn() }));

const ME = {
  id: '0b7c0a8e-5d7b-4c1e-9a3f-2f7e1c9d4b60',
  email: 'reader@example.test',
  displayName: null,
  timezone: 'UTC',
};
const GOOGLE_PAGE = 'https://accounts.google.com/o/oauth2/v2/auth?state=s';

let security: {
  hasPassword: boolean;
  twoStep: { available: boolean; enabled: boolean; recoveryCodesLeft: number };
  google: { available: boolean; connected: boolean };
};
let answers: Response[];
let sent: unknown[];

beforeEach(() => {
  security = {
    hasPassword: true,
    twoStep: { available: false, enabled: false, recoveryCodesLeft: 0 },
    google: { available: true, connected: false },
  };
  answers = [];
  sent = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string, init?: RequestInit) => {
      const route = `${init?.method ?? 'GET'} ${input.slice(input.indexOf('/v1') + 3)}`;
      if (route === 'GET /me/security') {
        return Promise.resolve(
          jsonResponse(200, { emailConfirmed: true, devices: [], ...security }),
        );
      }
      sent.push([route, JSON.parse(init?.body as string) as unknown]);
      const next = answers.shift();
      if (!next) throw new Error(`unexpected ${route}`);
      return Promise.resolve(next);
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(goTo).mockReset();
  window.history.replaceState(null, '', '/');
});

const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const typePassword = () =>
  fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'right' } });

describe('Google in the account settings', () => {
  it('goes to Google after the password', async () => {
    answers = [jsonResponse(200, { url: GOOGLE_PAGE })];
    const { container } = renderWithQuery(<AccountSettings me={ME} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Connect Google' }));
    expect(document.activeElement).toBe(screen.getByLabelText('Current password'));
    await expectNoA11yViolations(container);
    typePassword();
    press('Continue to Google');
    await waitFor(() => expect(goTo).toHaveBeenCalledWith(GOOGLE_PAGE));
    expect(sent).toStrictEqual([['POST /me/google/start', { password: 'right' }]]);
  });

  it('disconnects with the password, and says so', async () => {
    security.google.connected = true;
    answers = [jsonResponse(204, null)];
    renderWithQuery(<AccountSettings me={ME} />);
    await screen.findByText('Connected. You can sign in with Google.');
    press('Disconnect Google');
    typePassword();
    security.google.connected = false;
    press('Disconnect');
    expect(
      await screen.findByText('Google is disconnected. Your other devices are signed out.'),
    ).toBe(document.activeElement);
    expect(await screen.findByText('Not connected.')).toBeTruthy();
    expect(sent).toStrictEqual([['DELETE /me/google', { password: 'right' }]]);
  });

  it.each([
    ['connected', 'Google is connected. You can sign in with it now.'],
    ['taken', 'That Google account is connected to another Bible Artisan account.'],
  ])('says once what came of connecting (%s)', (result, words) => {
    window.history.replaceState(null, '', `/settings?google=${result}`);
    renderWithQuery(<AccountSettings me={ME} />);
    const line = screen.getByRole('status');
    expect(line.textContent).toBe(words);
    expect(document.activeElement).toBe(line);
    expect(window.location.href).toMatch(/\/settings$/);
  });

  it('says what stands in the way: no password yet, or two-step sign-in', async () => {
    security.hasPassword = false;
    security.google.connected = true;
    const first = renderWithQuery(<AccountSettings me={ME} />);
    await screen.findByText(
      'Connected. You can sign in with Google. Choose a password first to change this.',
    );
    expect(screen.queryByRole('button', { name: 'Disconnect Google' })).toBeNull();
    first.unmount();

    security.hasPassword = true;
    security.google.connected = false;
    security.twoStep = { available: true, enabled: true, recoveryCodesLeft: 10 };
    renderWithQuery(<AccountSettings me={ME} />);
    await screen.findByText("Not connected. It can't be used while two-step sign-in is on.");
    expect(screen.queryByRole('button', { name: 'Connect Google' })).toBeNull();
  });

  it('does not promise Google when the server has it turned off', async () => {
    security.google = { available: false, connected: true };
    renderWithQuery(<AccountSettings me={ME} />);
    await screen.findByText('Connected, but signing in with Google is turned off at the moment.');
    expect(screen.getByRole('button', { name: 'Disconnect Google' })).toBeTruthy();
  });

  it('is not there when the server has no Google sign-in', async () => {
    security.google.available = false;
    renderWithQuery(<AccountSettings me={ME} />);
    await screen.findByText('Signed-in devices');
    expect(screen.queryByRole('heading', { name: 'Google' })).toBeNull();
  });
});
