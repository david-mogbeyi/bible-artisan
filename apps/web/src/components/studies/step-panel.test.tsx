import type { GraphResponse, NodeSummary } from '@bible-artisan/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADD_FROM_COPY } from '@/components/nodes/add-from-dialog';
import { DELETE_COPY } from '@/components/nodes/delete-node-dialog';
import { ITEM_DELETION_COPY } from '@/components/nodes/use-item-deletion';
import { graphQueryKey } from '@/lib/graph';
import { useGraphViewStore } from '@/lib/graph-store';
import { useStudySteps } from '@/lib/steps';
import { expectNoA11yViolations } from '@/test/axe';
import {
  createdEdge,
  createdNode,
  summary,
  envelope,
  GRAPH,
  O,
  Q,
  S,
  STUDY,
  STUDY_ID,
} from '@/test/graph-fixtures';
import { jsonResponse, renderWithQuery, textOf } from '@/test/render';
import { STEP_COPY, StepPanel } from './step-panel';
import { StudyPath } from './study-path';

const NEW = '60000000-2222-4333-8444-555555555555';
const T = '2026-10-02T12:00:00.000Z';

const byId = (id: string) => GRAPH.nodes.find((n) => n.id === id) as NodeSummary;
const event = (sequence: number, type: string, id: string, displayText: string) => ({
  id: `00000000-0000-4000-8000-00000000000${sequence}`,
  sequence: String(sequence),
  type,
  visibility: 'visible',
  actorKind: 'user',
  occurredAt: T,
  recordedAt: T,
  sessionId: null,
  displayText,
  targetRef: { kind: 'node', id, label: 'x', deleted: false },
  originRef: null,
  branchId: null,
  parentVisitEventId: null,
  correlationId: null,
  delayedSync: false,
});

let graph: GraphResponse;
let events: unknown[];
let sent: { method: string; path: string; body: unknown }[];
let replies: Response[];

beforeEach(() => {
  graph = { ...GRAPH, nodes: [byId(Q), byId(O), byId(S)], edges: GRAPH.edges.slice(0, 1) };
  events = [
    {
      ...event(4, 'node_connected', Q, 'Connected them'),
      originRef: { kind: 'node', ref: { kind: 'node', id: O, label: 'x', deleted: false } },
    },
    event(3, 'observation_created', O, 'Noted an observation'),
    event(2, 'scripture_added', S, 'Added Romans 9:1'),
    event(1, 'question_created', Q, 'Asked a question'),
  ];
  sent = [];
  replies = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string, init: RequestInit = {}) => {
      const url = new URL(input, 'http://api.test');
      const path = url.pathname.replace(/^\/v1/, '').replace(`/studies/${STUDY_ID}`, '');
      const method = init.method ?? 'GET';
      if (method !== 'GET') {
        sent.push({ method, path, body: JSON.parse(init.body as string) });
        const next = replies.shift();
        return next ? Promise.resolve(next) : Promise.reject(new TypeError('offline'));
      }
      if (path === '/graph') return Promise.resolve(jsonResponse(200, graph));
      if (path === '/events') {
        return Promise.resolve(jsonResponse(200, { items: events, nextCursor: null }));
      }
      if (path === '/notes') return Promise.resolve(jsonResponse(200, { items: [] }));
      const id = /^\/nodes\/([0-9a-f-]+)$/.exec(path)?.[1];
      const node = graph.nodes.find((n) => n.id === id);
      if (node) {
        const common = {
          id,
          studyId: STUDY_ID,
          origin: node.origin,
          canonicalNodeId: null,
          revision: 1,
          createdAt: T,
          updatedAt: T,
        };
        return Promise.resolve(
          jsonResponse(
            200,
            node.type === 'question'
              ? { ...common, type: 'question', text: node.label, status: 'open' }
              : node.type === 'scripture'
                ? { ...common, type: 'scripture', reference: null }
                : {
                    ...common,
                    type: 'observation',
                    text: `${node.label}, and he does it again.`,
                    observationKind: 'textual_observation',
                    establishedAt: null,
                    derivedFromNote: null,
                  },
          ),
        );
      }
      return Promise.reject(new TypeError('offline'));
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const onOpenItem = vi.fn();
function Panel({ study = STUDY }: { study?: typeof STUDY }) {
  const { steps } = useStudySteps(study.id);
  const store = useGraphViewStore();
  return (
    <>
      <button onClick={() => store.getState().setReplay({ index: 0, playing: false })}>
        Start replay
      </button>
      <button onClick={() => store.getState().setReplay(null)}>End replay</button>
      <button onClick={() => store.getState().setUnsavedNode(O)}>Edit the observation</button>
      <StudyPath steps={steps} />
      <StepPanel
        study={study}
        steps={steps}
        onOpenItem={onOpenItem}
        onRead={vi.fn()}
        onOpenNote={vi.fn()}
      />
    </>
  );
}

const panel = () => screen.getByRole('region', { name: 'Current step' });
const path = () => screen.getByRole('region', { name: 'In this study' });
const current = () => path().querySelector('[aria-current="step"]');
const open = async (study = STUDY) => {
  const view = renderWithQuery(<Panel study={study} />);
  await within(panel()).findByText('Step 3 of 3');
  return view;
};

describe('StepPanel and StudyPath', () => {
  it('opens on the latest step, with its own words, what was recorded and the relationships made then', async () => {
    await open();
    expect(
      within(panel()).getByRole('heading', { name: 'Paul appeals to conscience' }),
    ).toBeTruthy();
    expect(
      await within(panel()).findByText('Paul appeals to conscience, and he does it again.'),
    ).toBeTruthy();
    expect(await within(panel()).findByText('Noted an observation')).toBeTruthy();
    expect(
      within(panel()).getByText(
        /^Observation: Paul appeals to conscience supports Question: What is conscience\?$/,
      ),
    ).toBeTruthy();
    expect(textOf(current())).toContain('Observation: Paul appeals to conscience');
    await expectNoA11yViolations(document.body);
  });

  it('shows a long text once, in full, and a short one as the heading', async () => {
    await open();
    const heading = (name: string) => within(panel()).getByRole('heading', { name });
    await within(panel()).findByText('Paul appeals to conscience, and he does it again.');
    // Still there for a screen reader, but not a second copy on screen.
    expect(heading('Paul appeals to conscience').className).toBe('sr-only');

    fireEvent.click(within(path()).getByRole('button', { name: /What is conscience\?/ }));
    await within(panel()).findByRole('button', { name: 'Change to…' });
    expect(heading('What is conscience?').className).not.toContain('sr-only');
    expect(panel().querySelector('.note-card')).toBeNull();
  });

  it('changes the current step’s node into another type, then shows the new node and what became of the old one', async () => {
    await open();
    fireEvent.click(await within(panel()).findByRole('button', { name: 'Change to…' }));
    const dialog = screen.getByRole('dialog', { name: 'Change this observation to…' });
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Thought' }));
    replies.push(
      jsonResponse(201, {
        id: NEW,
        studyId: STUDY_ID,
        type: 'thought',
        origin: 'user',
        revision: 1,
        referenceId: null,
        createdAt: T,
        updatedAt: T,
        lastEventSequence: '5',
        versionId: null,
        previousVersionId: null,
        warnings: [],
        studyRevision: 5,
        canonicalNodeId: null,
        original: { id: O, type: 'observation', revision: 2, deleted: true },
        removedEdges: [],
        movedEdgeCount: 1,
        droppedEdges: [],
        movedNoteCount: 0,
        mainQuestionCleared: false,
        establishmentClearedNodeIds: [],
      }),
    );
    graph = {
      ...graph,
      nodes: [byId(Q), { ...byId(O), id: NEW, type: 'thought', observationKind: null }, byId(S)],
      edges: [],
    };
    events = [event(5, 'thought_created', NEW, 'Changed an observation'), ...events];
    fireEvent.click(within(dialog).getByRole('button', { name: 'Change to thought' }));
    expect(
      await within(panel()).findByText(
        'Changed Observation: Paul appeals to conscience to a thought. 1 relationship moved with it. The observation is in Deleted nodes.',
      ),
    ).toBeTruthy();
    expect(within(panel()).getByText('Changed an observation')).toBeTruthy();
    expect(document.activeElement).toBe(panel());
    expect(sent).toStrictEqual([
      {
        method: 'POST',
        path: `/nodes/${O}/convert`,
        body: {
          expectedRevision: 1,
          keepOriginal: false,
          to: { type: 'thought', text: 'Paul appeals to conscience, and he does it again.' },
        },
      },
    ]);
  });

  it('says a node is gone and keeps the typed words until the dialog is closed', async () => {
    await open();
    fireEvent.click(await within(panel()).findByRole('button', { name: 'Change to…' }));
    const dialog = screen.getByRole('dialog', { name: 'Change this observation to…' });
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Thought' }));
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Text' }), {
      target: { value: 'My own words' },
    });
    replies.push(jsonResponse(404, envelope('NOT_FOUND')));
    graph = { ...graph, nodes: [byId(Q), byId(S)], edges: [] };
    fireEvent.click(within(dialog).getByRole('button', { name: 'Change to thought' }));
    expect(await within(dialog).findByText('This node is no longer in the study.')).toBeTruthy();
    expect(within(dialog).getByRole<HTMLTextAreaElement>('textbox', { name: 'Text' }).value).toBe(
      'My own words',
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(await within(panel()).findByText('Step 2 of 2')).toBeTruthy();
  });

  it('moves with Back and Next, stopping at each end, and with a choice on the path', async () => {
    await open();
    const back = () =>
      within(panel()).getByRole<HTMLButtonElement>('button', { name: 'Back to the previous step' });
    const next = () =>
      within(panel()).getByRole<HTMLButtonElement>('button', { name: 'Next step' });
    expect(next().disabled).toBe(true);
    fireEvent.click(back());
    expect(within(panel()).getByText('Step 2 of 3')).toBeTruthy();
    expect(textOf(current())).toContain('Romans 9:1');
    fireEvent.click(within(path()).getByRole('button', { name: /What is conscience\?/ }));
    expect(within(panel()).getByText('Step 1 of 3')).toBeTruthy();
    expect(back().disabled).toBe(true);
    fireEvent.click(next());
    expect(within(panel()).getByText('Step 2 of 3')).toBeTruthy();
  });

  it('steps through a replay from the panel and the path without ending it', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Start replay' }));
    // Not offered while the study is only being looked at, so it tells a replay from an ended one.
    const ask = () => screen.queryByRole('button', { name: 'Ask a new question' });
    fireEvent.click(within(panel()).getByRole('button', { name: 'Next step' }));
    expect(within(panel()).getByText('Step 2 of 3')).toBeTruthy();
    expect(ask()).toBeNull();
    fireEvent.click(within(panel()).getByRole('button', { name: 'Back to the previous step' }));
    expect(within(panel()).getByText('Step 1 of 3')).toBeTruthy();
    expect(ask()).toBeNull();
    fireEvent.click(within(path()).getByRole('button', { name: /Romans 9:1/ }));
    expect(within(panel()).getByText('Step 2 of 3')).toBeTruthy();
    expect(ask()).toBeNull();
  });

  it('keeps a half-written question through a replay', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Ask a new question' }));
    fireEvent.change(screen.getByRole('textbox', { name: STEP_COPY.askLabel }), {
      target: { value: 'Can conscience' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Start replay' }));
    expect(screen.queryByRole('textbox', { name: STEP_COPY.askLabel })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'End replay' }));
    expect(
      screen.getByRole<HTMLTextAreaElement>('textbox', { name: STEP_COPY.askLabel }).value,
    ).toBe('Can conscience');
  });

  it('asks the next question, links it to the step, and moves to it', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Ask a new question' }));
    const field = screen.getByRole('textbox', { name: STEP_COPY.askLabel });
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: 'Can conscience be wrong?' } });
    replies.push(
      jsonResponse(201, {
        id: NEW,
        studyId: STUDY_ID,
        type: 'question',
        origin: 'user',
        revision: 1,
        referenceId: null,
        createdAt: T,
        updatedAt: T,
        lastEventSequence: '5',
        versionId: null,
        previousVersionId: null,
        warnings: [],
        outcome: 'created',
        canonicalNodeId: null,
        studyRevision: 5,
      }),
      createdEdge(O, NEW, 'raises_question'),
    );
    graph = {
      ...graph,
      nodes: [...graph.nodes, { ...byId(Q), id: NEW, label: 'Can conscience be wrong?' }],
    };
    events = [event(5, 'question_created', NEW, 'Asked another'), ...events];
    fireEvent.click(screen.getByRole('button', { name: 'Add question' }));
    expect(await within(panel()).findByText('Step 4 of 4')).toBeTruthy();
    expect(sent).toStrictEqual([
      {
        method: 'POST',
        path: '/nodes',
        body: { type: 'question', text: 'Can conscience be wrong?', expectedRevision: 4 },
      },
      {
        method: 'POST',
        path: '/edges',
        body: {
          sourceNodeId: O,
          targetNodeId: NEW,
          type: 'raises_question',
          expectedRevision: 5,
        },
      },
    ]);
    expect(screen.queryByRole('textbox', { name: STEP_COPY.askLabel })).toBeNull();
    expect(document.activeElement).toBe(panel());
  });

  it('keeps a half-written question when the step changes, and when it cannot be added', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Ask a new question' }));
    const field = () =>
      screen.getByRole<HTMLTextAreaElement>('textbox', { name: STEP_COPY.askLabel });
    fireEvent.change(field(), { target: { value: 'Half a thought' } });
    fireEvent.click(within(panel()).getByRole('button', { name: 'Back to the previous step' }));
    expect(field().value).toBe('Half a thought');
    replies.push(jsonResponse(422, envelope('STUDY_ARCHIVED')));
    fireEvent.click(screen.getByRole('button', { name: 'Add question' }));
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(field().value).toBe('Half a thought');
  });

  it('still has a half-written question after visiting another study', async () => {
    const view = await open();
    fireEvent.click(screen.getByRole('button', { name: 'Ask a new question' }));
    fireEvent.change(screen.getByRole('textbox', { name: STEP_COPY.askLabel }), {
      target: { value: 'Half a thought' },
    });
    // Cancelled, then taken up again.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ask a new question' }));
    view.rerender(<QueryClientProvider client={view.queryClient}>Elsewhere</QueryClientProvider>);
    expect(screen.queryByRole('textbox')).toBeNull();
    view.rerender(
      <QueryClientProvider client={view.queryClient}>
        <Panel />
      </QueryClientProvider>,
    );
    const field = await screen.findByRole<HTMLTextAreaElement>('textbox', {
      name: STEP_COPY.askLabel,
    });
    expect(field.value).toBe('Half a thought');
    expect(document.activeElement).not.toBe(field);
    // A cancelled one is not brought back.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    view.rerender(<QueryClientProvider client={view.queryClient}>Elsewhere</QueryClientProvider>);
    view.rerender(
      <QueryClientProvider client={view.queryClient}>
        <Panel />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('button', { name: 'Ask a new question' })).toBeTruthy();
  });

  it("changes a passage's picture against the view revision, and says when it could not", async () => {
    const view = await open();
    fireEvent.click(within(panel()).getByRole('button', { name: 'Back to the previous step' }));
    const picture = (name: string) => within(panel()).getByRole('button', { name, hidden: true });
    expect(picture('Open book').getAttribute('aria-pressed')).toBe('true');
    replies.push(
      jsonResponse(200, { nodeId: S, picture: 'ship', viewRevision: 6, lastEventSequence: '9' }),
    );
    fireEvent.click(picture('Ship'));
    expect(await within(panel()).findByText('Picture changed.')).toBeTruthy();
    expect(sent).toStrictEqual([
      {
        method: 'PUT',
        path: `/nodes/${S}/picture`,
        body: { expectedRevision: 5, picture: 'ship' },
      },
    ]);
    expect(
      view.queryClient.getQueryData<GraphResponse>(graphQueryKey(STUDY_ID))?.pictures,
    ).toStrictEqual([{ nodeId: S, picture: 'ship' }]);
    expect(picture('Ship').getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(picture('Open book'));
    expect(await within(panel()).findByText(STEP_COPY.pictureFailed)).toBeTruthy();
    expect(picture('Ship').getAttribute('aria-pressed')).toBe('true');
  });

  it('adds an item linked to the one it shows, and moves to it', async () => {
    await open();
    fireEvent.click(within(path()).getByRole('button', { name: /Romans 9:1/ }));
    fireEvent.click(within(panel()).getByRole('button', { name: /^Add from here…\s*Romans 9:1/ }));
    const dialog = screen.getByRole('dialog', { name: ADD_FROM_COPY.title });
    fireEvent.change(within(dialog).getByLabelText('Text'), { target: { value: 'He swears it' } });
    const added = summary(NEW, 'thought', 'He swears it');
    replies.push(createdNode(added), createdEdge(NEW, S, 'references'));
    graph = { ...graph, nodes: [...graph.nodes, added] };
    events = [event(5, 'thought_created', NEW, 'Wrote a thought'), ...events];
    fireEvent.click(within(dialog).getByRole('button', { name: ADD_FROM_COPY.submit }));
    expect(
      await within(panel()).findByText('Thought added and linked to Scripture: Romans 9:1.'),
    ).toBeTruthy();
    await waitFor(() => expect(textOf(current())).toContain('He swears it'));
    expect(document.activeElement).toBe(panel());
    expect(sent).toStrictEqual([
      {
        method: 'POST',
        path: '/nodes',
        body: { type: 'thought', text: 'He swears it', expectedRevision: 4 },
      },
      {
        method: 'POST',
        path: '/edges',
        body: { sourceNodeId: NEW, targetNodeId: S, type: 'references', expectedRevision: 5 },
      },
    ]);
  });

  it('deletes the item it shows, after asking, and says how to bring it back', async () => {
    await open();
    fireEvent.click(within(path()).getByRole('button', { name: /Paul appeals/ }));
    const ask = () => within(panel()).getByRole('button', { name: /^Delete…\s*Paul appeals/ });
    fireEvent.click(ask());
    const dialog = () => screen.getByRole('dialog', { name: 'Delete this node?' });
    expect(textOf(dialog())).toContain('Observation: Paul appeals to conscience');
    expect(textOf(dialog())).not.toContain(DELETE_COPY.unsaved);
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(ask());
    expect(sent).toStrictEqual([]);

    // It changed somewhere else: said, and nothing is lost.
    replies.push(jsonResponse(409, envelope('REVISION_CONFLICT')));
    fireEvent.click(ask());
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Delete' }));
    expect(await within(panel()).findByText(DELETE_COPY.conflict)).toBeTruthy();
    expect(document.activeElement).toBe(ask());

    fireEvent.click(screen.getByRole('button', { name: 'Edit the observation' }));
    fireEvent.click(ask());
    expect(textOf(dialog())).toContain(DELETE_COPY.unsaved);
    graph = { ...graph, nodes: graph.nodes.filter((node) => node.id !== O), edges: [] };
    replies.push(
      jsonResponse(200, {
        id: O,
        studyId: STUDY_ID,
        type: 'observation',
        revision: 2,
        removedEdgeCount: 1,
        removedEdges: [{ edgeId: GRAPH.edges[0]?.id, revision: 2 }],
        promotedCanonicalNodeId: null,
        mainQuestionCleared: false,
        establishmentClearedNodeIds: [],
        lastEventSequence: '10',
      }),
    );
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Delete' }));
    expect(
      await within(panel()).findByText(
        `Deleted Observation: Paul appeals to conscience. ${ITEM_DELETION_COPY.undo}`,
      ),
    ).toBeTruthy();
    expect(document.activeElement).toBe(panel());
    expect(sent).toStrictEqual([
      { method: 'DELETE', path: `/nodes/${O}`, body: { expectedRevision: 1 } },
      { method: 'DELETE', path: `/nodes/${O}`, body: { expectedRevision: 1 } },
    ]);
    expect(await within(panel()).findByText('Step 2 of 2')).toBeTruthy();
  });

  it('lets an archived study be walked through but not changed', async () => {
    await open({ ...STUDY, lifecycle: 'archived' });
    expect(screen.queryByRole('button', { name: 'Ask a new question' })).toBeNull();
    fireEvent.click(within(panel()).getByRole('button', { name: 'Back to the previous step' }));
    expect(screen.queryByText('Change the picture')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Delete/ })).toBeNull();
    fireEvent.click(within(panel()).getByRole('button', { name: /^Open/ }));
    expect(onOpenItem).toHaveBeenLastCalledWith(S);
  });

  it('says how to begin when the study has nothing in it', async () => {
    graph = { ...GRAPH, nodes: [], edges: [], positions: [] };
    events = [];
    renderWithQuery(<Panel />);
    expect(await screen.findByRole('heading', { name: STEP_COPY.empty })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'In this study' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Ask a new question' })).toBeTruthy();
  });
});
