import type { NodeSummary, StudyResponse } from '@bible-artisan/contracts';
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
import { expectNoA11yViolations } from '@/test/axe';
import { renderWithQuery, textOf } from '@/test/render';
import { CONNECT_COPY } from './connect-dialog';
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

describe('Quick actions on an item', () => {
  const menu = () =>
    screen.getByRole('menu', {
      name: `Quick actions for ${nodeOptionText(byId(O) as NodeSummary)}`,
    });
  const actions = () => within(menu()).getAllByRole('menuitem').map(textOf);

  it('opens on a right-click, picks the item, and moves with the arrow keys', async () => {
    await openCanvas();
    expect(fireEvent.contextMenu(item(O), { clientX: 40, clientY: 50 })).toBe(false);
    expect(selected()).toBe(O);
    expect(actions()).toStrictEqual([
      GRAPH_COPY.menuOpenEdit,
      GRAPH_COPY.addFrom,
      GRAPH_COPY.menuConnect,
      GRAPH_COPY.menuFocus,
      GRAPH_COPY.menuDelete,
    ]);
    await expectNoA11yViolations(menu());
    const focused = () => textOf(document.activeElement);
    expect(focused()).toBe(GRAPH_COPY.menuOpenEdit);
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowUp' });
    expect(focused()).toBe(GRAPH_COPY.menuDelete);
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowDown' });
    expect(focused()).toBe(GRAPH_COPY.menuOpenEdit);
    // Escape closes the menu alone: the item stays picked and takes focus back.
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(item(O));
    expect(selected()).toBe(O);
  });

  it('opens from the keyboard, and closes on a press elsewhere', async () => {
    await openCanvas();
    item(O).focus();
    fireEvent.keyDown(item(O), { key: 'F10', shiftKey: true });
    expect(menu()).toBeTruthy();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('asks before deleting, connects from the item, and shows only what is linked', async () => {
    await openCanvas();
    const choose = (name: string) => {
      fireEvent.contextMenu(item(O));
      fireEvent.click(within(menu()).getByRole('menuitem', { name }));
      expect(screen.queryByRole('menu')).toBeNull();
    };
    choose(GRAPH_COPY.menuDelete);
    expect(textOf(dialog())).toContain('Observation: Paul appeals to conscience');
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    expect(document.activeElement).toBe(item(O));

    choose(GRAPH_COPY.menuConnect);
    const connect = screen.getByRole('dialog', { name: CONNECT_COPY.title });
    expect(within(connect).getByRole<HTMLSelectElement>('combobox', { name: 'From' }).value).toBe(
      O,
    );
    fireEvent.click(within(connect).getByRole('button', { name: 'Cancel' }));

    choose(GRAPH_COPY.menuFocus);
    expect(screen.getByRole('button', { name: 'Exit focus' })).toBeTruthy();
    expect(api.mutations()).toStrictEqual([]);
  });

  it('only looks, in a study that is read-only', async () => {
    await openCanvas({ ...STUDY, lifecycle: 'archived' });
    fireEvent.contextMenu(item(O));
    expect(actions()).toStrictEqual([GRAPH_COPY.menuOpen, GRAPH_COPY.menuFocus]);
  });
});
