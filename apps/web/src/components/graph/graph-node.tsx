'use client';

import { NODE_ORIGIN_NAMES, NODE_TYPE_NAMES, type StudyNodeType } from '@bible-artisan/contracts';
import { Handle, type NodeProps, Position, useStore } from '@xyflow/react';
import { Check } from 'lucide-react';
import { memo, useState } from 'react';
import type { GraphFlowNode } from '@/lib/graph-view';
import { nodeStateText } from '@/lib/nodes';
import {
  BASE,
  BLOCK_STYLE,
  BLOCK_W,
  blockPaths,
  NODE_HEIGHT,
  NODE_WIDTH,
  pictureSrc,
} from '@/lib/scene';

/** The side of a picture standing on a block. */
const PICTURE = 196;
/** An item added this recently drops into place (nothing else on the canvas is animated in). */
const JUST_ADDED_MS = 5000;

/** True below 50% zoom: a boolean, so zooming re-renders a node only when it crosses the line. */
const compactSelector = (state: { transform: [number, number, number] }) =>
  state.transform[2] < 0.5;

/** One block's drawing, without its picture: the same for every item of a type. */
export function Block({ type, selected }: { type: StudyNodeType; selected: boolean }) {
  const { top, left, right, depth } = BLOCK_STYLE[type];
  const paths = blockPaths(BASE, depth);
  const clip = `scene-block-${type}`;
  return (
    <svg
      aria-hidden="true"
      width={NODE_WIDTH}
      height={NODE_HEIGHT}
      className="pointer-events-none absolute inset-0 overflow-visible"
    >
      <ellipse cx={BASE.x} cy={BASE.y + 24} rx={BLOCK_W * 1.35} ry="86" fill="url(#scene-shadow)" />
      <clipPath id={clip}>
        <path d={paths.outline} />
      </clipPath>
      <g clipPath={`url(#${clip})`}>
        <path d={paths.outline} fill={left} />
        <path d={paths.right} fill={right} />
        <path d={paths.top} fill={top} stroke="#fff" strokeOpacity=".75" strokeWidth="3" />
      </g>
      <path
        d={paths.outline}
        fill="none"
        stroke="var(--color-ink)"
        strokeWidth={selected ? 5 : 3}
        className="scene-outline"
      />
      <ellipse
        cx={paths.topCentre.x + 4}
        cy={paths.topCentre.y + 4}
        rx="56"
        ry="28"
        fill={right}
        opacity=".45"
      />
    </svg>
  );
}

/** Gradients every block shares, drawn once per canvas. */
export function SceneDefs() {
  return (
    <svg aria-hidden="true" width="0" height="0" className="absolute">
      <defs>
        <radialGradient id="scene-shadow">
          <stop offset=".35" stopColor="#3c4a4a" stopOpacity=".34" />
          <stop offset="1" stopColor="#3c4a4a" stopOpacity="0" />
        </radialGradient>
      </defs>
    </svg>
  );
}

/**
 * One study item in the scene, memoized: it re-renders only when its data object (built once per
 * snapshot), its selection or the 50% zoom line changes. A picture stands on a block coloured by
 * type, with a label under it that says everything in text: type, status or kind, the item's own
 * words, whose it is when it isn't the reader's, "Duplicate", "Branch root" and a collapsed root's
 * "+N hidden" (BIB-60). The selected item has a leaf label with a tick, a heavier outline and the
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
    ? '!size-4 !border-2 !border-ink !bg-raise opacity-0 transition-opacity group-hover/item:opacity-100 group-data-[selected]/item:opacity-100'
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
          className={`scene-label flex max-w-full flex-col items-center rounded-[18px] border-[2.5px] border-ink px-3.5 pt-1.5 pb-2 text-center text-ink ${
            selected ? 'bg-leaf' : 'bg-raise'
          }`}
        >
          <p className="flex items-center gap-1 text-[13px] leading-tight font-semibold text-muted">
            {selected ? (
              <>
                <Check aria-hidden="true" className="size-3 text-ink" strokeWidth={4} />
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
