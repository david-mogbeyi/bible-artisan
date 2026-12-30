import type { GraphResponse, StudyResponse } from '@bible-artisan/contracts';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NODES_COPY, NodesSection } from '@/components/nodes/nodes-section';
import { useGraphViewStore } from '@/lib/graph-store';
import { expectNoA11yViolations } from '@/test/axe';
import { jsonResponse, renderWithQuery, textOf } from '@/test/render';
import { ViewStateSaver } from '@/components/studies/view-state-saver';
import { GRAPH_COPY, GraphSection, REPLAY_STEP_MS } from './graph-section';
import { POSITION_SAVE_DEBOUNCE_MS } from './use-position-saver';

const STUDY_ID = 'aaaaaaaa-2222-4333-8444-555555555555';
const Q = '10000000-2222-4333-8444-555555555555';
const O = '20000000-2222-4333-8444-555555555555';
const S = '30000000-2222-4333-8444-555555555555';
const E1 = '90000000-2222-4333-8444-555555555555';
const T = '2026-10-02T12:00:00.000Z';

const STUDY: StudyResponse = {
  id: STUDY_ID,
  title: 'Conscience',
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

const summary = (id: string, type: string, label: string, extra: Record<string, unknown> = {}) => ({
  id,
  type,
  origin: type === 'source' ? 'external' : 'user',
  label,
  status: type === 'question' ? 'open' : null,
  observationKind: type === 'observation' ? 'textual_observation' : null,
  referenceId: null,
  canonicalNodeId: null,
  established: false,
  evidenceIncomplete: false,
  revision: 1,
  createdAt: T,
  updatedAt: T,
  ...extra,
});

const NODES = [
  summary(Q, 'question', 'What is conscience?'),
  summary(O, 'observation', 'Paul appeals to conscience'),
  summary(S, 'source', 'A commentary'),
];

const GRAPH: GraphResponse = {
  studyId: STUDY_ID,
  contentRevision: 3,
  viewRevision: 5,
  nodes: NODES as GraphResponse['nodes'],
  edges: [{ id: E1, sourceNodeId: O, targetNodeId: Q, type: 'supports', origin: 'user' }],
  branches: [
    {
      id: '40000000-2222-4333-8444-555555555555',
      rootNodeId: Q,
      memberNodeIds: [],
      revision: 1,
      createdAt: T,
    },
  ],
  positions: [
    { nodeId: Q, x: 0, y: 0 },
    { nodeId: O, x: 0, y: 200 },
    { nodeId: S, x: 300, y: 0 },
  ],
  pictures: [],
};

type Reply = Response | Error | Promise<Response>;
/** Graph reads in order; the last one answers every later read (each a fresh Response). */
let graphReplies: (() => Reply)[];
let graphReads: number;
let patchReplies: Reply[];
let fetchMock: ReturnType<typeof vi.fn>;
/** View-state saves sent (tests that render ViewStateSaver). */
let viewStateSaves = 0;

function reply(next: Reply | undefined, what: string): Promise<Response> {
  if (!next) throw new Error(`unexpected ${what}`);
  return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
}

beforeEach(() => {
  graphReplies = [];
  graphReads = 0;
  patchReplies = [];
  viewStateSaves = 0;
  fetchMock = vi.fn((input: string, init?: RequestInit) => {
    const path = input.replace(/^.*\/v1/, '');
    if (path === `/studies/${STUDY_ID}/graph`) {
      const next = graphReplies[Math.min(graphReads, graphReplies.length - 1)];
      graphReads += 1;
      return reply(next?.(), 'graph');
    }
    if (path === `/studies/${STUDY_ID}/positions` && init?.method === 'PATCH') {
      return reply(patchReplies.shift(), 'position save');
    }
    if (path === `/studies/${STUDY_ID}/view-state` && init?.method === 'PATCH') {
      // Answered a moment later: still in flight while a pagehide handler runs.
      viewStateSaves += 1;
      return new Promise<Response>((_resolve, rejectSave) => {
        setTimeout(() => rejectSave(new TypeError('network')), 0);
      });
    }
    if (path === `/studies/${STUDY_ID}/nodes`) {
      return Promise.resolve(jsonResponse(200, { items: NODES }));
    }
    const detail = /\/nodes\/([0-9a-f-]+)$/.exec(path)?.[1];
    if (detail) {
      const node = NODES.find((n) => n.id === detail);
      return Promise.resolve(
        jsonResponse(200, {
          id: detail,
          studyId: STUDY_ID,
          origin: node?.origin,
          canonicalNodeId: null,
          established: false,
          evidenceIncomplete: false,
          revision: 1,
          createdAt: T,
          updatedAt: T,
          ...(node?.type === 'question'
            ? { type: 'question', text: node.label, status: 'open' }
            : node?.type === 'observation'
              ? {
                  type: 'observation',
                  text: node.label,
                  observationKind: 'textual_observation',
                  establishedAt: null,
                  derivedFromNote: null,
                }
              : {
                  type: 'source',
                  source: { title: node?.label, url: 'https://example.test/c' },
                }),
        }),
      );
    }
    if (path.startsWith(`/studies/${STUDY_ID}/edges`)) {
      return Promise.resolve(jsonResponse(200, { items: [] }));
    }
    throw new Error(`unexpected fetch ${path}`);
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 });
});

/** The position saves sent: their bodies and Idempotency-Keys. */
function saves(): { body: unknown; key: string }[] {
  return (fetchMock.mock.calls as [string, RequestInit | undefined][])
    .filter(([, init]) => init?.method === 'PATCH')
    .map(([, init]) => ({
      body: JSON.parse(init?.body as string) as unknown,
      key: (init?.headers as Record<string, string>)['Idempotency-Key'] as string,
    }));
}

const OBS = 'Observation: Paul appeals to conscience, Textual observation';
const canvas = () => screen.getByRole('group', { name: 'Study graph' });
/** A canvas node by its accessible name (type, label and status as text). */
const canvasNode = (name: string | RegExp) => within(canvas()).getByRole('group', { name });
const status = () => screen.getByText(/^Showing \d+ of \d+ nodes/);
/** The canvas's accessible description: the text of every element its aria-describedby names. */
const description = () =>
  (canvas().getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((idRef) => document.getElementById(idRef)?.textContent ?? '')
    .join(' ');

async function openGraph(study: StudyResponse = STUDY, graph: GraphResponse = GRAPH) {
  graphReplies.push(() => jsonResponse(200, graph));
  const view = renderWithQuery(
    <>
      <GraphSection study={study} />
      <NodesSection study={study} onReload={() => Promise.resolve()} />
    </>,
  );
  await screen.findByRole('group', { name: 'Study graph' });
  return view;
}

describe('GraphSection (BIB-28)', () => {
  it('shows a loading status, then every node with its type, label and status as text, and each relationship in words', async () => {
    let answer!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => (answer = resolve));
    graphReplies.push(() => pending);
    renderWithQuery(<GraphSection study={STUDY} />);
    expect(textOf(screen.getByRole('status'))).toContain(GRAPH_COPY.loading);
    act(() => answer(jsonResponse(200, GRAPH)));
    const question = await within(
      await screen.findByRole('group', { name: 'Study graph' }),
    ).findByRole('group', { name: 'Question: What is conscience?, Open' });
    expect(textOf(question)).toContain('Question');
    expect(textOf(question)).toContain('What is conscience?');
    // The reader's own items say nothing about whose they are; anything else does.
    expect(textOf(question)).not.toContain('You');
    expect(textOf(question)).toContain('Open');
    expect(textOf(question)).toContain('Branch root');
    expect(textOf(canvasNode(OBS))).toContain('Textual observation');
    expect(within(canvas()).getByText('supports')).toBeTruthy();
    expect(textOf(status())).toContain('Showing 3 of 3 nodes');
    await expectNoA11yViolations(document.body);
    // BIB-53: one step past every node and edge Tab stop.
    fireEvent.click(screen.getByRole('button', { name: GRAPH_COPY.skipCanvas }));
    expect(textOf(document.activeElement)).toBe(GRAPH_COPY.afterCanvas);
  });

  it('says when the graph cannot load, offers Retry, and leaves the Nodes list working', async () => {
    graphReplies.push(() =>
      jsonResponse(503, { code: 'UNAVAILABLE', message: 'x', retryable: true, correlationId: 'x' }),
    );
    renderWithQuery(
      <>
        <GraphSection study={STUDY} />
        <NodesSection study={STUDY} onReload={() => Promise.resolve()} />
      </>,
    );
    expect(
      await screen.findByText(/Couldn't load the graph\. The Nodes tab still has everything\./),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
    expect(await screen.findByRole('button', { name: /What is conscience\?/ })).toBeTruthy();
  });

  it('shows the empty state without a canvas', async () => {
    graphReplies.push(() =>
      jsonResponse(200, { ...GRAPH, nodes: [], edges: [], branches: [], positions: [] }),
    );
    renderWithQuery(<GraphSection study={STUDY} />);
    expect(await screen.findByText(GRAPH_COPY.empty)).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Study graph' })).toBeNull();
  });

  it('shares one selection with the Nodes list, in both directions, and says it in text', async () => {
    await openGraph();
    fireEvent.click(canvasNode('Question: What is conscience?, Open'));
    const listed = await screen.findByRole('button', {
      name: /What is conscience\?/,
      pressed: true,
    });
    expect(listed).toBeTruthy();
    expect(textOf(canvasNode('Question: What is conscience?, Open'))).toContain('Selected');
    expect(textOf(status())).toContain('1 selected');

    fireEvent.click(screen.getByRole('button', { name: /Paul appeals to conscience/ }));
    await waitFor(() => expect(textOf(canvasNode(OBS))).toContain('Selected'));
    expect(textOf(canvasNode('Question: What is conscience?, Open'))).not.toContain('Selected');

    // Escape clears the selection.
    fireEvent.keyDown(canvasNode(OBS), { key: 'Escape' });
    await waitFor(() => expect(textOf(status())).not.toContain('selected'));
  });

  it('saves an arrow-key move once, 300 ms after it ends, with only the moved node and the view revision, then says "Layout saved"', async () => {
    patchReplies.push(jsonResponse(200, { viewRevision: 6, lastEventSequence: '9' }));
    await openGraph();
    const node = canvasNode('Question: What is conscience?, Open');
    node.focus();
    fireEvent.keyDown(node, { key: 'Enter' });
    await waitFor(() =>
      expect(textOf(canvasNode('Question: What is conscience?, Open'))).toContain('Selected'),
    );
    fireEvent.keyDown(canvasNode('Question: What is conscience?, Open'), { key: 'ArrowRight' });
    fireEvent.keyDown(canvasNode('Question: What is conscience?, Open'), { key: 'ArrowRight' });
    expect(saves()).toStrictEqual([]);
    expect(await screen.findByText('Layout saved')).toBeTruthy();
    expect(saves()).toStrictEqual([
      {
        body: { expectedRevision: 5, positions: [{ nodeId: Q, x: 260, y: 0 }] },
        key: expect.stringMatching(/^[0-9a-f-]{36}$/) as string,
      },
    ]);
  });

  it("keeps the places the scene chose after the user's own move, and never over a place saved elsewhere", async () => {
    const elsewhere = { nodeId: O, x: 1300, y: 750 };
    patchReplies.push(
      jsonResponse(200, { viewRevision: 6, lastEventSequence: '9' }),
      jsonResponse(200, { viewRevision: 9, lastEventSequence: '12' }),
      jsonResponse(200, { viewRevision: 10, lastEventSequence: '13' }),
    );
    // Opened before another tab placed O: only Q has a place here.
    await openGraph(STUDY, { ...GRAPH, positions: GRAPH.positions.slice(0, 1) });
    graphReplies.push(() =>
      jsonResponse(200, {
        ...GRAPH,
        viewRevision: 8,
        positions: [{ nodeId: Q, x: 130, y: 0 }, elsewhere],
      }),
    );
    const question = 'Question: What is conscience?, Open';
    fireEvent.keyDown(canvasNode(question), { key: 'Enter' });
    await waitFor(() => expect(textOf(canvasNode(question))).toContain('Selected'));
    fireEvent.keyDown(canvasNode(question), { key: 'ArrowRight' });
    await waitFor(() => expect(saves()).toHaveLength(2));
    const sent = (index: number) => {
      const body = saves()[index]?.body as {
        expectedRevision: number;
        positions: { nodeId: string }[];
      };
      return [body.expectedRevision, body.positions.map((p) => p.nodeId)];
    };
    expect(sent(0)).toStrictEqual([5, [Q]]);
    // The graph was read again: O has a place now, so only S is given one.
    expect(sent(1)).toStrictEqual([8, [S]]);
    // From then on only what moves.
    fireEvent.keyDown(canvasNode(question), { key: 'ArrowRight' });
    await waitFor(() => expect(saves()).toHaveLength(3));
    expect(sent(2)).toStrictEqual([9, [Q]]);
    expect(await screen.findByText('Layout saved')).toBeTruthy();
  });

  it('comes back from List View where the scene was left', async () => {
    await openGraph();
    const camera = () =>
      document.querySelector<HTMLElement>('.react-flow__viewport')?.style.transform;
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    await waitFor(() => expect(camera()).not.toContain('translate(0px,0px)'));
    const before = camera();
    fireEvent.click(screen.getByRole('button', { name: 'List' }));
    expect(camera()).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 'Graph' }));
    await waitFor(() => expect(camera()).toBe(before));
  });

  it('opens where the scene was left, unless that would not show the current node', async () => {
    const camera = () =>
      document.querySelector<HTMLElement>('.react-flow__viewport')?.style.transform;
    const open = async (savedViewport: { x: number; y: number; zoom: number }) => {
      graphReplies.push(() => jsonResponse(200, GRAPH));
      const view = renderWithQuery(
        <GraphSection study={STUDY} savedViewport={savedViewport} openedNodeId={Q} />,
      );
      await screen.findByRole('group', { name: 'Study graph' });
      await waitFor(() => expect(camera()).toBeTruthy());
      return view;
    };
    const kept = await open({ x: 120, y: 90, zoom: 0.5 });
    await waitFor(() => expect(camera()).toBe('translate(120px,90px) scale(0.5)'));
    kept.unmount();
    // Saved on another screen: everything would be out of sight.
    await open({ x: -9000, y: -9000, zoom: 0.5 });
    await waitFor(() => expect(camera()).not.toContain('translate(0px,0px)'));
    expect(camera()).not.toContain('-9000px');
  });

  it('describes nodes and edges as this canvas works (Delete asks first, and only about items), announces a move without stale coordinates (BIB-53)', async () => {
    patchReplies.push(jsonResponse(200, { viewRevision: 6, lastEventSequence: '9' }));
    await openGraph();
    const described = (element: Element) =>
      (element.getAttribute('aria-describedby') ?? '')
        .split(' ')
        .map((idRef) => document.getElementById(idRef)?.textContent ?? '')
        .join(' ');
    const node = canvasNode('Question: What is conscience?, Open');
    expect(described(node)).toBe(
      'Enter or Space selects this node and opens it in the Nodes tab. Arrow keys then move it. Delete asks before deleting it. Shift+F10 opens its quick actions. Escape clears the selection.',
    );
    const edge = canvas().querySelector('.react-flow__edge');
    expect(edge && described(edge)).toBe(
      'A relationship. Change or remove it from either node in the Nodes tab.',
    );
    node.focus();
    fireEvent.keyDown(node, { key: 'Enter' });
    await waitFor(() =>
      expect(textOf(canvasNode('Question: What is conscience?, Open'))).toContain('Selected'),
    );
    fireEvent.keyDown(canvasNode('Question: What is conscience?, Open'), { key: 'ArrowRight' });
    const live = canvas().querySelector('[aria-live="assertive"]');
    await waitFor(() => expect(live?.textContent).toBe('Moved right.'));
    await screen.findByText('Layout saved');
  });

  it('after a stale view revision refetches the graph and resends the same positions once with the new revision and a new key', async () => {
    patchReplies.push(
      jsonResponse(409, {
        code: 'REVISION_CONFLICT',
        message: 'Revision conflict',
        retryable: false,
        correlationId: 'x',
        currentRevision: 7,
      }),
      jsonResponse(200, { viewRevision: 8, lastEventSequence: '12' }),
    );
    await openGraph();
    graphReplies.push(() => jsonResponse(200, { ...GRAPH, viewRevision: 7 }));
    const node = canvasNode('Question: What is conscience?, Open');
    fireEvent.keyDown(node, { key: 'Enter' });
    await waitFor(() =>
      expect(textOf(canvasNode('Question: What is conscience?, Open'))).toContain('Selected'),
    );
    fireEvent.keyDown(canvasNode('Question: What is conscience?, Open'), { key: 'ArrowDown' });
    expect(await screen.findByText('Layout saved')).toBeTruthy();
    const [first, second] = saves();
    expect(first?.body).toStrictEqual({
      expectedRevision: 5,
      positions: [{ nodeId: Q, x: 0, y: 37.5 }],
    });
    expect(second?.body).toStrictEqual({
      expectedRevision: 7,
      positions: [{ nodeId: Q, x: 0, y: 37.5 }],
    });
    expect(second?.key).not.toBe(first?.key);
    expect(saves()).toHaveLength(2);
  });

  it('holds a later move while a conflict is refetching and resending, then saves it on the newer revision', async () => {
    const conflict = jsonResponse(409, {
      code: 'REVISION_CONFLICT',
      message: 'Revision conflict',
      retryable: false,
      correlationId: 'x',
      currentRevision: 7,
    });
    patchReplies.push(
      conflict,
      jsonResponse(200, { viewRevision: 8, lastEventSequence: '12' }),
      jsonResponse(200, { viewRevision: 9, lastEventSequence: '13' }),
    );
    await openGraph();
    let answer!: (response: Response) => void;
    const refetch = new Promise<Response>((resolve) => (answer = resolve));
    graphReplies.push(
      () => refetch,
      () => jsonResponse(200, { ...GRAPH, viewRevision: 9 }),
    );
    fireEvent.keyDown(canvasNode('Question: What is conscience?, Open'), { key: 'Enter' });
    fireEvent.keyDown(canvasNode('Question: What is conscience?, Open'), { key: 'ArrowDown' });
    await waitFor(() => expect(graphReads).toBe(2));

    // Another move while the refetch is still open: its debounce passes, but nothing is sent.
    fireEvent.keyDown(canvasNode(OBS), { key: 'Enter' });
    fireEvent.keyDown(canvasNode(OBS), { key: 'ArrowDown' });
    await act(() => new Promise((resolve) => setTimeout(resolve, 400)));
    expect(saves()).toHaveLength(1);

    act(() => answer(jsonResponse(200, { ...GRAPH, viewRevision: 7 })));
    await waitFor(() => expect(saves()).toHaveLength(3));
    expect(saves().map((s) => s.body)).toStrictEqual([
      { expectedRevision: 5, positions: [{ nodeId: Q, x: 0, y: 37.5 }] },
      { expectedRevision: 7, positions: [{ nodeId: Q, x: 0, y: 37.5 }] },
      { expectedRevision: 8, positions: [{ nodeId: O, x: 0, y: 225 }] },
    ]);
    expect(await screen.findByText('Layout saved')).toBeTruthy();
  });

  it('stops saying "Layout saved" as soon as a new move is waiting to be saved', async () => {
    patchReplies.push(
      jsonResponse(200, { viewRevision: 6, lastEventSequence: '9' }),
      jsonResponse(200, { viewRevision: 7, lastEventSequence: '10' }),
    );
    await openGraph();
    fireEvent.keyDown(canvasNode('Question: What is conscience?, Open'), { key: 'Enter' });
    fireEvent.keyDown(canvasNode('Question: What is conscience?, Open'), { key: 'ArrowDown' });
    expect(await screen.findByText('Layout saved')).toBeTruthy();
    fireEvent.keyDown(canvasNode('Question: What is conscience?, Open'), { key: 'ArrowDown' });
    expect(screen.queryByText('Layout saved')).toBeNull();
    expect(screen.getByText('Saving layout…')).toBeTruthy();
    expect(await screen.findByText('Layout saved')).toBeTruthy();
  });

  it('a second conflict in a row keeps the position unsaved and queued, offers Reload, and never says "Layout saved" until it is saved', async () => {
    const conflict = () =>
      jsonResponse(409, {
        code: 'REVISION_CONFLICT',
        message: 'x',
        retryable: false,
        correlationId: 'x',
        currentRevision: 9,
      });
    patchReplies.push(conflict(), conflict());
    await openGraph();
    fireEvent.keyDown(canvasNode('Question: What is conscience?, Open'), { key: 'Enter' });
    await waitFor(() =>
      expect(textOf(canvasNode('Question: What is conscience?, Open'))).toContain('Selected'),
    );
    fireEvent.keyDown(canvasNode('Question: What is conscience?, Open'), { key: 'ArrowLeft' });
    expect(
      await screen.findByText("Couldn't save the layout: it changed in another tab."),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
    expect(saves()).toHaveLength(2);
    expect(screen.queryByText('Layout saved')).toBeNull();

    // Moving another node later saves it together with the still-unsaved one.
    patchReplies.push(jsonResponse(200, { viewRevision: 10, lastEventSequence: '20' }));
    fireEvent.click(canvasNode(OBS));
    await waitFor(() => expect(textOf(canvasNode(OBS))).toContain('Selected'));
    fireEvent.keyDown(canvasNode(OBS), { key: 'ArrowRight' });
    expect(await screen.findByText('Layout saved')).toBeTruthy();
    expect(saves()).toHaveLength(3);
    const third = saves()[2]?.body as { positions: { nodeId: string }[] };
    expect(third.positions.map((p) => p.nodeId).sort()).toStrictEqual([Q, O].sort());
  });

  it('settles the indicator when every node a save carried was deleted elsewhere', async () => {
    patchReplies.push(
      jsonResponse(404, { code: 'NOT_FOUND', message: 'x', retryable: false, correlationId: 'x' }),
    );
    await openGraph();
    graphReplies.push(() =>
      jsonResponse(200, {
        ...GRAPH,
        nodes: GRAPH.nodes.filter((n) => n.id !== Q),
        edges: [],
        branches: [],
        positions: GRAPH.positions.filter((p) => p.nodeId !== Q),
      }),
    );
    fireEvent.keyDown(canvasNode('Question: What is conscience?, Open'), { key: 'Enter' });
    await waitFor(() =>
      expect(textOf(canvasNode('Question: What is conscience?, Open'))).toContain('Selected'),
    );
    fireEvent.keyDown(canvasNode('Question: What is conscience?, Open'), { key: 'ArrowRight' });
    expect(await screen.findByText('Some moved nodes were removed elsewhere.')).toBeTruthy();
    expect(screen.queryByText('Saving layout…')).toBeNull();
    expect(saves()).toHaveLength(1);
  });

  it('sends a move at once when the canvas unmounts within 300 ms of it', async () => {
    patchReplies.push(jsonResponse(200, { viewRevision: 6, lastEventSequence: '9' }));
    const view = await openGraph();
    fireEvent.keyDown(canvasNode('Question: What is conscience?, Open'), { key: 'Enter' });
    await waitFor(() =>
      expect(textOf(canvasNode('Question: What is conscience?, Open'))).toContain('Selected'),
    );
    fireEvent.keyDown(canvasNode('Question: What is conscience?, Open'), { key: 'ArrowRight' });
    expect(saves()).toStrictEqual([]);
    view.unmount();
    expect(saves()).toStrictEqual([
      {
        body: { expectedRevision: 5, positions: [{ nodeId: Q, x: 130, y: 0 }] },
        key: expect.stringMatching(/^[0-9a-f-]{36}$/) as string,
      },
    ]);
    const patch = (fetchMock.mock.calls as [string, RequestInit | undefined][]).find(
      ([, init]) => init?.method === 'PATCH',
    );
    expect(patch?.[1]?.keepalive).toBe(true);
  });

  it('sends a queued move before a waiting view-state save when the page is hidden, so the move is not left behind it', async () => {
    graphReplies.push(() => jsonResponse(200, GRAPH));
    // As on the study page: the view-state saver comes first, so its pagehide listener is older.
    renderWithQuery(
      <>
        <ViewStateSaver studyId={STUDY_ID} active openedNodeId={null} openedBranchId={null} />
        <GraphSection study={STUDY} />
      </>,
    );
    await screen.findByRole('group', { name: 'Study graph' });
    // Selecting the node queues a view-state save (800 ms); the move queues a position save.
    fireEvent.keyDown(canvasNode('Question: What is conscience?, Open'), { key: 'Enter' });
    await waitFor(() =>
      expect(textOf(canvasNode('Question: What is conscience?, Open'))).toContain('Selected'),
    );
    fireEvent.keyDown(canvasNode('Question: What is conscience?, Open'), { key: 'ArrowRight' });
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    // Synchronously, as the page goes: a request still waiting in the view lane never leaves.
    const sent = (fetchMock.mock.calls as [string, RequestInit | undefined][])
      .filter(([, init]) => init?.method === 'PATCH')
      .map(([url, init]) => ({
        path: url.replace(/^.*\/v1/, ''),
        body: JSON.parse(init?.body as string) as unknown,
        keepalive: init?.keepalive,
      }));
    expect(sent[0]).toStrictEqual({
      path: `/studies/${STUDY_ID}/positions`,
      body: { expectedRevision: 5, positions: [{ nodeId: Q, x: 130, y: 0 }] },
      keepalive: true,
    });
    // The view-state save follows once the move settles, leaving the study's view lane idle.
    await waitFor(() => expect(viewStateSaves).toBe(1));
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  });

  it('sends queued moves when the page is hidden, and asks before leaving while a save is held for Retry', async () => {
    patchReplies.push(new TypeError('network'));
    await openGraph();
    fireEvent.keyDown(canvasNode('Question: What is conscience?, Open'), { key: 'Enter' });
    await waitFor(() =>
      expect(textOf(canvasNode('Question: What is conscience?, Open'))).toContain('Selected'),
    );
    fireEvent.keyDown(canvasNode('Question: What is conscience?, Open'), { key: 'ArrowDown' });
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(saves()).toHaveLength(1);
    expect(await screen.findByText('Layout not saved.')).toBeTruthy();
    const leaving = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(leaving);
    expect(leaving.defaultPrevented).toBe(true);
  });

  it('saves an applied arrangement in one request together with moves still waiting', async () => {
    patchReplies.push(jsonResponse(200, { viewRevision: 6, lastEventSequence: '9' }));
    await openGraph();
    const source = /^Source: A commentary/;
    fireEvent.click(canvasNode(source));
    await waitFor(() => expect(textOf(canvasNode(source))).toContain('Selected'));
    // Hold the move's 300 ms debounce with fake timers: on a busy machine the selection steps
    // below can take longer than that in real time, and the move would then go out on its own.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.keyDown(canvasNode(source), { key: 'ArrowRight' });
    fireEvent.keyUp(canvasNode(source), { key: 'ArrowRight' });
    // Within the 300 ms debounce, arrange two other nodes. (waitFor needs real timers, so each
    // step settles by running whatever is due now on the held clock, inside act.)
    const settle = () => act(() => vi.advanceTimersByTimeAsync(0));
    fireEvent.click(canvasNode('Question: What is conscience?, Open'));
    await settle();
    expect(textOf(canvasNode('Question: What is conscience?, Open'))).toContain('Selected');
    fireEvent.keyDown(document, { key: 'Shift' });
    fireEvent.click(canvasNode(OBS), { shiftKey: true });
    fireEvent.keyUp(document, { key: 'Shift' });
    await settle();
    expect(textOf(status())).toContain('2 selected');
    fireEvent.click(screen.getByRole('button', { name: 'Arrange selection' }));
    expect(saves()).toStrictEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    // Apply sends at once and cancels the move's debounce; run anything due now, then go real.
    await settle();
    vi.useRealTimers();
    expect(await screen.findByText('Layout saved')).toBeTruthy();
    expect(saves()).toHaveLength(1);
    const sent = saves()[0]?.body as { positions: { nodeId: string }[] };
    expect(sent.positions.map((p) => p.nodeId).sort()).toStrictEqual([Q, O, S].sort());
  });

  it('keeps the canvas when a background refresh fails, with a non-blocking Retry', async () => {
    const view = await openGraph();
    graphReplies.push(
      () =>
        jsonResponse(503, {
          code: 'UNAVAILABLE',
          message: 'x',
          retryable: true,
          correlationId: 'x',
        }),
      () => jsonResponse(200, GRAPH),
    );
    await act(() => view.queryClient.refetchQueries({ queryKey: ['studies', STUDY_ID, 'graph'] }));
    const alert = await screen.findByRole('alert');
    expect(textOf(alert)).toContain(GRAPH_COPY.refreshFailed);
    expect(canvasNode('Question: What is conscience?, Open')).toBeTruthy();
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(canvasNode('Question: What is conscience?, Open')).toBeTruthy();
  });

  it('keeps an unsaved node edit open when the canvas selection is cleared, and closes it once cancelled', async () => {
    await openGraph();
    fireEvent.click(canvasNode(OBS));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByRole('textbox', { name: /^Text/ }), {
      target: { value: 'An unsaved thought' },
    });
    fireEvent.keyDown(canvasNode(OBS), { key: 'Escape' });
    await waitFor(() => expect(textOf(status())).not.toContain('selected'));
    expect(screen.getByText(NODES_COPY.held)).toBeTruthy();
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: /^Text/ }).value).toBe(
      'An unsaved thought',
    );
    // Picking another node on the canvas keeps it open too.
    fireEvent.click(canvasNode('Question: What is conscience?, Open'));
    await waitFor(() =>
      expect(textOf(canvasNode('Question: What is conscience?, Open'))).toContain('Selected'),
    );
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: /^Text/ }).value).toBe(
      'An unsaved thought',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('heading', { name: 'Question' })).toBeTruthy();
    expect(screen.queryByText(NODES_COPY.held)).toBeNull();
  });

  it('selects the ?node= node on the canvas too, and a cleared selection does not bring it back', async () => {
    graphReplies.push(() => jsonResponse(200, GRAPH));
    renderWithQuery(
      <>
        <GraphSection study={STUDY} />
        <NodesSection study={STUDY} onReload={() => Promise.resolve()} initialNodeId={O} />
      </>,
    );
    expect(await screen.findByRole('heading', { name: 'Observation' })).toBeTruthy();
    await waitFor(() => expect(textOf(canvasNode(OBS))).toContain('Selected'));
    fireEvent.keyDown(canvasNode(OBS), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Observation' })).toBeNull());
    expect(textOf(status())).not.toContain('selected');
  });

  it('resends a save whose outcome is unknown verbatim, with the same key, on Retry', async () => {
    patchReplies.push(
      new TypeError('network'),
      jsonResponse(200, { viewRevision: 6, lastEventSequence: '9' }),
    );
    await openGraph();
    fireEvent.keyDown(canvasNode('Question: What is conscience?, Open'), { key: 'Enter' });
    await waitFor(() =>
      expect(textOf(canvasNode('Question: What is conscience?, Open'))).toContain('Selected'),
    );
    fireEvent.keyDown(canvasNode('Question: What is conscience?, Open'), { key: 'ArrowUp' });
    expect(await screen.findByText('Layout not saved.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Layout saved')).toBeTruthy();
    const [first, second] = saves();
    expect(second).toStrictEqual(first);
  });

  it('filters node types and Sources without changing anything stored, saying how many are hidden', async () => {
    await openGraph();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Source' }));
    expect(textOf(status())).toContain('Showing 2 of 3 nodes · 1 hidden by filters');
    expect(within(canvas()).queryByRole('group', { name: /^Source:/ })).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Observation' }));
    expect(textOf(status())).toContain('Showing 1 of 3 nodes · 2 hidden by filters');
    // The relationship is drawn only while both of its nodes are.
    expect(within(canvas()).queryByText('supports')).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Observation' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Source' }));
    expect(textOf(status())).toContain('Showing 3 of 3 nodes');
    expect(saves()).toStrictEqual([]);
  });

  it('focuses two hops around the selected node, counts what is hidden, and Exit focus returns to all', async () => {
    await openGraph();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Focus' }).disabled).toBe(true);
    fireEvent.click(canvasNode(OBS));
    fireEvent.click(await screen.findByRole('button', { name: 'Focus' }));
    // Observation → Question (1 hop); the Source has no relationship, so it is hidden.
    expect(textOf(status())).toContain('Showing 2 of 3 nodes · 1 hidden by focus · 0 more nearby');
    fireEvent.click(screen.getByRole('button', { name: 'Expand' }));
    expect(textOf(status())).toContain('Showing 2 of 3 nodes');
    fireEvent.click(screen.getByRole('button', { name: 'Exit focus' }));
    expect(textOf(status())).toContain('Showing 3 of 3 nodes');
  });

  it('previews an arrangement of the selection, Escape cancels it (nothing saved, focus back), Apply saves exactly those nodes, and Undo restores them', async () => {
    patchReplies.push(
      jsonResponse(200, { viewRevision: 6, lastEventSequence: '9' }),
      jsonResponse(200, { viewRevision: 7, lastEventSequence: '10' }),
    );
    await openGraph();
    const arrangeButton = screen.getByRole<HTMLButtonElement>('button', {
      name: 'Arrange selection',
    });
    expect(arrangeButton.disabled).toBe(true);
    fireEvent.click(canvasNode('Question: What is conscience?, Open'));
    fireEvent.keyDown(document, { key: 'Shift' });
    fireEvent.click(canvasNode(OBS), { shiftKey: true });
    fireEvent.keyUp(document, { key: 'Shift' });
    await waitFor(() => expect(textOf(status())).toContain('2 selected'));

    fireEvent.click(arrangeButton);
    expect(screen.getByText('Previewing arrangement of 2 selected nodes.')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Apply' }));
    fireEvent.keyDown(screen.getByRole('button', { name: 'Apply' }), { key: 'Escape' });
    expect(screen.queryByText(/Previewing arrangement/)).toBeNull();
    expect(document.activeElement).toBe(arrangeButton);
    expect(saves()).toStrictEqual([]);

    fireEvent.click(arrangeButton);
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(await screen.findByText(GRAPH_COPY.applied)).toBeTruthy();
    await screen.findByText('Layout saved');
    const applied = saves()[0]?.body as {
      expectedRevision: number;
      positions: { nodeId: string }[];
    };
    expect(applied.expectedRevision).toBe(5);
    expect(applied.positions.map((p) => p.nodeId).sort()).toStrictEqual([Q, O].sort());

    fireEvent.click(screen.getByRole('button', { name: 'Undo arrangement' }));
    expect(await screen.findByText(GRAPH_COPY.undone)).toBeTruthy();
    await waitFor(() => expect(saves()).toHaveLength(2));
    const undone = saves()[1]?.body as { expectedRevision: number; positions: unknown[] };
    expect(undone.expectedRevision).toBe(6);
    expect(
      [...undone.positions].sort((a, b) =>
        (a as { nodeId: string }).nodeId < (b as { nodeId: string }).nodeId ? -1 : 1,
      ),
    ).toStrictEqual([
      { nodeId: Q, x: 0, y: 0 },
      { nodeId: O, x: 0, y: 200 },
    ]);
  });

  it('keeps an archived study explorable but read-only: no moving and no Arrange', async () => {
    await openGraph({ ...STUDY, lifecycle: 'archived' });
    expect(screen.getByText(GRAPH_COPY.readOnly)).toBeTruthy();
    // The canvas's description says why it is read-only and never offers moving.
    expect(description()).toBe(`${GRAPH_COPY.readOnlyInstructions} ${GRAPH_COPY.readOnly}`);
    expect(description()).not.toContain('Arrow keys');
    expect(screen.queryByRole('button', { name: 'Arrange selection' })).toBeNull();
    const node = canvasNode('Question: What is conscience?, Open');
    expect(node.classList.contains('draggable')).toBe(false);
    fireEvent.keyDown(node, { key: 'Enter' });
    await waitFor(() =>
      expect(textOf(canvasNode('Question: What is conscience?, Open'))).toContain('Selected'),
    );
    fireEvent.keyDown(canvasNode('Question: What is conscience?, Open'), { key: 'ArrowRight' });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(saves()).toStrictEqual([]);
    // Filters still work.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Source' }));
    expect(textOf(status())).toContain('1 hidden by filters');
  });

  it('becomes read-only when a save finds the study archived elsewhere', async () => {
    patchReplies.push(
      jsonResponse(422, {
        code: 'STUDY_ARCHIVED',
        message: 'x',
        retryable: false,
        correlationId: 'x',
      }),
    );
    await openGraph();
    fireEvent.keyDown(canvasNode('Question: What is conscience?, Open'), { key: 'Enter' });
    await waitFor(() =>
      expect(textOf(canvasNode('Question: What is conscience?, Open'))).toContain('Selected'),
    );
    // Drive the 300 ms save debounce with fake timers, so the save goes out at once whatever the
    // machine's load: the alert's wait below then covers only the reply, not the debounce too.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.keyDown(canvasNode('Question: What is conscience?, Open'), { key: 'ArrowRight' });
    expect(saves()).toStrictEqual([]);
    await act(() => vi.advanceTimersByTimeAsync(POSITION_SAVE_DEBOUNCE_MS));
    vi.useRealTimers();
    expect(saves()).toHaveLength(1);
    expect(textOf(await screen.findByRole('alert'))).toContain(GRAPH_COPY.locked);
    expect(screen.queryByRole('button', { name: 'Arrange selection' })).toBeNull();
    expect(canvasNode('Question: What is conscience?, Open').classList.contains('draggable')).toBe(
      false,
    );
    expect(saves()).toHaveLength(1);
  });

  it('is read-only below 900 px and says the Nodes tab has everything', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 800 });
    graphReplies.push(() => jsonResponse(200, GRAPH));
    renderWithQuery(<GraphSection study={STUDY} />);
    await screen.findByRole('group', { name: 'Study graph' });
    expect(description()).toBe(`${GRAPH_COPY.readOnlyInstructions} ${GRAPH_COPY.narrow}`);
    expect(screen.queryByRole('button', { name: 'Arrange selection' })).toBeNull();
    expect(canvasNode('Question: What is conscience?, Open').classList.contains('draggable')).toBe(
      false,
    );
  });

  it('opens a study of 500 nodes focused on its main question, with Show all', async () => {
    const many = Array.from({ length: 500 }, (_, i) =>
      summary(
        `${String(i).padStart(8, '0')}-1111-4111-8111-111111111111`,
        'thought',
        `Thought ${i}`,
      ),
    );
    const main = many[42]?.id ?? '';
    await openGraph(
      {
        ...STUDY,
        mainQuestion: {
          nodeId: main,
          text: 'Thought 42',
          status: 'open',
        },
      },
      {
        ...GRAPH,
        nodes: many as GraphResponse['nodes'],
        edges: [],
        branches: [],
        positions: [],
        pictures: [],
      },
    );
    expect(screen.getByText('This study has 500 nodes. Showing a focused view.')).toBeTruthy();
    await waitFor(() => expect(textOf(status())).toContain('Showing 1 of 500 nodes'));
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(textOf(status())).toContain('Showing 500 of 500 nodes');
  });

  it('gives every viewport action a native button', async () => {
    await openGraph();
    for (const name of ['Zoom out', 'Zoom in', 'Fit all', 'Fit selection']) {
      expect(screen.getByRole('button', { name })).toBeTruthy();
    }
    expect(description()).toBe(GRAPH_COPY.instructions);
  });

  it('offers Tidy up only off the grid, shows it before saving anything, and Undo puts every node back', async () => {
    patchReplies.push(
      jsonResponse(200, { viewRevision: 6, lastEventSequence: '9' }),
      jsonResponse(200, { viewRevision: 7, lastEventSequence: '10' }),
    );
    await openGraph();
    fireEvent.click(screen.getByRole('button', { name: GRAPH_COPY.tidy }));
    expect(screen.getByText(GRAPH_COPY.tidyPreview)).toBeTruthy();
    expect(saves()).toStrictEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    expect(await screen.findByText('Layout saved')).toBeTruthy();
    expect(screen.queryByRole('button', { name: GRAPH_COPY.tidy })).toBeNull();
    const undo = screen.getByRole('button', { name: 'Undo arrangement' });
    expect(document.activeElement).toBe(undo);
    fireEvent.click(undo);
    expect(document.activeElement).toBe(canvas());
    await waitFor(() => expect(saves()).toHaveLength(2));
    const undone = saves()[1]?.body as { positions: { nodeId: string }[] };
    expect([...undone.positions].sort((a, b) => (a.nodeId < b.nodeId ? -1 : 1))).toStrictEqual([
      { nodeId: Q, x: 0, y: 0 },
      { nodeId: O, x: 0, y: 200 },
      { nodeId: S, x: 300, y: 0 },
    ]);
    expect(await screen.findByRole('button', { name: GRAPH_COPY.tidy })).toBeTruthy();
  });

  const STEPS = [Q, O, S].map((nodeId, i) => ({
    id: `event-${i}`,
    nodeId,
    node: GRAPH.nodes.find((n) => n.id === nodeId) as GraphResponse['nodes'][number],
    change: null,
    text: 'Added',
    occurredAt: T,
    links: nodeId === O ? [{ id: 'l', text: 'Connected', nodeIds: [O, Q] }] : [],
  }));
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  const sourceNode = () => within(canvas()).queryByRole('group', { name: /^Source:/ });
  const caption = () =>
    screen.getByRole('group', { name: GRAPH_COPY.play }).querySelector('p')?.textContent;
  const openSteps = async () => {
    graphReplies.push(() => jsonResponse(200, GRAPH));
    renderWithQuery(<GraphSection study={STUDY} steps={STEPS} />);
    await screen.findByRole('group', { name: 'Study graph' });
  };

  it('plays the study by hand, forward and back, and hides later nodes until their step', async () => {
    await openSteps();
    const shown = () => within(canvas()).getAllByRole('group').length;
    const all = shown();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    press(GRAPH_COPY.play);
    // It waits on the first step.
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    vi.useRealTimers();
    expect(caption()).toBe('Step 1 of 3. Later nodes are hidden.');
    expect(within(canvas()).queryByRole('group', { name: OBS })).toBeNull();
    const back = () => screen.getByRole('button', { name: 'Back one step' });
    const forward = () => screen.getByRole('button', { name: 'Forward one step' });
    expect(back().getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(back());
    expect(caption()).toBe('Step 1 of 3. Later nodes are hidden.');

    fireEvent.click(forward());
    expect(canvasNode(OBS)).toBeTruthy();
    expect(sourceNode()).toBeNull();
    // A click on a node or an arrow key never brings the later nodes back early.
    fireEvent.click(canvasNode(OBS));
    expect(sourceNode()).toBeNull();
    fireEvent.keyDown(canvasNode(OBS), { key: 'ArrowLeft' });
    expect(within(canvas()).queryByRole('group', { name: OBS })).toBeNull();
    fireEvent.keyDown(forward(), { key: 'ArrowRight' });
    fireEvent.click(forward());

    // The last step stays, so the user can go back from it.
    expect(caption()).toBe(`Step 3 of 3. ${GRAPH_COPY.replayDone}`);
    expect(shown()).toBe(all);
    expect(forward().getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(back());
    expect(sourceNode()).toBeNull();
    press(GRAPH_COPY.showEverything);
    expect(shown()).toBe(all);
    expect(textOf(status())).not.toContain('selected');

    // Escape ends it at once. Focus goes with the buttons that replace each other.
    const play = () => screen.getByRole('button', { name: GRAPH_COPY.play });
    play().focus();
    fireEvent.click(play());
    expect(document.activeElement).toBe(forward());
    fireEvent.keyDown(forward(), { key: 'Escape' });
    expect(screen.queryByRole('button', { name: 'Forward one step' })).toBeNull();
    expect(document.activeElement).toBe(play());
    expect(shown()).toBe(all);

    // List View always has every item.
    fireEvent.click(play());
    press('List');
    expect(screen.getAllByRole('checkbox', { name: /^Select / })).toHaveLength(3);
    expect(saves()).toStrictEqual([]);
  });

  it('plays by itself only when asked, and stops for a step by hand and on the last step', async () => {
    await openSteps();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    press(GRAPH_COPY.play);
    press('Auto-play');
    await act(() => vi.advanceTimersByTimeAsync(REPLAY_STEP_MS));
    expect(caption()).toBe('Step 2 of 3. Later nodes are hidden.');
    press('Pause');
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(caption()).toBe('Step 2 of 3. Later nodes are hidden.');
    press('Auto-play');
    press('Back one step');
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(caption()).toBe('Step 1 of 3. Later nodes are hidden.');
    press('Auto-play');
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(caption()).toBe(`Step 3 of 3. ${GRAPH_COPY.replayDone}`);
    // From the end, it plays again from the first step.
    press('Auto-play');
    expect(caption()).toBe('Step 1 of 3. Later nodes are hidden.');
    vi.useRealTimers();
  });

  it('turns off a filter that hides the step the user chose, and says so', async () => {
    graphReplies.push(() => jsonResponse(200, GRAPH));
    const Choose = () => {
      const store = useGraphViewStore();
      return <button onClick={() => store.getState().goToStep('step', O)}>Choose step</button>;
    };
    renderWithQuery(
      <>
        <GraphSection study={STUDY} />
        <Choose />
      </>,
    );
    await screen.findByRole('group', { name: 'Study graph' });
    fireEvent.click(screen.getByLabelText('Observation'));
    expect(within(canvas()).queryByRole('group', { name: OBS })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Choose step' }));
    await waitFor(() => expect(canvasNode(OBS)).toBeTruthy());
    expect(screen.getByText(GRAPH_COPY.revealed)).toBeTruthy();
  });
});
