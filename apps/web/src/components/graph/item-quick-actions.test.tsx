import type { StudyResponse } from '@bible-artisan/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ITEM_DELETION_COPY } from '@/components/nodes/use-item-deletion';
import { nodeOptionText } from '@/lib/nodes';
import { useGraphView } from '@/lib/graph-store';
import {
  deletedNode,
  GRAPH,
  NODES,
  O,
  Q,
  STUDY,
  STUDY_ID,
  stubGraphApi,
} from '@/test/graph-fixtures';
import { renderWithQuery, textOf } from '@/test/render';
import { GRAPH_COPY, GraphSection } from './graph-section';

let api: ReturnType<typeof stubGraphApi>;

beforeEach(() => {
  api = stubGraphApi();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const byId = (id: string) => NODES.find((n) => n.id === id);
const canvas = () => screen.getByRole('group', { name: 'Study graph' });
const item = (id: string) =>
  canvas().querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`) as HTMLElement;
const dialog = () => screen.getByRole('dialog', { name: 'Delete this item?' });

function Selected() {
  return <output data-testid="selected">{useGraphView((s) => s.selectedNodeIds).join()}</output>;
}
const selected = () => textOf(screen.getByTestId('selected'));

async function openCanvas(study: StudyResponse = STUDY) {
  renderWithQuery(
    <>
      <GraphSection study={study} />
      <Selected />
    </>,
  );
  await screen.findByRole('group', { name: 'Study graph' });
}

describe('Deleting from the scene', () => {
  it.each(['Delete', 'Backspace'])(
    'asks about the focused item on %s, and deletes it once confirmed',
    async (key) => {
      await openCanvas();
      item(O).focus();
      fireEvent.keyDown(item(O), { key });
      expect(textOf(dialog())).toContain('Observation: Paul appeals to conscience');
      expect(textOf(dialog())).toContain('Its 2 relationships are removed with it.');
      // Escape closes only the dialog, and focus goes back to the item.
      fireEvent.keyDown(within(dialog()).getByRole('button', { name: 'Cancel' }), {
        key: 'Escape',
      });
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.activeElement).toBe(item(O));
      expect(api.mutations()).toStrictEqual([]);

      fireEvent.keyDown(item(O), { key });
      api.deleteReplies.push(deletedNode(byId(O)));
      api.graph = { ...GRAPH, nodes: NODES.filter((node) => node.id !== O), edges: [] };
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Delete' }));
      expect(
        await screen.findByText(
          `Deleted Observation: Paul appeals to conscience. ${ITEM_DELETION_COPY.undo}`,
        ),
      ).toBeTruthy();
      await waitFor(() => expect(item(O)).toBeNull());
      expect(document.activeElement).toBe(canvas());
      expect(api.mutations()).toStrictEqual([
        {
          method: 'DELETE',
          path: `/studies/${STUDY_ID}/nodes/${O}`,
          body: { expectedRevision: 1 },
          key: expect.stringMatching(/^[0-9a-f-]{36}$/),
        },
      ]);
    },
  );

  it('takes the selected item when the scene itself has focus, but never several at once', async () => {
    await openCanvas();
    fireEvent.click(item(Q));
    canvas().focus();
    fireEvent.keyDown(canvas(), { key: 'Delete' });
    expect(textOf(dialog())).toContain('Question: What is conscience?');
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }));

    // React Flow counts the keys held down.
    fireEvent.keyUp(document, { key: 'Delete' });
    fireEvent.keyDown(document, { key: 'Shift' });
    fireEvent.click(item(O), { shiftKey: true });
    fireEvent.keyUp(document, { key: 'Shift' });
    expect(selected()).toBe(`${Q},${O}`);
    fireEvent.keyDown(item(O), { key: 'Delete' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(GRAPH_COPY.deleteOne)).toBeTruthy();
    // The message goes with the selection it was about.
    fireEvent.keyDown(item(O), { key: 'Escape' });
    expect(selected()).toBe('');
    expect(screen.queryByText(GRAPH_COPY.deleteOne)).toBeNull();
  });

  it('does nothing on a button, or with a shortcut key held', async () => {
    await openCanvas();
    fireEvent.click(item(O));
    fireEvent.keyDown(screen.getByRole('button', { name: 'Fit all' }), { key: 'Delete' });
    fireEvent.keyDown(item(O), { key: 'Backspace', metaKey: true });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('does nothing in a study that is read-only', async () => {
    await openCanvas({ ...STUDY, lifecycle: 'archived' });
    fireEvent.click(item(O));
    fireEvent.keyDown(item(O), { key: 'Delete' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
