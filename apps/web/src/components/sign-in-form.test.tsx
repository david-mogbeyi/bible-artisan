import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectNoA11yViolations } from '@/test/axe';
import { jsonResponse, renderWithQuery } from '@/test/render';
import { SignInForm } from './sign-in-form';

const replace = vi.fn();
let search = new URLSearchParams();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace }),
  useSearchParams: () => search,
}));

const CHALLENGE = '6f1c2b9e-8a4d-4e3f-9b21-7c5d0e8a1f42';
const ME = {
  id: '0b7c0a8e-5d7b-4c1e-9a3f-2f7e1c9d4b60',
  email: 'reader@example.test',
  displayName: null,
  timezone: 'UTC',
};

function started(resendInMs = 60_000): Response {
  return jsonResponse(202, {
    challengeId: CHALLENGE,
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
    resendAvailableAt: new Date(Date.now() + resendInMs).toISOString(),
  });
}

function envelope(status: number, code: string, headers: Record<string, string> = {}): Response {
  return jsonResponse(
    status,
    { code, message: 'x', retryable: status === 429, correlationId: CHALLENGE },
    headers,
  );
}

let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
/** What `GET /auth/options` says; apart from `fetchMock`, which sees the form's own requests. */
let google: boolean;

beforeEach(() => {
  search = new URLSearchParams();
  replace.mockReset();
  fetchMock = vi.fn<typeof fetch>();
  google = false;
  vi.stubGlobal('fetch', (input: string, init?: RequestInit) =>
    input.endsWith('/auth/options')
      ? Promise.resolve(jsonResponse(200, { google }))
      : fetchMock(input, init),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const EMAIL = 'reader@example.test';
const PASSWORD = 'correct horse battery';

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const valueOf = (label: string) => screen.getByLabelText<HTMLInputElement>(label).value;

/** Every request made so far, as `[path, body]`. */
function sent(): [string, unknown][] {
  return fetchMock.mock.calls.map(([url, init]) => [
    (url as string).replace(/^.*\/v1/, ''),
    JSON.parse((init as RequestInit).body as string),
  ]);
}

/** Opens "Forgot password?" and has a code sent to EMAIL. */
async function askForCode(): Promise<void> {
  press('Forgot password?');
  type('Email address', EMAIL);
  press('Email me a code');
  await screen.findByLabelText('Code');
}

describe('SignInForm', () => {
  it('signs in with an email and password and returns to the requested route', async () => {
    search = new URLSearchParams({ next: '/studies/42?tab=thread' });
    fetchMock.mockResolvedValueOnce(jsonResponse(200, ME));
    const { container, queryClient } = renderWithQuery(<SignInForm />);

    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeTruthy();
    await expectNoA11yViolations(container);
    const email = screen.getByLabelText('Email address');
    expect(email.getAttribute('type')).toBe('email');
    expect(email.getAttribute('autocomplete')).toBe('username');
    const password = screen.getByLabelText('Password');
    expect(password.getAttribute('type')).toBe('password');
    expect(password.getAttribute('autocomplete')).toBe('current-password');

    type('Email address', EMAIL);
    type('Password', PASSWORD);
    fireEvent.submit(password.closest('form') as HTMLFormElement);
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/studies/42?tab=thread'));
    expect(queryClient.getQueryData(['me'])).toStrictEqual(ME);
    expect(sent()).toStrictEqual([
      ['/auth/password/sign-in', { email: EMAIL, password: PASSWORD }],
    ]);
  });

  it('falls back to home for an unsafe next parameter', async () => {
    search = new URLSearchParams({ next: '//evil.example/' });
    fetchMock.mockResolvedValueOnce(jsonResponse(200, ME));
    renderWithQuery(<SignInForm />);
    type('Email address', EMAIL);
    type('Password', PASSWORD);
    press('Sign in');
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
  });

  it('shows and hides the password being typed', () => {
    renderWithQuery(<SignInForm />);
    type('Password', PASSWORD);
    press('Show password');
    expect(screen.getByLabelText('Password').getAttribute('type')).toBe('text');
    press('Hide password');
    expect(screen.getByLabelText('Password').getAttribute('type')).toBe('password');
    expect(valueOf('Password')).toBe(PASSWORD);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('creates an account, saying first when the password is too short', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(201, ME));
    const { container } = renderWithQuery(<SignInForm />);
    press('Create an account');
    expect(screen.getByRole('heading', { name: 'Create an account' })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText('Email address'));
    expect(screen.getByLabelText('Password').getAttribute('autocomplete')).toBe('new-password');
    await expectNoA11yViolations(container);

    type('Email address', EMAIL);
    type('Password', 'short');
    press('Create account');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Use a password of at least 8 characters.');
    expect(document.activeElement).toBe(alert);
    expect(fetchMock).not.toHaveBeenCalled();

    type('Password', PASSWORD);
    press('Create account');
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
    expect(sent()).toStrictEqual([
      ['/auth/password/sign-up', { email: EMAIL, password: PASSWORD }],
    ]);
  });

  it('chooses a new password with an emailed code', async () => {
    fetchMock.mockResolvedValueOnce(started()).mockResolvedValueOnce(jsonResponse(200, ME));
    const { container } = renderWithQuery(<SignInForm />);
    await askForCode();
    expect(screen.getByRole('heading', { name: 'Choose a new password' })).toBeTruthy();
    const code = screen.getByLabelText('Code');
    expect(document.activeElement).toBe(code);
    expect(code.getAttribute('autocomplete')).toBe('one-time-code');
    expect(code.getAttribute('inputmode')).toBe('numeric');
    expect(screen.getByText(`Enter the code sent to ${EMAIL}.`)).toBeTruthy();
    await expectNoA11yViolations(container);

    type('Code', '0000');
    type('New password', PASSWORD);
    press('Save password and sign in');
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
    expect(sent()).toStrictEqual([
      ['/auth/otp/start', { email: EMAIL }],
      ['/auth/password/reset', { challengeId: CHALLENGE, code: '0000', password: PASSWORD }],
    ]);
  });

  it('says a wrong password in an alert that takes focus every time, keeping what was typed', async () => {
    fetchMock
      .mockResolvedValueOnce(envelope(422, 'INVALID_CREDENTIALS'))
      .mockResolvedValueOnce(envelope(422, 'INVALID_CREDENTIALS'));
    renderWithQuery(<SignInForm />);
    type('Email address', EMAIL);
    type('Password', 'wrong password');
    press('Sign in');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain("That email and password don't match.");
    await waitFor(() => expect(document.activeElement).toBe(alert));
    expect([valueOf('Email address'), valueOf('Password')]).toStrictEqual([
      EMAIL,
      'wrong password',
    ]);

    screen.getByLabelText('Password').focus();
    press('Sign in');
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('alert')));
    expect(replace).not.toHaveBeenCalled();
  });

  it('keeps the email and the form as they are while a code is being sent', async () => {
    let answer: (response: Response) => void = () => undefined;
    fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => (answer = resolve)));
    renderWithQuery(<SignInForm />);
    press('Forgot password?');
    type('Email address', EMAIL);
    press('Email me a code');
    const back = screen.getByRole<HTMLButtonElement>('button', { name: 'Back to sign in' });
    await waitFor(() => expect(back.disabled).toBe(true));
    expect(screen.getByLabelText<HTMLInputElement>('Email address').readOnly).toBe(true);

    answer(started());
    expect(await screen.findByText(`Enter the code sent to ${EMAIL}.`)).toBeTruthy();
    expect(back.disabled).toBe(false);
  });

  it('says how long to wait after too many wrong passwords', async () => {
    fetchMock.mockResolvedValueOnce(envelope(429, 'RATE_LIMITED', { 'retry-after': '830' }));
    renderWithQuery(<SignInForm />);
    type('Email address', EMAIL);
    type('Password', PASSWORD);
    press('Sign in');
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Too many tries. Wait 14 minutes, or choose “Forgot password?” to set a new password.',
    );
  });

  it('says only to wait when checking a code is rate limited', async () => {
    fetchMock
      .mockResolvedValueOnce(started())
      .mockResolvedValueOnce(envelope(429, 'RATE_LIMITED', { 'retry-after': '60' }));
    renderWithQuery(<SignInForm />);
    await askForCode();
    type('Code', '0000');
    type('New password', PASSWORD);
    press('Save password and sign in');
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Too many tries. Wait 1 minute, then try again.',
    );
  });

  it('says an email already has an account, and keeps it for signing in instead', async () => {
    fetchMock.mockResolvedValueOnce(envelope(422, 'EMAIL_TAKEN'));
    renderWithQuery(<SignInForm />);
    press('Create an account');
    type('Email address', EMAIL);
    type('Password', PASSWORD);
    press('Create account');
    expect((await screen.findByRole('alert')).textContent).toContain(
      "There's already an account with that email.",
    );
    press('Back to sign in');
    expect(screen.queryByRole('alert')).toBeNull();
    expect([valueOf('Email address'), valueOf('Password')]).toStrictEqual([EMAIL, '']);
  });

  it.each([
    ['OTP_INVALID', "That code isn't right. Check the email and try again."],
    ['OTP_EXPIRED', 'That code has expired or was already used. Request a new code.'],
    ['OTP_ATTEMPTS_EXHAUSTED', 'Too many attempts for this code. Request a new code.'],
  ])('shows %s in a focused alert and keeps what was typed', async (errorCode, message) => {
    fetchMock.mockResolvedValueOnce(started()).mockResolvedValueOnce(envelope(422, errorCode));
    renderWithQuery(<SignInForm />);
    await askForCode();
    type('Code', '4321');
    type('New password', PASSWORD);
    press('Save password and sign in');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(message);
    expect(document.activeElement).toBe(alert);
    expect([valueOf('Code'), valueOf('New password')]).toStrictEqual(['4321', PASSWORD]);
    expect(replace).not.toHaveBeenCalled();
  });

  it('keeps "Send a new code" disabled with a countdown, then sends a new code', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fetchMock.mockResolvedValueOnce(started(3_000)).mockResolvedValueOnce(started(60_000));
    renderWithQuery(<SignInForm />);
    await askForCode();
    type('New password', PASSWORD);

    const resend = screen.getByRole<HTMLButtonElement>('button', { name: 'Send a new code' });
    expect(resend.disabled).toBe(true);
    expect(screen.getByText(/You can request a new code in [1-3] s\./)).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000);
    });
    expect(resend.disabled).toBe(false);
    fireEvent.click(resend);
    expect((await screen.findByRole('status')).textContent).toContain('A new code was sent.');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(resend.disabled).toBe(true);
    expect(valueOf('New password')).toBe(PASSWORD);
  });

  it('shows a countdown when sending a code is rate limited, until another email is typed', async () => {
    fetchMock.mockResolvedValueOnce(envelope(429, 'RATE_LIMITED', { 'retry-after': '42' }));
    renderWithQuery(<SignInForm />);
    press('Forgot password?');
    type('Email address', EMAIL);
    press('Email me a code');
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Please wait before requesting another code.',
    );
    const send = screen.getByRole<HTMLButtonElement>('button', { name: 'Email me a code' });
    expect(screen.getByText(/You can request a new code in (41|42) s\./)).toBeTruthy();
    expect(send.disabled).toBe(true);
    expect(valueOf('Email address')).toBe(EMAIL);

    type('Email address', 'other@example.test');
    expect(send.disabled).toBe(false);
    expect(screen.queryByText(/You can request a new code in/)).toBeNull();
  });

  it('asks for a code after the right password when two-step sign-in is on', async () => {
    fetchMock
      .mockResolvedValueOnce(envelope(422, 'TWO_STEP_REQUIRED'))
      .mockResolvedValueOnce(envelope(422, 'TWO_STEP_INVALID'))
      .mockResolvedValueOnce(jsonResponse(200, ME));
    const { container } = renderWithQuery(<SignInForm />);
    type('Email address', EMAIL);
    type('Password', PASSWORD);
    press('Sign in');
    expect(await screen.findByRole('heading', { name: 'Enter your code' })).toBeTruthy();
    const code = screen.getByLabelText('Code');
    await waitFor(() => expect(document.activeElement).toBe(code));
    expect(code.getAttribute('autocomplete')).toBe('one-time-code');
    expect(screen.queryByRole('alert')).toBeNull();
    await expectNoA11yViolations(container);

    press('Sign in');
    expect(screen.getByRole('alert').textContent).toBe('Enter a code.');
    type('Code', '123456');
    press('Sign in');
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toMatch(/isn't right, or was already used/),
    );
    type('Code', 'abcd-efgh-2345');
    press('Sign in');
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
    const body = { email: EMAIL, password: PASSWORD };
    expect(sent()).toStrictEqual([
      ['/auth/password/sign-in', body],
      ['/auth/password/sign-in', { ...body, code: '123456' }],
      ['/auth/password/sign-in', { ...body, code: 'abcd-efgh-2345' }],
    ]);
  });

  it('forgets the password on the way back from the code', async () => {
    fetchMock.mockResolvedValueOnce(envelope(422, 'TWO_STEP_REQUIRED'));
    renderWithQuery(<SignInForm />);
    type('Email address', EMAIL);
    type('Password', PASSWORD);
    press('Sign in');
    await screen.findByLabelText('Code');
    press('Back to sign in');
    expect([valueOf('Email address'), valueOf('Password')]).toStrictEqual([EMAIL, '']);
  });

  it('goes on to the two-step code after a new password was saved', async () => {
    fetchMock
      .mockResolvedValueOnce(started())
      .mockResolvedValueOnce(jsonResponse(204, null))
      .mockResolvedValueOnce(jsonResponse(200, ME));
    renderWithQuery(<SignInForm />);
    await askForCode();
    type('Code', '0000');
    type('New password', PASSWORD);
    press('Save password and sign in');
    expect(await screen.findByRole('heading', { name: 'Enter your code' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('Your new password is saved.');
    expect(valueOf('Code')).toBe('');
    type('Code', '123456');
    press('Sign in');
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
    expect(sent().at(-1)).toStrictEqual([
      '/auth/password/sign-in',
      { email: EMAIL, password: PASSWORD, code: '123456' },
    ]);
  });

  it('shows a generic error when the network fails, keeping what was typed', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('network down'));
    renderWithQuery(<SignInForm />);
    type('Email address', EMAIL);
    type('Password', PASSWORD);
    press('Sign in');
    expect((await screen.findByRole('alert')).textContent).toBe('Something went wrong. Try again.');
    expect([valueOf('Email address'), valueOf('Password')]).toStrictEqual([EMAIL, PASSWORD]);
  });

  it('offers Google only when the server has it, and only where one signs in or up', async () => {
    google = true;
    search = new URLSearchParams({ next: '/studies/42?tab=thread' });
    const { container } = renderWithQuery(<SignInForm />);
    const link = await screen.findByRole('link', { name: 'Continue with Google' });
    const url = new URL((link as HTMLAnchorElement).href);
    expect(url.pathname).toBe('/v1/auth/google/start');
    expect(url.searchParams.get('next')).toBe('/studies/42?tab=thread');
    await expectNoA11yViolations(container);
    press('Forgot password?');
    expect(screen.queryByRole('link', { name: 'Continue with Google' })).toBeNull();
    press('Back to sign in');
    expect(screen.getByRole('link', { name: 'Continue with Google' })).toBeTruthy();
  });

  it.each([
    ['existing', /already an account with that email/],
    ['two-step', /uses two-step sign-in/],
    ['cancelled', /didn't finish signing in/],
  ])('says why Google sent the reader back (%s)', (problem, words) => {
    search = new URLSearchParams({ problem });
    renderWithQuery(<SignInForm />);
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toMatch(words);
    expect(document.activeElement).toBe(alert);
  });

  it('says before a new password is saved that it disconnects Google', async () => {
    google = true;
    fetchMock.mockResolvedValueOnce(started());
    renderWithQuery(<SignInForm />);
    await askForCode();
    expect(await screen.findByText(/This also disconnects Google/)).toBeTruthy();
  });

  it('shows nothing for a problem it does not know', () => {
    search = new URLSearchParams({ problem: 'toString' });
    renderWithQuery(<SignInForm />);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
