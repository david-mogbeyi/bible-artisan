import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectNoA11yViolations } from '@/test/axe';
import { jsonResponse, renderWithQuery } from '@/test/render';
import { StudyLibraryPage } from './study-library';
import { QUICK_ACTION_COPY } from './study-quick-actions';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

const ME = {
  id: '0b7c0a8e-5d7b-4c1e-9a3f-2f7e1c9d4b60',
  email: 'reader@example.test',
  displayName: null,
  timezone: 'UTC',
};
const ID = 'aaaaaaaa-2222-4333-8444-000000000001';
const COPY_ID = 'aaaaaaaa-2222-4333-8444-000000000002';

type Lifecycle = 'active' | 'archived' | 'trashed';
interface Row {
  id: string;
  title: string;
  pinned: boolean;
  lifecycle: Lifecycle;
  revision: number;
}

/** What the server holds, changed by the same requests the page sends. */
let rows: Row[];
interface Sent {
  method: string;
  path: string;
  body: Record<string, unknown>;
  key: string | null;
}
let sent: Sent[];
/** What to answer the next mutations with instead: a refusal, or `lost`, which commits first. */
let failures: (Response | 'lost')[];
/** Lifecycle answers by Idempotency-Key, replayed as the server does. */
let committed: Map<string, unknown>;

const listed = ({ revision: _revision, ...row }: Row) => ({
  ...row,
  startingReference: null,
  tags: [],
  lastActivityAt: '2026-10-01T12:00:00.000Z',
  createdAt: '2026-09-30T12:00:00.000Z',
  purgeAt: row.lifecycle === 'trashed' ? '2026-10-31T12:00:00.000Z' : null,
  matchedInNotes: false,
});

const detail = (row: Row) => ({
  id: row.id,
  title: row.title,
  description: null,
  lifecycle: row.lifecycle,
  pinned: row.pinned,
  revision: row.revision,
  contentRevision: 1,
  startingReference: null,
  mainQuestion: null,
  originalQuestion: null,
  tags: [],
  branchId: null,
  purgeAt: null,
  createdAt: '2026-09-30T12:00:00.000Z',
});

const refusal = (status: number, code: string) =>
  jsonResponse(status, {
    code,
    message: 'server text, never shown',
    retryable: false,
    correlationId: 'x',
  });

function mutate({ method, path, body, key }: Sent): Response {
  const [, , id, action] = path.split('/');
  const row = rows.find((r) => r.id === id);
  if (!row) return refusal(404, 'NOT_FOUND');
  if (action === 'duplicate') {
    const copy = { ...row, id: COPY_ID, title: `${row.title} (copy)`, pinned: false, revision: 1 };
    rows.push({ ...copy, lifecycle: 'active' });
    return jsonResponse(201, {
      studyId: COPY_ID,
      title: copy.title,
      revision: 1,
      contentRevision: 1,
      lastEventSequence: '1',
    });
  }
  if (key !== null && committed.has(key)) return jsonResponse(200, committed.get(key));
  if (body.expectedRevision !== row.revision) return refusal(409, 'REVISION_CONFLICT');
  row.revision += 1;
  if (method === 'PATCH') {
    Object.assign(row, 'title' in body ? { title: body.title } : { pinned: body.pinned });
    return jsonResponse(200, { ...detail(row), lastEventSequence: '2' });
  }
  row.lifecycle = method === 'DELETE' ? 'trashed' : action === 'archive' ? 'archived' : 'active';
  const answer = { ...detail(row), lastEventSequence: '2' };
  if (key !== null) committed.set(key, answer);
  return jsonResponse(200, answer);
}

beforeEach(() => {
  rows = [{ id: ID, title: 'Pharmakeia', pinned: false, lifecycle: 'active', revision: 4 }];
  sent = [];
  failures = [];
  committed = new Map();
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string, init?: RequestInit) => {
      const url = new URL(input, 'http://api.test');
      const path = url.pathname.replace('/v1', '');
      const method = init?.method ?? 'GET';
      if (path === '/me') return Promise.resolve(jsonResponse(200, ME));
      if (method === 'GET' && path === '/studies') {
        const state = url.searchParams.get('state') ?? 'active';
        const items = rows.filter((row) => row.lifecycle === state).map(listed);
        return Promise.resolve(jsonResponse(200, { items, nextCursor: null }));
      }
      if (method === 'GET') {
        const row = rows.find((r) => path === `/studies/${r.id}`);
        return Promise.resolve(row ? jsonResponse(200, detail(row)) : refusal(404, 'NOT_FOUND'));
      }
      const request = {
        method,
        path,
        body: JSON.parse(init?.body as string) as Record<string, unknown>,
        key: new Headers(init?.headers).get('Idempotency-Key'),
      };
      sent.push(request);
      const failure = failures.shift();
      if (failure === 'lost') {
        mutate(request);
        return Promise.reject(new TypeError('Failed to fetch'));
      }
      return Promise.resolve(failure ?? mutate(request));
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const card = (name = 'Pharmakeia') => screen.findByRole('link', { name });
const labels = () => screen.getAllByRole('menuitem').map((item) => item.textContent);
const status = () => screen.getByRole('status').textContent;

/** Right-clicks a study's card and, given one, picks an action. */
async function rightClick(action?: string, name?: string) {
  fireEvent.contextMenu(await card(name), { clientX: 40, clientY: 60 });
  if (action) fireEvent.click(screen.getByRole('menuitem', { name: action }));
}

async function show(state: 'archived' | 'trashed') {
  fireEvent.change(await screen.findByLabelText('Show'), { target: { value: state } });
}

describe('Quick actions on a study card', () => {
  it('opens on a right-click with what an active study can do, and Escape gives focus back', async () => {
    renderWithQuery(<StudyLibraryPage />);
    const link = await card();
    // Not prevented, the browser's own menu would open over ours.
    expect(fireEvent.contextMenu(link, { clientX: 40, clientY: 60 })).toBe(false);
    const menu = screen.getByRole('menu', { name: 'Actions for Pharmakeia' });
    expect(labels()).toStrictEqual([
      'Open in new tab',
      'Rename',
      'Pin',
      'Duplicate',
      'Archive',
      'Move to trash',
    ]);
    await expectNoA11yViolations(document.body);
    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(link);
    expect(sent).toStrictEqual([]);
  });

  it('opens from a button too, for the keyboard and touch', async () => {
    renderWithQuery(<StudyLibraryPage />);
    await card();
    const button = screen.getByRole('button', { name: 'Actions for Pharmakeia' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement?.textContent).toBe('Open in new tab');
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(document.activeElement).toBe(button);
  });

  it('offers an archived study only what it allows, and a trashed one Restore', async () => {
    rows[0]!.lifecycle = 'archived';
    rows.push({ ...rows[0]!, id: COPY_ID, title: 'Old draft', lifecycle: 'trashed' });
    renderWithQuery(<StudyLibraryPage />);
    await show('archived');
    await rightClick();
    expect(labels()).toStrictEqual(['Open in new tab', 'Duplicate', 'Unarchive', 'Move to trash']);
    await show('trashed');
    await rightClick(undefined, 'Old draft');
    expect(labels()).toStrictEqual(['Open in new tab', 'Restore']);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Restore' }));
    const open = await screen.findByRole('link', { name: 'Open' });
    expect(open.getAttribute('href')).toBe(`/studies/${COPY_ID}`);
    await waitFor(() => expect(document.activeElement).toBe(open));
  });

  it('opens the study in a new tab', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    renderWithQuery(<StudyLibraryPage />);
    await rightClick('Open in new tab');
    expect(open.mock.calls).toStrictEqual([[`/studies/${ID}`, '_blank', 'noopener']]);
    open.mockRestore();
  });

  it('duplicates a study: the copy joins the list, and the notice opens it', async () => {
    renderWithQuery(<StudyLibraryPage />);
    await rightClick('Duplicate');
    expect(await card('Pharmakeia (copy)')).toBeTruthy();
    expect(status()).toBe('Duplicated as “Pharmakeia (copy)”.');
    expect(screen.getByRole('link', { name: 'Open' }).getAttribute('href')).toBe(
      `/studies/${COPY_ID}`,
    );
    expect(sent).toStrictEqual([
      { method: 'POST', path: `/studies/${ID}/duplicate`, body: {}, key: expect.any(String) },
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('link', { name: 'Open' })).toBeNull();
  });

  it('moves a study to the trash at once, and Undo, which has focus, brings it back', async () => {
    renderWithQuery(<StudyLibraryPage />);
    await rightClick('Move to trash');
    const undo = await screen.findByRole('button', { name: 'Undo' });
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Pharmakeia' })).toBeNull());
    expect(document.activeElement).toBe(undo);
    expect(status()).toBe('Moved “Pharmakeia” to trash.');
    fireEvent.click(undo);
    const link = await card();
    expect(status()).toBe('Restored “Pharmakeia”.');
    expect(link).toBeTruthy();
    expect(sent.map(({ method, path, body }) => [method, path, body])).toStrictEqual([
      ['DELETE', `/studies/${ID}`, { expectedRevision: 4 }],
      ['POST', `/studies/${ID}/restore`, { expectedRevision: 5 }],
    ]);
  });

  it('archives with an Undo, and pins, keeping focus on the study that moved', async () => {
    renderWithQuery(<StudyLibraryPage />);
    await rightClick('Archive');
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await rightClick('Pin');
    const pinned = await screen.findByRole('region', { name: 'Pinned' });
    await waitFor(() =>
      expect(document.activeElement).toBe(within(pinned).getByRole('link', { name: 'Pharmakeia' })),
    );
    expect(status()).toBe('Pinned “Pharmakeia”.');
    await rightClick();
    expect(labels()).toContain('Unpin');
    expect(rows[0]).toMatchObject({ lifecycle: 'active', pinned: true });
  });

  it('renames in a dialog, refusing an empty title and sending nothing for the same one', async () => {
    renderWithQuery(<StudyLibraryPage />);
    await rightClick('Rename');
    const dialog = screen.getByRole('dialog', { name: 'Rename study' });
    const field = within(dialog).getByLabelText<HTMLInputElement>('Title');
    expect(field.value).toBe('Pharmakeia');
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: '   ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rename' }));
    expect(within(dialog).getByRole('alert').textContent).toBe(QUICK_ACTION_COPY.titleRequired);
    await expectNoA11yViolations(document.body);
    fireEvent.change(field, { target: { value: 'Pharmakeia ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rename' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(await card());
    expect(sent).toStrictEqual([]);

    await rightClick('Rename');
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: ' Sorcery ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    expect(await card('Sorcery')).toBeTruthy();
    expect(sent.map((request) => request.body)).toStrictEqual([
      { expectedRevision: 4, title: 'Sorcery' },
    ]);
  });

  it('retries a lost response with the same request, so nothing is done twice', async () => {
    failures = ['lost'];
    renderWithQuery(<StudyLibraryPage />);
    await rightClick('Move to trash');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain(QUICK_ACTION_COPY.unknown);
    // It moved on meanwhile: a new request would carry revision 5, a retry must not.
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
    await screen.findByRole('button', { name: 'Undo' });
    expect(sent).toHaveLength(2);
    expect(sent[1]).toStrictEqual(sent[0]);
  });

  it('says so in its own words when the study changed or is gone, and refreshes the list', async () => {
    failures = [refusal(409, 'REVISION_CONFLICT')];
    renderWithQuery(<StudyLibraryPage />);
    await card();
    rows[0]!.title = 'Renamed elsewhere';
    await rightClick('Archive');
    expect((await screen.findByRole('alert')).textContent).toBe(QUICK_ACTION_COPY.changed);
    expect(await card('Renamed elsewhere')).toBeTruthy();
    rows = [];
    await rightClick('Duplicate', 'Renamed elsewhere');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(QUICK_ACTION_COPY.gone));
    expect(await screen.findByText('No studies yet.')).toBeTruthy();
    // Let the focus check that follows a refresh run before the page goes away.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  });
});
