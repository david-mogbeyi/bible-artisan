import {
  EDGE_TYPES,
  type NodeSummary,
  STUDY_NODE_TYPES,
  type StudyResponse,
} from '@bible-artisan/contracts';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type * as Flow from '@xyflow/react';
import type { FinalConnectionState, ReactFlowProps } from '@xyflow/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADD_FROM_COPY, linkAllowed, suggestedLink } from '@/components/nodes/add-from-dialog';
import { EDGE_RULE_COPY } from '@/components/nodes/relationship-controls';
import { ADD_FROM_LOCKED } from '@/components/nodes/use-add-from';
import { NODE_ADD_COPY } from '@/lib/add-node';
import { useGraphView } from '@/lib/graph-store';
import { expectNoA11yViolations } from '@/test/axe';
import {
  createdEdge,
  createdNode,
  envelope,
  GRAPH,
  NODES,
  O,
  Q,
  S,
  STUDY,
  STUDY_ID,
  stubGraphApi,
  summary,
} from '@/test/graph-fixtures';
import { jsonResponse, renderWithQuery, textOf } from '@/test/render';
import { GRAPH_COPY, GraphSection } from './graph-section';

/** "Add from here…": a new item written and linked to the one it starts from, in one dialog. */

// jsdom cannot drag from a handle, so the props the scene gives React Flow are captured.
const flow = vi.hoisted(() => ({ props: null as ReactFlowProps | null }));
vi.mock('@xyflow/react', async (importOriginal) => {
  const actual = await importOriginal<typeof Flow>();
  function CapturingReactFlow(props: ReactFlowProps) {
    Object.assign(flow, { props });
    return <actual.ReactFlow {...props} />;
  }
  return { ...actual, ReactFlow: CapturingReactFlow };
});

const NEW = '60000000-2222-4333-8444-555555555555';
const reference = {
  id: 'a1000000-2222-4333-8444-555555555555',
  editionId: 'a2000000-2222-4333-8444-555555555555',
  bookCode: 'ROM',
  startChapter: 9,
  startVerse: 1,
  endChapter: 9,
  endVerse: 1,
  label: 'Romans 9:1',
};
const THOUGHT = summary(NEW, 'thought', 'It bears witness');

let api: ReturnType<typeof stubGraphApi>;
beforeEach(() => {
  api = stubGraphApi();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function Selected() {
  return <p data-testid="selected">{useGraphView((s) => s.selectedNodeIds).join()}</p>;
}
const selected = () => textOf(screen.getByTestId('selected'));
const canvas = () => screen.getByRole('group', { name: 'Study graph' });
const item = (id: string) => canvas().querySelector(`[data-id="${id}"]`) as HTMLElement;
const dialog = () => screen.getByRole('dialog', { name: ADD_FROM_COPY.title });
const inDialog = () => within(dialog());
const addButton = () => within(canvas()).queryByRole('button', { name: /^Add from / });
const submit = () =>
  fireEvent.click(inDialog().getByRole('button', { name: ADD_FROM_COPY.submit }));
const relationship = () =>
  inDialog().getByRole<HTMLSelectElement>('combobox', { name: 'Relationship' });

async function openFrom(id: string, study: StudyResponse = STUDY) {
  renderWithQuery(
    <>
      <GraphSection study={study} />
      <Selected />
    </>,
  );
  await screen.findByRole('group', { name: 'Study graph' });
  fireEvent.click(item(id));
  fireEvent.click(addButton() as HTMLElement);
}

/** What the snapshot holds once `node` is in the study. */
const withNode = (node: NodeSummary) => ({ ...GRAPH, nodes: [...NODES, node] });

describe('Add from here', () => {
  it('adds the item, links it, and moves to it', async () => {
    await openFrom(O);
    expect(document.activeElement).toBe(inDialog().getByRole('radio', { name: 'Thought' }));
    expect(textOf(dialog())).toContain('Observation: Paul appeals to conscience');
    await expectNoA11yViolations(dialog());
    fireEvent.change(inDialog().getByLabelText('Text'), { target: { value: 'It bears witness' } });
    expect(textOf(dialog())).toContain(
      'Observation: Paul appeals to conscience is related to the new thought',
    );
    api.nodeReplies.push(createdNode(THOUGHT));
    api.edgeReplies.push(createdEdge(O, NEW, 'related_to'));
    api.graph = withNode(THOUGHT);
    submit();
    expect(
      await screen.findByText(
        'Thought added and linked to Observation: Paul appeals to conscience.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(selected()).toBe(NEW);
    expect(document.activeElement).toBe(canvas());
    expect(api.mutations()).toStrictEqual([
      {
        method: 'POST',
        path: `/studies/${STUDY_ID}/nodes`,
        body: { type: 'thought', text: 'It bears witness', expectedRevision: 4 },
        key: expect.stringMatching(/^[0-9a-f-]{36}$/),
      },
      {
        method: 'POST',
        path: `/studies/${STUDY_ID}/edges`,
        body: { sourceNodeId: O, targetNodeId: NEW, type: 'related_to', expectedRevision: 5 },
        key: expect.stringMatching(/^[0-9a-f-]{36}$/),
      },
    ]);
  });

  it('suggests a relationship for each type, and lets it be changed and turned round', async () => {
    await openFrom(Q);
    const choose = (name: string) => fireEvent.click(inDialog().getByRole('radio', { name }));
    choose('Conclusion');
    expect(relationship().value).toBe('answers');
    expect(textOf(dialog())).toContain('The new conclusion answers Question: What is conscience?');
    choose('Question');
    expect(textOf(dialog())).toContain(
      'Question: What is conscience? raises the question the new question',
    );
    choose('Thought');
    fireEvent.change(relationship(), { target: { value: 'explains' } });
    fireEvent.click(inDialog().getByRole('button', { name: 'Swap direction' }));
    expect(textOf(dialog())).toContain('The new thought explains Question: What is conscience?');
    // A choice is kept while another type is looked at.
    choose('Conclusion');
    choose('Thought');
    expect(relationship().value).toBe('explains');
  });

  it('sends nothing when the relationship has to point to a question', async () => {
    await openFrom(O);
    fireEvent.change(inDialog().getByLabelText('Text'), { target: { value: 'So it is' } });
    fireEvent.change(relationship(), { target: { value: 'answers' } });
    submit();
    expect(textOf(dialog())).toContain(EDGE_RULE_COPY.targetNotQuestion);
    expect(api.mutations()).toStrictEqual([]);
  });

  it('keeps the item when only the link fails, and tries the link again', async () => {
    await openFrom(O);
    fireEvent.change(inDialog().getByLabelText('Text'), { target: { value: 'It bears witness' } });
    api.nodeReplies.push(createdNode(THOUGHT));
    api.edgeReplies.push(new TypeError('offline'));
    api.graph = withNode(THOUGHT);
    submit();
    expect(textOf(await inDialog().findByRole('alert'))).toBe(ADD_FROM_COPY.notLinked('Thought'));
    api.edgeReplies.push(createdEdge(O, NEW, 'related_to'));
    fireEvent.click(inDialog().getByRole('button', { name: ADD_FROM_COPY.tryLink }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(selected()).toBe(NEW);
    const [, first, second] = api.mutations();
    expect(second).toStrictEqual(first);
  });

  it('can leave the item unlinked, and says so', async () => {
    await openFrom(O);
    fireEvent.change(inDialog().getByLabelText('Text'), { target: { value: 'It bears witness' } });
    api.nodeReplies.push(createdNode(THOUGHT));
    api.edgeReplies.push(jsonResponse(409, envelope('REVISION_CONFLICT')));
    api.graph = withNode(THOUGHT);
    submit();
    fireEvent.click(await inDialog().findByRole('button', { name: ADD_FROM_COPY.close }));
    expect(screen.getByText(ADD_FROM_COPY.unlinked('Thought'))).toBeTruthy();
    expect(selected()).toBe(NEW);
  });

  it('links to a passage the study already holds, instead of adding it twice', async () => {
    await openFrom(O, { ...STUDY, startingReference: reference });
    fireEvent.click(inDialog().getByRole('radio', { name: 'Scripture' }));
    api.resolveReplies.push(jsonResponse(200, { outcome: 'resolved', reference }));
    fireEvent.change(inDialog().getByLabelText('Passage'), { target: { value: 'Rom 9:1' } });
    fireEvent.click(inDialog().getByRole('button', { name: 'Resolve' }));
    await inDialog().findByText(/^Resolved: Romans 9:1/);
    api.nodeReplies.push(createdNode(NODES[2] as NodeSummary, 'focused_existing'));
    api.edgeReplies.push(createdEdge(O, S, 'references'));
    submit();
    expect(
      await screen.findByText(
        ADD_FROM_COPY.existing('Romans 9:1', 'Observation: Paul appeals to conscience'),
      ),
    ).toBeTruthy();
    expect(selected()).toBe(S);
    expect(api.mutations().at(-1)?.body).toStrictEqual({
      sourceNodeId: O,
      targetNodeId: S,
      type: 'references',
      expectedRevision: 5,
    });
  });

  it('links nothing when the passage is the item started from', async () => {
    await openFrom(S, { ...STUDY, startingReference: reference });
    fireEvent.click(inDialog().getByRole('radio', { name: 'Scripture' }));
    api.resolveReplies.push(jsonResponse(200, { outcome: 'resolved', reference }));
    fireEvent.change(inDialog().getByLabelText('Passage'), { target: { value: 'Rom 9:1' } });
    fireEvent.click(inDialog().getByRole('button', { name: 'Resolve' }));
    await inDialog().findByText(/^Resolved: Romans 9:1/);
    api.nodeReplies.push(createdNode(NODES[2] as NodeSummary, 'focused_existing'));
    submit();
    expect(await screen.findByText(NODE_ADD_COPY.focused('Romans 9:1'))).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.mutations().filter((sent) => sent.path.endsWith('/edges'))).toStrictEqual([]);
  });

  it('adds nothing on Escape, and gives focus back', async () => {
    await openFrom(O);
    fireEvent.keyDown(inDialog().getByLabelText('Text'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(addButton());
    expect(selected()).toBe(O);
    expect(api.mutations()).toStrictEqual([]);
  });

  it('says why when the study was archived meanwhile', async () => {
    await openFrom(O);
    fireEvent.change(inDialog().getByLabelText('Text'), { target: { value: 'It bears witness' } });
    api.nodeReplies.push(jsonResponse(422, envelope('STUDY_ARCHIVED')));
    submit();
    expect(textOf(await screen.findByRole('alert'))).toBe(ADD_FROM_LOCKED);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('is in the quick actions, and beside the item only while it is the one selected', async () => {
    await openFrom(O);
    fireEvent.click(inDialog().getByRole('button', { name: 'Cancel' }));
    (addButton() as HTMLElement).focus();
    fireEvent.keyDown(addButton() as HTMLElement, { key: 'Escape' });
    expect(addButton()).toBeNull();
    expect(document.activeElement).toBe(item(O));
    fireEvent.contextMenu(item(Q));
    fireEvent.click(screen.getByRole('menuitem', { name: GRAPH_COPY.addFrom }));
    expect(textOf(dialog())).toContain('Question: What is conscience?');
  });
});

it('is not offered in a study that is read-only, and Delete on it deletes nothing', async () => {
  await openFrom(O);
  fireEvent.click(inDialog().getByRole('button', { name: 'Cancel' }));
  fireEvent.keyDown(addButton() as HTMLElement, { key: 'Delete' });
  expect(screen.queryByRole('dialog')).toBeNull();
  cleanup();
  renderWithQuery(<GraphSection study={{ ...STUDY, lifecycle: 'archived' }} />);
  await screen.findByRole('group', { name: 'Study graph' });
  fireEvent.click(item(O));
  expect(addButton()).toBeNull();
});

describe('Dragging from an item to empty ground', () => {
  function drop(over: () => Element, to: { x: number; y: number }, toHandle: unknown = null) {
    document.elementFromPoint = over;
    act(() =>
      flow.props?.onConnectEnd?.(new MouseEvent('mouseup', { clientX: 5, clientY: 5 }), {
        from: { x: 0, y: 0 },
        to,
        fromNode: { id: O },
        toHandle,
      } as FinalConnectionState),
    );
  }

  it('asks what to add there, but not for a slip, another item or a finished connection', async () => {
    await openFrom(O);
    fireEvent.click(inDialog().getByRole('button', { name: 'Cancel' }));
    const ground = () => canvas().querySelector('.react-flow__pane') as Element;
    drop(ground, { x: 5, y: 5 });
    drop(() => item(Q), { x: 200, y: 0 });
    drop(ground, { x: 200, y: 0 }, { id: null });
    drop(() => document.body, { x: 200, y: 0 });
    expect(screen.queryByRole('dialog')).toBeNull();
    drop(ground, { x: 200, y: 0 });
    expect(textOf(dialog())).toContain('Observation: Paul appeals to conscience');
  });
});

describe('The suggested relationship', () => {
  it('is always one the server accepts', () => {
    for (const from of STUDY_NODE_TYPES) {
      for (const added of STUDY_NODE_TYPES) {
        const link = suggestedLink(from, added);
        expect(EDGE_TYPES).toContain(link.type);
        expect(linkAllowed(link, from, added)).toBe(true);
      }
    }
  });
});
