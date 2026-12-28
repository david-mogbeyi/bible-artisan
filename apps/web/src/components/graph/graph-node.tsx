'use client';

import { NODE_ORIGIN_NAMES, NODE_TYPE_NAMES } from '@bible-artisan/contracts';
import { Handle, type NodeProps, Position, useStore } from '@xyflow/react';
import { memo } from 'react';
import type { GraphFlowNode } from '@/lib/graph-view';
import { nodeStateText } from '@/lib/nodes';
import { NODE_TYPE_STYLE } from '@/components/nodes/node-type-style';

/** Visible (and a pointer target) only while the node is connectable. */
const handleClass = (connectable: boolean) =>
  connectable ? '!h-3 !w-3 !border-canvas !bg-accent' : 'opacity-0';

/** True below 50% zoom: a boolean, so zooming re-renders a node only when it crosses the line. */
const compactSelector = (state: { transform: [number, number, number] }) =>
  state.transform[2] < 0.5;

/**
 * One study node on the canvas (BIB-28), memoized: it re-renders only when its data object (built
 * once per snapshot), its selection or the 50% zoom line changes. Everything is text: type, label,
 * origin, status or kind, "Duplicate", "Branch root", a collapsed root's "+N hidden" (BIB-60) and
 * "Selected", never color or position
 * alone. Below 50% zoom only the type, label, status and "Selected" show (PRD section 12). Edges
 * attach to the handles; on an editable study at full width they show and start a drag-to-connect
 * (BIB-29), a pointer shortcut whose keyboard path is "Connect…". They are never in the tab order.
 */
function GraphNodeComponent({ data, selected, isConnectable }: NodeProps<GraphFlowNode>) {
  const compact = useStore(compactSelector);
  const { summary, branchRoot, hiddenCount } = data;
  const state = nodeStateText(summary);
  const style = NODE_TYPE_STYLE[summary.type];
  const Icon = style.icon;
  return (
    <div
      className={`flex h-full w-full flex-col gap-1 overflow-hidden rounded-lg border border-l-4 bg-surface px-2.5 py-1.5 text-left text-[11px] leading-snug shadow-[0_1px_2px_rgb(28_25_23/0.06)] ${style.accentBorder} ${
        selected ? 'border-accent ring-2 ring-accent/70' : 'border-line-strong/50'
      }`}
    >
      <Handle
        type="target"
        position={Position.Top}
        isConnectable={isConnectable}
        className={handleClass(isConnectable)}
      />
      <p className="flex flex-wrap items-center gap-1 text-[10px] font-semibold tracking-wide text-muted uppercase">
        <Icon aria-hidden="true" className="size-3" strokeWidth={2.25} />
        <span>{NODE_TYPE_NAMES[summary.type]}</span>
        {!compact ? (
          <span className="font-medium normal-case tracking-normal">
            · {NODE_ORIGIN_NAMES[summary.origin]}
          </span>
        ) : null}
        {state ? <span className="font-medium normal-case tracking-normal">· {state}</span> : null}
      </p>
      <p className="line-clamp-2 break-words text-[12px] font-medium text-ink">{summary.label}</p>
      <p className="flex flex-wrap gap-1">
        {!compact && summary.canonicalNodeId ? <span className="chip !px-1.5 !text-[10px]">Duplicate</span> : null}
        {!compact && branchRoot ? <span className="chip !px-1.5 !text-[10px]">Branch root</span> : null}
        {hiddenCount > 0 ? (
          <span className="chip !px-1.5 !text-[10px]">+{hiddenCount.toLocaleString('en-US')} hidden</span>
        ) : null}
        {selected ? <span className="chip !border-accent !px-1.5 !text-[10px] !text-accent">Selected</span> : null}
      </p>
      <Handle
        type="source"
        position={Position.Bottom}
        isConnectable={isConnectable}
        className={handleClass(isConnectable)}
      />
    </div>
  );
}

export const GraphNode = memo(GraphNodeComponent);

/** Stable for React Flow (a new object each render would remount every node). */
export const NODE_TYPES = { study: GraphNode };
