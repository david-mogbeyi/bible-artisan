import type { DraftListResponse, GraphResponse, StudyResponse } from '@bible-artisan/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { expectNoA11yViolations } from '@/test/axe';
import { jsonResponse, renderWithQuery, textOf } from '@/test/render';
import { GraphSection } from './graph-section';

const id = (n: number) => `${n}0000000-2222-4333-8444-555555555555`;
const [STUDY_ID, DEUT, ISAIAH, WHY, PARALLEL, RAISES, ADDED] = [1, 2, 3, 4, 5, 6, 7].map(id) as [
  string,
  string,
  string,
  string,
  string,
  string,
  string,
];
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
  origin: 'user',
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
const common = { revision: 1, createdAt: T };
const isaiah: DraftListResponse['items'][number] = {
  ...common,
  id: ISAIAH,
  kind: 'node',
  type: 'scripture',
  label: 'Isaiah 6:9–10',
  referenceId: ISAIAH,
  reason: 'The same unseeing eyes.',
};
const why: DraftListResponse['items'][number] = {
  ...common,
  id: WHY,
  kind: 'node',
  type: 'question',
  label: 'Is Moses blaming God?',
  referenceId: null,
  reason: 'You asked this.',
};
const parallel: DraftListResponse['items'][number] = {
  ...common,
  id: PARALLEL,
  kind: 'link',
  type: 'parallels',
  source: { kind: 'node', id: DEUT },
  target: { kind: 'draft', id: ISAIAH },
  reason: 'Both speak of hearts that cannot perceive.',
};
const raises: DraftListResponse['items'][number] = {
  ...common,
  id: RAISES,
  kind: 'link',
  type: 'raises_question',
  source: { kind: 'node', id: DEUT },
  target: { kind: 'draft', id: WHY },
  reason: 'The verse prompts it.',
};

let nodes: GraphResponse['nodes'];
let edges: GraphResponse['edges'];
let drafts: DraftListResponse['items'];
let sent: [string, unknown][];

beforeEach(() => {
  nodes = [passage(DEUT, 'Deuteronomy 29:4')];
  edges = [];
  drafts = [isaiah, why, parallel, raises];
  sent = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string, init?: RequestInit) => {
      const path = input.replace(/^.*\/v1\/studies\/[^/]+/, '');
      if (init?.method === 'POST') {
        sent.push([path, JSON.parse(init.body as string)]);
        if (path === '/ai/drafts/accept') {
          nodes = [...nodes, passage(ADDED, 'Isaiah 6:9–10')];
          edges = [
            {
              id: PARALLEL,
              sourceNodeId: DEUT,
              targetNodeId: ADDED,
              type: 'parallels',
              origin: 'ai',
            },
          ];
          drafts = [why, raises];
          return Promise.resolve(
            jsonResponse(200, {
              accepted: [
                { draftId: ISAIAH, outcome: 'created', nodeId: ADDED, edgeId: null },
                { draftId: PARALLEL, outcome: 'created', nodeId: null, edgeId: PARALLEL },
              ],
              lastEventSequence: '9',
            }),
          );
        }
        drafts = [];
        return Promise.resolve(jsonResponse(200, { dismissed: [WHY], lastEventSequence: '10' }));
      }
      if (path === '/ai/drafts') {
        return Promise.resolve(jsonResponse(200, { connected: false, items: drafts }));
      }
      return Promise.resolve(
        jsonResponse(200, {
          studyId: STUDY_ID,
          contentRevision: 3,
          viewRevision: 1,
          nodes,
          edges,
          branches: [],
          positions: [{ nodeId: DEUT, x: 0, y: 0 }],
          pictures: [],
        }),
      );
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const drawn = (nodeId: string) =>
  document.querySelector<HTMLElement>(`.react-flow__node[data-id="${nodeId}"]`);
const tray = () => screen.getByRole('region', { name: 'Suggested by Claude' });
const button = (name: string) => within(tray()).getByRole('button', { name });

it('draws what Claude suggests apart from the study, and adds or dismisses only on a press', async () => {
  const { container } = renderWithQuery(<GraphSection study={STUDY} />);
  await waitFor(() => expect(textOf(tray())).toContain('Claude suggests 2 nodes and 2 links.'));
  expect(textOf(drawn(ISAIAH))).toContain('AI suggested · ScriptureIsaiah 6:9–10');
  expect(sent).toStrictEqual([]);

  fireEvent.click(button('Show why'));
  expect(within(tray()).getAllByRole('listitem').map(textOf)).toStrictEqual([
    'Scripture: Isaiah 6:9–10The same unseeing eyes.AddDismiss',
    'Question: Is Moses blaming God?You asked this.AddDismiss',
    expect.stringMatching(/Isaiah 6:9–10Both speak.*This also adds “Isaiah 6:9–10”AddDismiss$/),
    expect.stringMatching(/Is Moses blaming God\?The verse.*AddDismiss$/),
  ]);
  await expectNoA11yViolations(container);

  // A link brings the drafted node it joins, which stays where its draft stood.
  const place = drawn(ISAIAH)?.style.transform;
  const link = within(tray()).getAllByRole('listitem')[2]!;
  fireEvent.click(within(link).getByRole('button', { name: /^Add: / }));
  await waitFor(() => expect(drawn(ADDED)).toBeTruthy());
  expect(drawn(ADDED)?.style.transform).toBe(place);
  expect(sent).toStrictEqual([
    [
      '/ai/drafts/accept',
      {
        drafts: [
          { id: ISAIAH, expectedRevision: 1 },
          { id: PARALLEL, expectedRevision: 1 },
        ],
      },
    ],
  ]);
  expect(await screen.findByText('1 node and 1 link added to your study.')).toBeTruthy();
  await waitFor(() => expect(textOf(tray())).toContain('Claude suggests 1 node and 1 link.'));
  expect(drawn(ISAIAH)).toBeNull();

  await waitFor(() =>
    expect(button('Dismiss: Is Moses blaming God?').getAttribute('aria-disabled')).toBeNull(),
  );
  fireEvent.click(button('Dismiss: Is Moses blaming God?'));
  await waitFor(() =>
    expect(screen.queryByRole('region', { name: 'Suggested by Claude' })).toBeNull(),
  );
  expect(sent[1]).toStrictEqual([
    '/ai/drafts/dismiss',
    { drafts: [{ id: WHY, expectedRevision: 1 }] },
  ]);
  expect(drawn(DEUT)).toBeTruthy();
});

it('draws into a study that has no nodes yet', async () => {
  nodes = [];
  drafts = [isaiah];
  renderWithQuery(<GraphSection study={STUDY} />);
  await waitFor(() => expect(drawn(ISAIAH)).toBeTruthy());
  expect(textOf(tray())).toContain('Claude suggests 1 node.');
});
