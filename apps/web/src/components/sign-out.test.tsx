import 'fake-indexeddb/auto';
import type { ReactNode } from 'react';
import { onlineManager } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ME_QUERY_KEY } from '@/lib/auth';
import { clearOfflineQueue, listQueued, queueNoteSave } from '@/lib/offline-queue';
import { resetSaveStatus, trackWrite, useUnsavedWork } from '@/lib/save-status';
import { captureDownloads } from '@/test/downloads';
import { expectNoA11yViolations } from '@/test/axe';
import { jsonResponse, renderWithQuery } from '@/test/render';
import { SIGN_OUT_COPY, SignOut } from './sign-out';

const replace = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }));

const ACCOUNT_ID = '0b7c0a8e-5d7b-4c1e-9a3f-2f7e1c9d4b60';
let responses: Array<Response | Error>;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  replace.mockReset();
  responses = [];
  fetchMock = vi.fn(() => {
    const next = responses.shift();
    if (!next) throw new Error('unexpected request');
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  });
  vi.stubGlobal('fetch', fetchMock);
  await clearOfflineQueue();
});
afterEach(() => {
  act(() => resetSaveStatus());
  vi.unstubAllGlobals();
});

function setup(page: ReactNode = null) {
  const view = renderWithQuery(
    <>
      <SignOut accountId={ACCOUNT_ID} />
      {page}
    </>,
  );
  view.queryClient.setQueryData(ME_QUERY_KEY, { id: ACCOUNT_ID });
  return view;
}
const button = () => screen.getByRole('button', { name: 'Sign out' });
const press = (name: string) =>
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name }));

describe('SignOut', () => {
  it('asks nothing when nothing would be lost: clears cached private data, then goes to sign-in', async () => {
    responses.push(jsonResponse(204, null));
    const { queryClient } = setup();
    fireEvent.click(button());
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/sign-in'));
    expect(queryClient.getQueryData(ME_QUERY_KEY)).toBeUndefined();
    expect(
      fetchMock.mock.calls.map(([url, init]) => [
        String(url).replace(/^.*\/v1/, ''),
        (init as RequestInit).method,
      ]),
    ).toStrictEqual([['/auth/logout', 'POST']]);
    expect(screen.queryByRole('dialog', { name: 'Sign out?' })).toBeNull();
  });

  it.each([
    [
      'a server error',
      () =>
        jsonResponse(503, {
          code: 'DEPENDENCY_UNAVAILABLE',
          message: 'x',
          retryable: true,
          correlationId: 'x',
        }),
    ],
    ['a network failure', () => new TypeError('Failed to fetch')],
  ])('says you are still signed in after %s, keeps everything, and can retry', async (_, fail) => {
    responses.push(fail());
    const { queryClient } = setup();
    fireEvent.click(button());
    expect(await screen.findByRole('dialog', { name: SIGN_OUT_COPY.failedTitle })).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
    expect(queryClient.getQueryData(ME_QUERY_KEY)).toStrictEqual({ id: ACCOUNT_ID });
    responses.push(jsonResponse(204, null));
    press('Try again');
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/sign-in'));
  });

  it('asks before losing what the page has not saved; staying changes nothing', async () => {
    const Draft = () => {
      useUnsavedWork(true);
      return null;
    };
    setup(<Draft />);
    fireEvent.click(button());
    const dialog = await screen.findByRole('dialog', { name: 'Sign out?' });
    expect(within(dialog).getByText(SIGN_OUT_COPY.unsaved)).toBeTruthy();
    const stay = within(dialog).getByRole('button', { name: 'Stay signed in' });
    expect(document.activeElement).toBe(stay);
    await expectNoA11yViolations(document.body);
    fireEvent.click(stay);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(button());
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(button());
    await screen.findByRole('dialog', { name: 'Sign out?' });
    responses.push(jsonResponse(204, null));
    press('Sign out anyway');
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/sign-in'));
  });

  it('offline, says so at once and never signs out by itself later', async () => {
    onlineManager.setOnline(false);
    try {
      responses.push(new TypeError('Failed to fetch'));
      setup();
      fireEvent.click(button());
      await screen.findByRole('dialog', { name: SIGN_OUT_COPY.failedTitle });
      press('Stay signed in');
    } finally {
      act(() => onlineManager.setOnline(true));
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(replace).not.toHaveBeenCalled();
  });

  it('looks again on another try: edits made since the first are asked about', async () => {
    responses.push(new TypeError('Failed to fetch'));
    setup();
    fireEvent.click(button());
    await screen.findByRole('dialog', { name: SIGN_OUT_COPY.failedTitle });
    act(() => void trackWrite('PATCH', '/studies/aaaaaaaa-2222-4333-8444-555555555555'));
    press('Try again');
    expect(await screen.findByRole('dialog', { name: 'Sign out?' })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('holds the page until the answer, so nothing is typed that would be lost', async () => {
    let answer!: (response: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => (answer = resolve)));
    setup();
    fireEvent.click(button());
    const busy = screen.getByRole('dialog', { name: SIGN_OUT_COPY.busy });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    // Escape does not let go of it.
    expect(fireEvent.keyDown(busy, { key: 'Escape' })).toBe(false);
    expect(screen.getByRole('dialog', { name: SIGN_OUT_COPY.busy })).toBeTruthy();
    answer(jsonResponse(503, { code: 'X', message: 'x', retryable: true, correlationId: 'x' }));
    expect(await screen.findByRole('dialog', { name: SIGN_OUT_COPY.failedTitle })).toBeTruthy();
    expect(document.activeElement?.textContent).toBe('Stay signed in');
  });

  it('asks while a save is on its way', async () => {
    trackWrite('PATCH', '/studies/aaaaaaaa-2222-4333-8444-555555555555');
    setup();
    fireEvent.click(button());
    expect(await screen.findByRole('dialog', { name: 'Sign out?' })).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('offers unsynced offline drafts as a download first, then clears the queue and storage', async () => {
    await queueNoteSave({
      accountId: ACCOUNT_ID,
      studyId: 'aaaaaaaa-2222-4333-8444-555555555555',
      noteId: 'bbbbbbbb-2222-4333-8444-555555555555',
      revision: 1,
      attempt: null,
      draft: {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Mine' }] }],
      },
    });
    window.localStorage.setItem('bible-artisan.test', 'private');
    setup();
    fireEvent.click(button());
    const dialog = await screen.findByRole('dialog', { name: 'Sign out?' });
    expect(within(dialog).getByText(SIGN_OUT_COPY.unsynced(1))).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    const created = captureDownloads();
    press('Download unsynced drafts');
    const file = JSON.parse(await created[0]!.text()) as { drafts: { text: string }[] };
    expect(file.drafts.map((draft) => draft.text)).toStrictEqual(['Mine']);
    responses.push(jsonResponse(204, null));
    press('Sign out anyway');
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/sign-in'));
    expect([
      await listQueued(ACCOUNT_ID),
      window.localStorage.getItem('bible-artisan.test'),
    ]).toStrictEqual([[], null]);
  });
});
