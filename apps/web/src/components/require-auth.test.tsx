import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchTranslations } from '@/lib/bible';
import { dateFormat, setTimeZone } from '@/lib/dates';
import { jsonResponse, renderWithQuery } from '@/test/render';
import { RequireAuth } from './require-auth';

const replace = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }));

const ME = {
  id: '0b7c0a8e-5d7b-4c1e-9a3f-2f7e1c9d4b60',
  email: 'reader@example.test',
  displayName: null,
  timezone: null,
};
const WEB = '1b7c0a8e-5d7b-4c1e-9a3f-2f7e1c9d4b61';
const OTHER = '2b7c0a8e-5d7b-4c1e-9a3f-2f7e1c9d4b62';
const translation = (id: string, abbreviation: string) => ({
  id,
  abbreviation,
  name: abbreviation,
  language: 'en',
  code: abbreviation.toLowerCase(),
  attribution: 'Public domain',
  noticeUrl: null,
  books: [],
});
const PREFERENCES = {
  displayName: null,
  timezone: 'Pacific/Kiritimati',
  readingSize: 'large',
  defaultEditionId: OTHER,
  signInEmails: true,
  reminderEmails: false,
  emailsAvailable: false,
  revision: 2,
};
const problem = (status: number, code: string) =>
  jsonResponse(status, {
    code,
    message: 'x',
    retryable: status === 503,
    correlationId: '6f1c2b9e-8a4d-4e3f-9b21-7c5d0e8a1f42',
  });

/** What `GET /me` answers, in turn. */
let session: Response[];
let preferences: Promise<Response>;

beforeEach(() => {
  replace.mockReset();
  session = [jsonResponse(200, ME)];
  preferences = Promise.resolve(jsonResponse(200, PREFERENCES));
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string) => {
      if (input.endsWith('/me/preferences')) return preferences;
      if (input.endsWith('/bible/translations')) {
        const translations = [translation(WEB, 'WEB'), translation(OTHER, 'OTHER')];
        return Promise.resolve(jsonResponse(200, { translations }));
      }
      const next = session.shift();
      if (!next) throw new Error(`unexpected ${input}`);
      return Promise.resolve(next);
    }),
  );
  window.history.replaceState(null, '', '/studies/42?tab=graph');
});

afterEach(() => {
  vi.unstubAllGlobals();
  setTimeZone(null);
  delete document.documentElement.dataset.readingSize;
});

const content = (me: { email: string }) => <p>Private content for {me.email}</p>;
const shown = () => screen.findByText('Private content for reader@example.test');

describe('RequireAuth', () => {
  it('shows a status while checking, then renders the signed-in content', async () => {
    renderWithQuery(<RequireAuth>{content}</RequireAuth>);
    expect(screen.getByRole('status').textContent).toContain('Checking your session…');
    expect(await shown()).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });

  it('puts the saved preferences to use before it renders the content', async () => {
    let answer!: (response: Response) => void;
    preferences = new Promise((resolve) => (answer = resolve));
    renderWithQuery(<RequireAuth>{content}</RequireAuth>);
    await waitFor(() => expect(session).toStrictEqual([]));
    expect(screen.queryByText(/Private content/)).toBeNull();

    answer(jsonResponse(200, PREFERENCES));
    await shown();
    expect(document.documentElement.dataset.readingSize).toBe('large');
    const day = dateFormat({ day: 'numeric' });
    expect(day.format(new Date('2026-12-28T12:00:00Z'))).toBe('29');
    const { translations } = await fetchTranslations();
    expect(translations.map((t) => t.abbreviation)).toStrictEqual(['OTHER', 'WEB']);
  });

  it('opens without the preferences when they cannot be loaded', async () => {
    preferences = Promise.resolve(problem(503, 'DEPENDENCY_UNAVAILABLE'));
    renderWithQuery(<RequireAuth>{content}</RequireAuth>);
    expect(await shown()).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });

  it('redirects to sign-in with the current route as next on 401', async () => {
    session = [problem(401, 'UNAUTHENTICATED')];
    preferences = Promise.resolve(problem(401, 'UNAUTHENTICATED'));
    renderWithQuery(<RequireAuth>{content}</RequireAuth>);
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith('/sign-in?next=%2Fstudies%2F42%3Ftab%3Dgraph'),
    );
    expect(screen.queryByText(/Private content/)).toBeNull();
  });

  it('offers Retry on other errors without redirecting', async () => {
    session = [
      problem(503, 'DEPENDENCY_UNAVAILABLE'),
      problem(503, 'DEPENDENCY_UNAVAILABLE'),
      jsonResponse(200, ME),
    ];
    renderWithQuery(<RequireAuth>{content}</RequireAuth>);
    expect((await screen.findByRole('alert', {}, { timeout: 3000 })).textContent).toContain(
      "We couldn't check your session.",
    );
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await shown()).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });
});
