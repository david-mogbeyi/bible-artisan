import type { GraphResponse, NodePosition } from '@bible-artisan/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { graphQueryKey } from '@/lib/graph';
import { GraphViewProvider } from '@/lib/graph-store';
import { noteViewRevision } from '@/lib/view-revision';
import { jsonResponse } from '@/test/render';
import { usePositionSaver } from './use-position-saver';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T = '2026-10-02T12:00:00.000Z';

/** A study with `count` items, as the server has it. */
function graphOf(studyId: string, count: number, viewRevision: number, placed: number[]) {
  return {
    studyId,
    contentRevision: 1,
    viewRevision,
    nodes: Array.from({ length: count }, (_, i) => ({
      id: id(i + 1),
      type: 'thought',
      origin: 'user',
      label: `Item ${i + 1}`,
      status: null,
      observationKind: null,
      referenceId: null,
      canonicalNodeId: null,
      established: false,
      evidenceIncomplete: false,
      revision: 1,
      createdAt: T,
      updatedAt: T,
    })),
    edges: [],
    branches: [],
    positions: placed.map((n) => ({ nodeId: id(n), x: 0, y: 0 })),
    pictures: [],
  } as GraphResponse;
}

interface Sent {
  expectedRevision: number;
  positions: NodePosition[];
}
let sent: Sent[];
let onSave: (body: Sent) => Response | Promise<Response>;
let onRead: () => Response | Promise<Response>;

beforeEach(() => {
  sent = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string, init?: RequestInit) => {
      if ((init?.method ?? 'GET') === 'GET') return Promise.resolve(onRead());
      const body = JSON.parse(init?.body as string) as Sent;
      sent.push(body);
      return Promise.resolve(onSave(body));
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const saved = (viewRevision: number) => jsonResponse(200, { viewRevision, lastEventSequence: '1' });
const stale = (currentRevision: number) =>
  jsonResponse(409, {
    code: 'STALE_REVISION',
    message: 'x',
    retryable: false,
    correlationId: 'x',
    currentRevision,
  });

function setUp(graph: GraphResponse) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(graphQueryKey(graph.studyId), graph);
  const { result } = renderHook(() => usePositionSaver(graph.studyId, () => undefined), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <GraphViewProvider>{children}</GraphViewProvider>
      </QueryClientProvider>
    ),
  });
  return { queryClient, result };
}
const chosen = (from: number, to: number) =>
  Object.fromEntries(
    Array.from({ length: to - from + 1 }, (_, i) => [id(from + i), { x: 0, y: i * 200 }]),
  );

describe('usePositionSaver: the places the scene chose', () => {
  it('never writes over a place saved elsewhere between two batches', async () => {
    const STUDY = 'aaaaaaaa-0001-4333-8444-555555555555';
    const { queryClient, result } = setUp(graphOf(STUDY, 151, 5, []));
    let server = graphOf(STUDY, 151, 6, [1]);
    onRead = () => jsonResponse(200, server);
    onSave = (body) => {
      if (body.expectedRevision !== server.viewRevision && sent.length > 1) {
        return stale(server.viewRevision);
      }
      if (sent.length === 1) return saved(6);
      const mine = body.positions.map((p) => p.nodeId);
      const placed = [...server.positions, ...body.positions];
      const revision = server.viewRevision + 1;
      server = { ...server, viewRevision: revision, positions: placed };
      if (mine.length === 100) {
        // Another tab places the last item, and this tab learns the new revision some other way.
        server = {
          ...server,
          viewRevision: revision + 1,
          positions: [...placed, { nodeId: id(151), x: 900, y: 900 }],
        };
        queueMicrotask(() => noteViewRevision(queryClient, STUDY, revision + 1));
      }
      return saved(revision);
    };
    act(() => result.current.save({ [id(1)]: { x: 10, y: 10 } }, { others: chosen(2, 151) }));
    await waitFor(() => expect(sent).toHaveLength(4), { timeout: 4000 });
    // The user's move, the first hundred, a stale attempt, and the rest without item 151.
    expect(sent.map((s) => [s.expectedRevision, s.positions.length])).toStrictEqual([
      [5, 1],
      [6, 100],
      [7, 50],
      [8, 49],
    ]);
    expect(sent[3]?.positions.map((p) => p.nodeId)).not.toContain(id(151));
  });

  it("does not hold up the user's next move while the graph is read again", async () => {
    const STUDY = 'aaaaaaaa-0002-4333-8444-555555555555';
    const { result } = setUp(graphOf(STUDY, 3, 5, []));
    let answerRead: (response: Response) => void = () => undefined;
    onRead = () => new Promise<Response>((resolve) => (answerRead = resolve));
    onSave = () => saved(5 + sent.length);
    act(() => result.current.save({ [id(1)]: { x: 10, y: 10 } }, { others: chosen(3, 3) }));
    await waitFor(() => expect(result.current.status.state).toBe('saved'));
    // The graph is still being read. The user moves another item and the page goes at once.
    act(() => result.current.save({ [id(2)]: { x: 20, y: 20 } }));
    act(() => void window.dispatchEvent(new Event('pagehide')));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]?.positions.map((p) => p.nodeId)).toStrictEqual([id(2)]);
    // The read comes back; the scene's own place follows.
    act(() => answerRead(jsonResponse(200, graphOf(STUDY, 3, 7, [1, 2]))));
    await waitFor(() => expect(sent).toHaveLength(3));
    expect(sent[2]?.positions.map((p) => p.nodeId)).toStrictEqual([id(3)]);
  });
});
