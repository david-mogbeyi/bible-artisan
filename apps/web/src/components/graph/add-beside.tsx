import type { NodeSummary } from '@bible-artisan/contracts';
import { NodeToolbar, Position, useStore } from '@xyflow/react';
import { Plus } from 'lucide-react';
import { nodeOptionText } from '@/lib/nodes';

/** How far an item's label, at two lines, hangs below its box, in canvas units. */
const LABEL_BELOW = 50;

/**
 * "+ Add" under the selected item: the next item starts from the one it is next to. It keeps its
 * size at every zoom, and is a control of its own, outside the item, so neither hides the other
 * from a keyboard or a screen reader.
 */
export function AddBeside({
  node,
  onAdd,
}: {
  node: NodeSummary;
  onAdd: (node: NodeSummary, opener: HTMLElement) => void;
}) {
  const zoom = useStore((s) => s.transform[2]);
  return (
    <NodeToolbar
      nodeId={node.id}
      isVisible
      position={Position.Bottom}
      offset={LABEL_BELOW * zoom + 4}
    >
      <button
        type="button"
        aria-label={`Add from ${nodeOptionText(node)}`}
        aria-haspopup="dialog"
        title="Add an item linked to this one"
        onClick={(event) => onAdd(node, event.currentTarget)}
        className="btn btn-sm"
      >
        <Plus aria-hidden="true" className="size-3.5" />
        Add
      </button>
    </NodeToolbar>
  );
}
