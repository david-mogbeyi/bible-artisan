import type { GraphResponse, StudyResponse } from '@bible-artisan/contracts';
import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CLAUDE_POLL_MS } from '@/lib/claude';
import { jsonResponse, renderWithQuery, textOf } from '@/test/render';
import { GraphSection } from './graph-section';

const id = (n: number) => `${n}0000000-2222-4333-8444-555555555555`;
const [STUDY_ID, DEUT, ISAIAH] = [1, 2, 3].map(id) as [string, string, string];
const T = '2026-12-30T09:00:00.000Z';

const STUDY: StudyResponse = {
  id: STUDY_ID,
  title: 'A heart to know',
  description: null,
  lifecycle: 'active',
  pinned: false,
  revision: 4,
  contentRevision: 3,
  startingReference: null,
  mainQuestion: null,
  originalQuestion: null,
  tags: [],
  branchId: null,
  purgeAt: null,
  createdAt: T,
};
const passage = (nodeId: string, label: string): GraphResponse['nodes'][number] => ({
  id: nodeId,
  type: 'scripture',
  origin: 'scripture',
  label,
  status: null,
  observationKind: null,
  referenceId: nodeId,
  canonicalNodeId: null,
  established: false,
  evidenceIncomplete: false,
  revision: 1,
  createdAt: T,
  updatedAt: T,
});

let connected: boolean;
let contentRevision: number;
let nodes: GraphResponse['nodes'];
let asked: string[];

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  connected = true;
  contentRevision = 3;
  nodes = [passage(DEUT, 'Deuteronomy 29:4')];
  asked = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string) => {
      const path = input.replace(/^.*\/v1/, '').replace(`/studies/${STUDY_ID}`, '/study');
      asked.push(path);
      if (path === '/me/claude') {
        return Promise.resolve(
          jsonResponse(200, { connected, connectedAt: connected ? T : null, lastUsedAt: null }),
        );
      }
      if (path === '/study') {
        return Promise.resolve(jsonResponse(200, { ...STUDY, contentRevision }));
      }
      return Promise.resolve(
        jsonResponse(200, {
          studyId: STUDY_ID,
          contentRevision,
          viewRevision: 1,
          nodes,
          edges: [],
          branches: [],
          positions: [{ nodeId: DEUT, x: 0, y: 0 }],
          pictures: [],
        }),
      );
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const drawn = (nodeId: string) =>
  document.querySelector<HTMLElement>(`.react-flow__node[data-id="${nodeId}"]`);
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const times = (path: string) => asked.filter((one) => one === path).length;

it('draws what Claude adds while the study is open, as nodes like any other', async () => {
  renderWithQuery(<GraphSection study={STUDY} />);
  await waitFor(() => expect(drawn(DEUT)).toBeTruthy());
  await wait(CLAUDE_POLL_MS * 2);
  // Nothing new: only the revision was asked for again.
  expect(times('/study/graph')).toBe(1);

  nodes = [...nodes, passage(ISAIAH, 'Isaiah 6:9–10')];
  contentRevision = 4;
  await wait(CLAUDE_POLL_MS);
  await waitFor(() => expect(drawn(ISAIAH)).toBeTruthy());
  expect(textOf(drawn(ISAIAH))).toBe('ScriptureIsaiah 6:9–10');
  expect(await screen.findByText('1 new node in your study.')).toBeTruthy();
  await wait(CLAUDE_POLL_MS * 2);
  expect(times('/study/graph')).toBe(2);
});

it('draws into a study that has no nodes yet', async () => {
  nodes = [];
  renderWithQuery(<GraphSection study={STUDY} />);
  await waitFor(() => expect(times('/study')).toBeGreaterThan(0));
  nodes = [passage(ISAIAH, 'Isaiah 6:9–10')];
  contentRevision = 4;
  await wait(CLAUDE_POLL_MS);
  await waitFor(() => expect(drawn(ISAIAH)).toBeTruthy());
});

it('asks for nothing again when Claude is not connected', async () => {
  connected = false;
  renderWithQuery(<GraphSection study={STUDY} />);
  await waitFor(() => expect(drawn(DEUT)).toBeTruthy());
  await wait(CLAUDE_POLL_MS * 3);
  expect([times('/study'), times('/study/graph')]).toStrictEqual([0, 1]);
});

it('says nothing of a node this page added itself', async () => {
  const { queryClient } = renderWithQuery(<GraphSection study={STUDY} />);
  await waitFor(() => expect(drawn(DEUT)).toBeTruthy());
  await waitFor(() => expect(times('/study')).toBeGreaterThan(0));
  nodes = [...nodes, passage(ISAIAH, 'Isaiah 6:9–10')];
  contentRevision = 4;
  await act(() => queryClient.invalidateQueries({ queryKey: ['studies', STUDY_ID, 'graph'] }));
  await waitFor(() => expect(drawn(ISAIAH)).toBeTruthy());
  await wait(CLAUDE_POLL_MS * 2);
  expect(screen.queryByText('1 new node in your study.')).toBeNull();
  expect(times('/study/graph')).toBe(2);
});
