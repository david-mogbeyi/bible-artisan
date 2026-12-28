import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectNoA11yViolations } from '@/test/axe';
import { jsonResponse, renderWithQuery } from '@/test/render';
import { AccountSettings } from './account-settings';

const ME = {
  id: '0b7c0a8e-5d7b-4c1e-9a3f-2f7e1c9d4b60',
  email: 'reader@example.test',
  displayName: null,
  timezone: 'UTC',
};
const SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const STARTED = {
  secret: SECRET,
  uri: `otpauth://totp/Bible%20Artisan:reader?secret=${SECRET}&issuer=Bible%20Artisan`,
};
const CODES = Array.from({ length: 10 }, (_, n) => `abcd-efgh-ijk${'abcdefghij'[n]}`);

let twoStep: { available: boolean; enabled: boolean; recoveryCodesLeft: number };
let hasPassword: boolean;
let emailConfirmed: boolean;
/** An error stands for an answer that never arrives. */
let answers: (Response | Promise<Response> | Error)[];
let sent: [string, unknown][];

beforeEach(() => {
  twoStep = { available: true, enabled: false, recoveryCodesLeft: 0 };
  hasPassword = true;
  emailConfirmed = true;
  answers = [];
  sent = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string, init?: RequestInit) => {
      const route = `${init?.method ?? 'GET'} ${input.slice(input.indexOf('/v1') + 3)}`;
      if (route === 'GET /me/security') {
        return Promise.resolve(
          jsonResponse(200, {
            emailConfirmed,
            hasPassword,
            twoStep,
            google: { available: false, connected: false },
            devices: [],
          }),
        );
      }
      sent.push([route, JSON.parse(init?.body as string) as unknown]);
      const next = answers.shift();
      if (!next) throw new Error(`unexpected ${route}`);
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const said = (text: string) =>
  waitFor(() => {
    const line = screen.getAllByRole('status')[0];
    expect(line?.textContent).toBe(text);
    expect(document.activeElement).toBe(line);
  });
const codesShown = () => screen.getAllByRole('listitem').map((item) => item.textContent);

describe('Two-step sign-in in Settings', () => {
  it('sets it up with the password, a code from the app, and the recovery codes', async () => {
    answers = [
      jsonResponse(200, STARTED),
      jsonResponse(422, {
        code: 'TWO_STEP_INVALID',
        message: 'x',
        retryable: false,
        correlationId: 'c',
      }),
      jsonResponse(200, { recoveryCodes: CODES }),
    ];
    const { container } = renderWithQuery(<AccountSettings me={ME} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Set up two-step sign-in' }));
    expect(document.activeElement).toBe(screen.getByLabelText('Current password'));
    type('Current password', 'right');
    press('Continue');

    expect(
      await screen.findByRole('img', { name: 'QR code for your authenticator app' }),
    ).toBeTruthy();
    expect(screen.getByText('GEZD GNBV GY3T QOJQ GEZD GNBV GY3T QOJQ')).toBeTruthy();
    // The focus moves just after the step appears.
    await waitFor(() =>
      expect(document.activeElement?.textContent).toMatch(/^Scan this with an authenticator app/),
    );
    await expectNoA11yViolations(container);
    type('Code', '111111');
    press('Turn on');
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toMatch(/isn't right, or was already used/),
    );
    twoStep = { available: true, enabled: true, recoveryCodesLeft: 10 };
    type('Code', '222222');
    press('Turn on');
    const intro = await screen.findByText(/Save these recovery codes/);
    await waitFor(() => expect(document.activeElement?.contains(intro)).toBe(true));
    // Said to be on already, with the codes still there to save.
    expect(await screen.findByText('On. 10 recovery codes left.')).toBeTruthy();
    expect(codesShown()).toStrictEqual(CODES);

    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    press('Copy codes');
    expect(await screen.findByText('Copied.')).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(CODES.join('\n'));

    press("I've saved them");
    await said('Two-step sign-in is on. Your other devices are signed out.');
    expect(sent).toStrictEqual([
      ['POST /me/two-step/start', { password: 'right' }],
      ['PUT /me/two-step', { code: '111111' }],
      ['PUT /me/two-step', { code: '222222' }],
    ]);
  });

  it('lets nothing close the recovery codes, on their way or showing, until they are saved', async () => {
    twoStep = { available: true, enabled: true, recoveryCodesLeft: 3 };
    let arrive: (response: Response) => void = () => {};
    renderWithQuery(<AccountSettings me={ME} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Change two-step sign-in' }));
    type('Current password', 'right');
    type('Code', '111111');
    answers = [new Promise<Response>((resolve) => (arrive = resolve))];
    press('Get new recovery codes');
    await screen.findByRole('button', { name: 'Getting them…' });
    press('Cancel');
    press('Change email');
    expect(screen.getByRole('button', { name: 'Getting them…' })).toBeTruthy();

    arrive(jsonResponse(200, { recoveryCodes: CODES }));
    await screen.findByText(/Your old ones no longer work/);
    press('Change password');
    expect(codesShown()).toStrictEqual(CODES);
    press("I've saved them");
    await said('Your recovery codes are replaced.');
    press('Change email');
    expect(screen.getByLabelText('New email address')).toBeTruthy();
  });

  it('shows that it is on when the answer with the codes got lost', async () => {
    answers = [jsonResponse(200, STARTED), new TypeError('Failed to fetch')];
    renderWithQuery(<AccountSettings me={ME} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Set up two-step sign-in' }));
    type('Current password', 'right');
    press('Continue');
    await screen.findByRole('img');
    twoStep = { available: true, enabled: true, recoveryCodesLeft: 10 };
    type('Code', '222222');
    press('Turn on');
    expect(await screen.findByText('On. 10 recovery codes left.')).toBeTruthy();
    press('Cancel');
    expect(screen.getByRole('button', { name: 'Change two-step sign-in' })).toBeTruthy();
  });

  it('replaces the recovery codes, or turns it off, with the password and a code', async () => {
    twoStep = { available: true, enabled: true, recoveryCodesLeft: 1 };
    answers = [jsonResponse(200, { recoveryCodes: CODES }), jsonResponse(204, null)];
    renderWithQuery(<AccountSettings me={ME} />);
    expect(await screen.findByText('On. 1 recovery code left.')).toBeTruthy();
    press('Change two-step sign-in');
    type('Current password', 'right');
    type('Code', '111111');
    press('Get new recovery codes');
    await screen.findByText(/Your old ones no longer work/);
    expect(codesShown()).toStrictEqual(CODES);
    press("I've saved them");
    await said('Your recovery codes are replaced.');

    press('Change two-step sign-in');
    fireEvent.click(screen.getByLabelText(/^Turn it off/));
    type('Current password', 'right');
    type('Code', CODES[0] ?? '');
    press('Turn off two-step sign-in');
    await said('Two-step sign-in is off.');
    expect(sent).toStrictEqual([
      ['POST /me/two-step/recovery-codes', { password: 'right', code: '111111' }],
      ['DELETE /me/two-step', { password: 'right', code: CODES[0] }],
    ]);
  });

  it('is offered only with a password and a confirmed email, and where the server can keep the secret', async () => {
    const refusedWith = async (why: string) => {
      const { unmount } = renderWithQuery(<AccountSettings me={ME} />);
      expect(await screen.findByText(why)).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Set up two-step sign-in' })).toBeNull();
      unmount();
    };
    hasPassword = false;
    await refusedWith('Off. Choose a password first to use it.');
    emailConfirmed = false;
    await refusedWith('Off. Confirm your email first to use it.');
    twoStep = { ...twoStep, available: false };
    renderWithQuery(<AccountSettings me={ME} />);
    await screen.findByText('Signed-in devices');
    expect(screen.queryByRole('heading', { name: 'Two-step sign-in' })).toBeNull();
  });
});
