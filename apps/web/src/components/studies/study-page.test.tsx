import type { ResumeResponse } from '@bible-artisan/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EDITION_ID,
  PSALM_3,
  PSALM_3_ID,
  PSALM_4,
  PSALM_4_ID,
  TRANSLATION,
} from '@/test/bible-fixtures';
import { resumeQueryKey } from '@/lib/resume';
import { studyQueryKey } from '@/lib/studies';
import { jsonResponse, renderWithQuery } from '@/test/render';
import { StudyPage } from './study-page';

const STUDY_ID = 'aaaaaaaa-2222-4333-8444-555555555555';
const EMPTY_GRAPH = {
  studyId: STUDY_ID,
  contentRevision: 1,
  viewRevision: 1,
  nodes: [],
  edges: [],
  branches: [],
  positions: [],
  pictures: [],
};
const LIMITS_OK = {
  nodes: { used: 0, limit: 2000, state: 'ok' },
  edges: { used: 0, limit: 6000, state: 'ok' },
  events: { used: 1, limit: 100000, state: 'ok' },
  storage: { used: 1000, limit: 524288000, state: 'ok' },
};
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useParams: () => ({ studyId: STUDY_ID }),
  useSearchParams: () => new URLSearchParams(),
}));

const ME = {
  id: '0b7c0a8e-5d7b-4c1e-9a3f-2f7e1c9d4b60',
  email: 'reader@example.test',
  displayName: null,
  timezone: 'UTC',
};
const ROMANS = {
  id: 'bbbbbbbb-2222-4333-8444-555555555555',
  editionId: EDITION_ID,
  bookCode: 'ROM',
  startChapter: 9,
  startVerse: 1,
  endChapter: 9,
  endVerse: 1,
  label: 'Romans 9:1',
};
const STUDY = {
  id: STUDY_ID,
  title: 'Conscience and the Holy Spirit',
  description: null,
  lifecycle: 'active',
  pinned: false,
  revision: 1,
  contentRevision: 1,
  startingReference: ROMANS,
  mainQuestion: {
    nodeId: 'dddddddd-2222-4333-8444-555555555555',
    text: 'What is conscience?',
    status: 'open',
  },
  originalQuestion: {
    nodeId: 'dddddddd-2222-4333-8444-555555555555',
    text: 'What is conscience?',
    status: 'open',
  },
  tags: [],
  branchId: 'eeeeeeee-2222-4333-8444-555555555555',
  purgeAt: null,
  createdAt: '2026-10-01T12:00:00.000Z',
};

/** The study as it was left, with the reader at Psalm 4. */
const RESUMED = {
  studyId: STUDY.id,
  title: STUDY.title,
  lifecycle: 'active',
  lastActivityAt: '2026-10-01T12:00:00.000Z',
  activeQuestion: null,
  activeBranch: null,
  lastPassage: null,
  recentConclusion: null,
  openQuestions: { items: [], total: 0 },
  target: { kind: 'study', nodeId: null, referenceId: null, branchId: null, fallback: false },
  viewState: {
    viewRevision: 4,
    selectedNodeId: null,
    activeBranchId: null,
    activeQuestionNodeId: null,
    readerReferenceId: PSALM_4_ID,
    viewport: { x: 10, y: 20, zoom: 1.5 },
    panes: { thread: true },
    contextSavedAt: null,
  },
};
const VISIT_ID = 'ffffffff-2222-4333-8444-555555555555';

let studyReplies: Array<Response | Error>;
/** `GET /resume` (BIB-34): the saved view state, or none (404) by default. */
let resumeReply: () => Response | Promise<Response>;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  studyReplies = [];
  resumeReply = () =>
    jsonResponse(404, { code: 'NOT_FOUND', message: 'x', retryable: false, correlationId: 'x' });
  fetchMock = vi.fn((input: string) => {
    if (input.endsWith('/me')) return Promise.resolve(jsonResponse(200, ME));
    // The page's notes panel (BIB-23): no notes in these tests.
    if (input.includes('/notes')) return Promise.resolve(jsonResponse(200, { items: [] }));
    // The page's thread (BIB-32): nothing recorded in these tests.
    if (input.includes('/events?')) {
      return Promise.resolve(jsonResponse(200, { items: [], nextCursor: null }));
    }
    // The page's Nodes section (BIB-25): no nodes in these tests.
    // The page's Graph section (BIB-28): an empty graph in these tests.
    if (input.endsWith('/graph')) return Promise.resolve(jsonResponse(200, EMPTY_GRAPH));
    // The page's safety-cap notice (BIB-52): everything well below the caps in these tests.
    if (input.endsWith('/limits')) return Promise.resolve(jsonResponse(200, LIMITS_OK));
    if (input.endsWith('/resume')) return Promise.resolve(resumeReply());
    // The Read tab: two chapters, and what opening one records.
    if (input.endsWith('/bible/translations')) {
      return Promise.resolve(jsonResponse(200, { translations: [TRANSLATION] }));
    }
    if (input.includes('/bible/passages?')) {
      return Promise.resolve(jsonResponse(200, input.includes(PSALM_4_ID) ? PSALM_4 : PSALM_3));
    }
    if (input.includes('/annotations')) return Promise.resolve(jsonResponse(200, { items: [] }));
    if (input.endsWith('/activity')) {
      return Promise.resolve(
        jsonResponse(201, {
          eventId: VISIT_ID,
          eventType: 'passage_visited',
          sequence: '2',
          lastEventSequence: '2',
        }),
      );
    }
    if (input.endsWith('/view-state')) {
      return Promise.resolve(
        jsonResponse(200, {
          viewState: { ...RESUMED.viewState, viewRevision: 5 },
          lastEventSequence: '2',
        }),
      );
    }
    if (input.includes('/nodes')) return Promise.resolve(jsonResponse(200, { items: [] }));
    if (input.endsWith(`/studies/${STUDY_ID}`)) {
      const next = studyReplies.shift();
      if (!next) throw new Error('unexpected study read');
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
    }
    throw new Error(`unexpected fetch ${input}`);
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const envelope = (code: string) => ({
  code,
  message: 'server text, never shown',
  retryable: code === 'TRANSIENT_CONFLICT',
  correlationId: 'x',
});

describe('StudyPage', () => {
  it('shows the saved title, starting passage and main question from the server', async () => {
    studyReplies.push(jsonResponse(200, STUDY));
    renderWithQuery(<StudyPage />);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Conscience and the Holy Spirit' }),
    ).toBeTruthy();
    // BIB-24: the starting passage opens the reader in this study (ids only).
    fireEvent.click(screen.getByRole('tab', { name: 'Details' }));
    expect(screen.getByRole('link', { name: 'Romans 9:1' }).getAttribute('href')).toBe(
      `/bible?ref=${ROMANS.id}&study=${STUDY.id}`,
    );
    // The main question, under the title and among the study's details.
    expect(screen.getAllByText('What is conscience?')).toHaveLength(2);
  });

  it.each([
    ['active', `/studies/${STUDY_ID}/publish`],
    ['archived', `/studies/${STUDY_ID}/publish`],
    ['trashed', undefined],
  ])('offers Publish for a study that is %s', async (lifecycle, href) => {
    const purgeAt = lifecycle === 'trashed' ? '2026-12-01T12:00:00.000Z' : null;
    studyReplies.push(jsonResponse(200, { ...STUDY, lifecycle, purgeAt }));
    renderWithQuery(<StudyPage />);
    await screen.findByRole('heading', { level: 1, name: STUDY.title });
    expect(screen.queryByRole('link', { name: 'Publish' })?.getAttribute('href')).toBe(href);
  });

  it('opens the add form from the scene, and keeps what was typed when asked again', async () => {
    studyReplies.push(jsonResponse(200, STUDY));
    renderWithQuery(<StudyPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add node' }));
    expect(screen.getByRole('tab', { name: 'Nodes' }).getAttribute('aria-selected')).toBe('true');
    const thought = screen.getByRole('radio', { name: 'Thought' });
    expect(document.activeElement).toBe(thought);
    const text = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Text' });
    fireEvent.change(text, { target: { value: 'Half a thought' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Step' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add node' }));
    expect(document.activeElement).toBe(thought);
    expect(text.value).toBe('Half a thought');
  });

  const visits = () =>
    fetchMock.mock.calls
      .filter(([url]) => String(url).endsWith('/activity'))
      .map(([, init]) => JSON.parse((init as RequestInit).body as string) as unknown);

  it('reads a passage beside the study: one visit for what is opened, none for where it was left', async () => {
    studyReplies.push(
      jsonResponse(200, {
        ...STUDY,
        startingReference: { ...PSALM_3.reference, id: PSALM_3_ID, label: 'Psalms 3' },
      }),
    );
    renderWithQuery(<StudyPage />);
    // Nothing is loaded for a tab nobody has opened.
    const readTab = await screen.findByRole('tab', { name: 'Read' });
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/bible/'))).toBe(false);
    fireEvent.click(readTab);
    expect(await screen.findByRole('heading', { name: 'Psalms 3' })).toBeTruthy();
    expect(visits()).toStrictEqual([]);

    // A passage link opens here, focused, instead of leaving the study.
    fireEvent.click(screen.getByRole('tab', { name: 'Details' }));
    const link = screen.getByRole('link', { name: 'Psalms 3' });
    const followed = (init: MouseEventInit) =>
      link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init }));
    let left = true;
    act(() => void (left = followed({})));
    expect(left).toBe(false);
    expect(readTab.getAttribute('aria-selected')).toBe('true');
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Psalms 3' })),
    );
    await waitFor(() =>
      expect(visits()).toStrictEqual([
        {
          kind: 'visit',
          clientMutationId: expect.any(String) as string,
          occurredAt: expect.any(String) as string,
          referenceId: PSALM_3_ID,
          origin: { kind: 'study' },
          parentVisitEventId: null,
        },
      ]),
    );
    // In a new tab it is an ordinary link.
    fireEvent.click(screen.getByRole('tab', { name: 'Details' }));
    window.addEventListener('click', (event) => event.preventDefault(), { once: true });
    act(() => void followed({ metaKey: true }));
    expect(readTab.getAttribute('aria-selected')).toBe('false');
    expect(visits()).toHaveLength(1);
  });

  it('stays on the tab it reopened when another browser tab saves a different one', async () => {
    resumeReply = () => jsonResponse(200, RESUMED);
    studyReplies.push(jsonResponse(200, STUDY));
    const { queryClient } = renderWithQuery(<StudyPage />);
    const selected = (name: string) =>
      screen.getByRole('tab', { name }).getAttribute('aria-selected');
    await screen.findByRole('tab', { name: 'Thread' });
    await waitFor(() => expect(selected('Thread')).toBe('true'));

    const elsewhere = {
      ...RESUMED,
      viewState: { ...RESUMED.viewState, panes: { summary: true } },
    };
    resumeReply = () => jsonResponse(200, elsewhere);
    await act(() => queryClient.invalidateQueries({ queryKey: resumeQueryKey(STUDY.id) }));
    await waitFor(() =>
      expect(queryClient.getQueryData(resumeQueryKey(STUDY.id))).toStrictEqual(elsewhere),
    );
    expect(selected('Thread')).toBe('true');
  });

  it('reopens the tab last saved, not the one in an out-of-date copy', async () => {
    let answer: (response: Response) => void = () => undefined;
    resumeReply = () => new Promise((resolve) => (answer = resolve));
    studyReplies.push(jsonResponse(200, STUDY));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(resumeQueryKey(STUDY.id), {
      ...RESUMED,
      viewState: { ...RESUMED.viewState, panes: { summary: true } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <StudyPage />
      </QueryClientProvider>,
    );
    const selected = (name: string) =>
      screen.getByRole('tab', { name }).getAttribute('aria-selected');
    await screen.findByRole('tab', { name: 'Summary' });
    expect(selected('Summary')).toBe('true');
    act(() => answer(jsonResponse(200, RESUMED)));
    await waitFor(() => expect(selected('Thread')).toBe('true'));
  });

  it("opens the reader at the passage saved in the study's view state (BIB-34)", async () => {
    resumeReply = () => jsonResponse(200, RESUMED);
    studyReplies.push(jsonResponse(200, STUDY));
    const { queryClient } = renderWithQuery(<StudyPage />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Read' }));
    expect(await screen.findByRole('heading', { name: 'Psalms 4' })).toBeTruthy();
    expect(visits()).toStrictEqual([]);

    // Another tab reads on in this study: the text being read here stays.
    const readAt = (id: string) => ({
      ...RESUMED,
      viewState: { ...RESUMED.viewState, readerReferenceId: id },
    });
    const savedReader = () =>
      queryClient.getQueryData<ResumeResponse>(resumeQueryKey(STUDY.id))?.viewState
        .readerReferenceId;
    resumeReply = () => jsonResponse(200, readAt(PSALM_3_ID));
    await act(() => queryClient.invalidateQueries({ queryKey: resumeQueryKey(STUDY.id) }));
    await waitFor(() => expect(savedReader()).toBe(PSALM_3_ID));
    expect(screen.getByRole('heading', { name: 'Psalms 4' })).toBeTruthy();

    // Reading on here is a visit, each following the one before, and is where a return opens.
    queryClient.setQueryData(resumeQueryKey(STUDY.id), readAt(PSALM_4_ID));
    resumeReply = () => new Promise(() => undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Previous chapter: Psalms 3' }));
    expect(await screen.findByRole('heading', { name: 'Psalms 3' })).toBeTruthy();
    await waitFor(() => expect(savedReader()).toBe(PSALM_3_ID));
    // Home's card is read again rather than showing the passage before this one.
    await waitFor(() =>
      expect(queryClient.getQueryState(resumeQueryKey(STUDY.id))?.isInvalidated).toBe(true),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Next chapter: Psalms 4' }));
    await waitFor(() =>
      expect(
        visits().map((visit) => {
          const { referenceId, origin, parentVisitEventId } = visit as Record<string, unknown>;
          return { referenceId, origin, parentVisitEventId };
        }),
      ).toStrictEqual([
        {
          referenceId: PSALM_3_ID,
          origin: { kind: 'reader', referenceId: PSALM_4_ID },
          parentVisitEventId: null,
        },
        {
          referenceId: PSALM_4_ID,
          origin: { kind: 'reader', referenceId: PSALM_3_ID },
          parentVisitEventId: VISIT_ID,
        },
      ]),
    );
  });

  it('never records what was read while the study was archived, even once it is restored', async () => {
    const archived = {
      ...STUDY,
      lifecycle: 'archived',
      startingReference: { ...PSALM_3.reference, id: PSALM_3_ID, label: 'Psalms 3' },
    };
    studyReplies.push(jsonResponse(200, archived));
    const { queryClient } = renderWithQuery(<StudyPage />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Details' }));
    fireEvent.click(screen.getByRole('link', { name: 'Psalms 3' }));
    expect(await screen.findByRole('heading', { name: 'Psalms 3' })).toBeTruthy();
    act(
      () =>
        void queryClient.setQueryData(studyQueryKey(STUDY.id), {
          ...archived,
          lifecycle: 'active',
        }),
    );
    // The page has taken the change in.
    expect(await screen.findByText('In progress')).toBeTruthy();
    expect(visits()).toStrictEqual([]);
  });

  it('shows "None yet" for a blank study\'s passage, question and tags', async () => {
    studyReplies.push(
      jsonResponse(200, {
        ...STUDY,
        title: 'Untitled study',
        startingReference: null,
        mainQuestion: null,
        originalQuestion: null,
        branchId: null,
      }),
    );
    renderWithQuery(<StudyPage />);
    expect(await screen.findByRole('heading', { name: 'Untitled study' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Details' }));
    expect(screen.getAllByText('None yet')).toHaveLength(3);
  });

  it('shows the neutral unavailable state for a missing or foreign study, with no retry', async () => {
    studyReplies.push(jsonResponse(404, envelope('NOT_FOUND')));
    renderWithQuery(<StudyPage />);
    expect(
      await screen.findByRole('heading', { name: "This study isn't available." }),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.queryByText('server text, never shown')).toBeNull();
  });

  it('offers Retry when loading fails, and shows the study once it loads', async () => {
    studyReplies.push(new TypeError('Failed to fetch'), jsonResponse(200, STUDY));
    renderWithQuery(<StudyPage />);
    expect((await screen.findByRole('alert')).textContent).toContain("Couldn't load this study.");
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Conscience and the Holy Spirit' })).toBeTruthy(),
    );
  });
});
