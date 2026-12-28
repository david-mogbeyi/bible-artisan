import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EDITION_ID } from '@/test/bible-fixtures';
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

let studyReplies: Array<Response | Error>;
/** `GET /resume` (BIB-34): the saved view state, or none (404) by default. */
let resumeReply: () => Response;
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
    fireEvent.click(screen.getByRole('tab', { name: 'Study' }));
    expect(screen.getByRole('link', { name: 'Romans 9:1' }).getAttribute('href')).toBe(
      `/bible?ref=${ROMANS.id}&study=${STUDY.id}`,
    );
    // The main question, under the title and among the study's details.
    expect(screen.getAllByText('What is conscience?')).toHaveLength(2);
    fireEvent.click(screen.getByRole('tab', { name: 'Read' }));
    expect(screen.getByRole('link', { name: 'Read in this study' }).getAttribute('href')).toBe(
      `/bible?ref=${ROMANS.id}&study=${STUDY.id}`,
    );
  });

  it("opens the reader at the passage saved in the study's view state (BIB-34)", async () => {
    const JOHN_ID = '99999999-2222-4333-8444-555555555555';
    resumeReply = () =>
      jsonResponse(200, {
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
          readerReferenceId: JOHN_ID,
          viewport: { x: 10, y: 20, zoom: 1.5 },
          panes: { thread: true },
          contextSavedAt: null,
        },
      });
    studyReplies.push(jsonResponse(200, STUDY));
    renderWithQuery(<StudyPage />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Read' }));
    await waitFor(() =>
      expect(screen.getByRole('link', { name: 'Read in this study' }).getAttribute('href')).toBe(
        `/bible?ref=${JOHN_ID}&study=${STUDY.id}`,
      ),
    );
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
    fireEvent.click(screen.getByRole('tab', { name: 'Study' }));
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
