'use client';

import { NODE_ORIGIN_NAMES, NODE_TYPE_NAMES } from '@bible-artisan/contracts';
import { Handle, type NodeProps, Position, useStore } from '@xyflow/react';
import { Check } from 'lucide-react';
import { memo, useState } from 'react';
import { Block, PICTURE } from '@/components/scene/block';
import type { GraphFlowNode } from '@/lib/graph-view';
import { nodeStateText } from '@/lib/nodes';
import { BASE, BLOCK_STYLE, BLOCK_W, pictureSrc } from '@/lib/scene';

/** An item added this recently drops into place (nothing else on the canvas is animated in). */
const JUST_ADDED_MS = 5000;

/** True below 50% zoom: a boolean, so zooming re-renders a node only when it crosses the line. */
const compactSelector = (state: { transform: [number, number, number] }) =>
  state.transform[2] < 0.5;

/**
 * One study item in the scene, memoized: it re-renders only when its data object (built once per
 * snapshot), its selection or the 50% zoom line changes. A picture stands on a block coloured by
 * type, with a label under it that says everything in text: type, status or kind, the item's own
 * words, whose it is when it isn't the reader's, "Duplicate", "Branch root" and a collapsed root's
 * "+N hidden" (BIB-60). The selected node has a black label with a tick, a heavier outline and the
 * word itself. Below 50% zoom the label grows and drops the extras (PRD section 12). On an editable
 * study at full width, two handles start a drag-to-connect (BIB-29) while the item is pointed at or
 * selected: a pointer shortcut whose keyboard path is "Connect…". They are never in the tab order.
 */
function GraphNodeComponent({ data, selected, isConnectable }: NodeProps<GraphFlowNode>) {
  const compact = useStore(compactSelector);
  const { summary, picture, branchRoot, hiddenCount } = data;
  const state = nodeStateText(summary);
  const { depth } = BLOCK_STYLE[summary.type];
  const [justAdded] = useState(
    () => Math.abs(Date.now() - Date.parse(summary.createdAt)) < JUST_ADDED_MS,
  );
  const handle = isConnectable
    ? '!size-4 !border-2 !border-accent !bg-raise opacity-0 transition-opacity group-hover/item:opacity-100 group-data-[selected]/item:opacity-100'
    : '!pointer-events-none opacity-0';
  const handleTop = BASE.y - depth / 2;
  return (
    <div
      data-selected={selected || undefined}
      className={`scene-item group/item relative h-full w-full ${justAdded ? 'scene-drop' : ''}`}
    >
      <Block type={summary.type} selected={selected} />
      {/* eslint-disable-next-line @next/next/no-img-element -- a small local picture, drawn many times in a zoomed canvas */}
      <img
        src={pictureSrc(summary.type, picture)}
        alt=""
        width={PICTURE}
        height={PICTURE}
        draggable={false}
        decoding="async"
        className="pointer-events-none absolute max-w-none select-none"
        style={{ left: BASE.x - PICTURE / 2, top: BASE.y - depth - 142 }}
      />
      <div
        className="absolute left-1/2 flex w-max max-w-[250px] -translate-x-1/2 flex-col items-center gap-1"
        style={{ top: BASE.y + 70 }}
      >
        <div
          className={`scene-label flex max-w-full flex-col items-center rounded-[16px] border-2 px-3.5 pt-1.5 pb-2 text-center ${
            selected
              ? 'border-accent-hover bg-accent text-on-accent'
              : 'border-line-strong bg-raise text-ink'
          }`}
        >
          <p
            className={`flex items-center gap-1 text-[13px] leading-tight font-semibold ${
              selected ? 'text-on-accent' : 'text-muted'
            }`}
          >
            {selected ? (
              <>
                <Check aria-hidden="true" className="size-3" strokeWidth={4} />
                <span className="sr-only">Selected</span>
              </>
            ) : null}
            <span>{NODE_TYPE_NAMES[summary.type]}</span>
            {state && !compact ? <span className="line-clamp-1">({state})</span> : null}
          </p>
          <p
            className={`line-clamp-2 leading-snug font-bold break-words ${
              compact ? 'text-[24px]' : 'text-[18px]'
            }`}
          >
            {summary.label}
          </p>
        </div>
        {!compact || hiddenCount > 0 ? (
          <p className="flex flex-wrap justify-center gap-1 empty:hidden">
            {!compact && summary.origin === 'ai' ? (
              <span className="chip !text-[13px]">{NODE_ORIGIN_NAMES.ai}</span>
            ) : null}
            {!compact && summary.canonicalNodeId ? (
              <span className="chip !text-[13px]">Duplicate</span>
            ) : null}
            {!compact && branchRoot ? <span className="chip !text-[13px]">Branch root</span> : null}
            {hiddenCount > 0 ? (
              <span className="chip !text-[13px]">
                +{hiddenCount.toLocaleString('en-US')} hidden
              </span>
            ) : null}
          </p>
        ) : null}
      </div>
      <Handle
        type="target"
        position={Position.Left}
        isConnectable={isConnectable}
        className={handle}
        style={{ left: BASE.x - BLOCK_W, top: handleTop }}
      />
      <Handle
        type="source"
        position={Position.Right}
        isConnectable={isConnectable}
        className={handle}
        style={{ left: BASE.x + BLOCK_W, right: 'auto', top: handleTop }}
      />
    </div>
  );
}

export const GraphNode = memo(GraphNodeComponent);

/** Stable for React Flow (a new object each render would remount every node). */
export const NODE_TYPES = { study: GraphNode };
