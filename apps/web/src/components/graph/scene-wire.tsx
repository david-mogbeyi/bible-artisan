'use client';

import {
  BaseEdge,
  EdgeLabelRenderer,
  type EdgeProps,
  useInternalNode,
  useStore,
} from '@xyflow/react';
import { memo } from 'react';
import type { GraphFlowEdge } from '@/lib/graph-view';
import { baseOf, GRID_X, GRID_Y, wire } from '@/lib/scene';

const DOTS = [0, 700] as const;

/**
 * One relationship: a wire along the angled grid between two blocks, with an arrowhead unless it
 * reads the same both ways, and its words on it. "Contradicts" is dashed and clay as well as worded.
 * The wire of the selected item is heavier, and dots run along it while the scene is moving to it
 * (never with reduced motion).
 */
function SceneWireComponent({ id, source, target, data, selected }: EdgeProps<GraphFlowEdge>) {
  const from = useInternalNode(source);
  const to = useInternalNode(target);
  if (!from || !to || !data) return null;
  const current = selected || from.selected || to.selected;
  const drawn = wire(
    { base: baseOf(from.internals.positionAbsolute), depth: data.fromDepth },
    { base: baseOf(to.internals.positionAbsolute), depth: data.toDepth },
    data.route,
  );
  const color = data.opposes ? 'var(--color-danger)' : 'var(--color-ink)';
  return (
    <>
      <BaseEdge
        id={id}
        path={drawn.path}
        interactionWidth={24}
        // Classes, not inline styles, so keyboard focus can be drawn over them (globals.css).
        className={`scene-wire ${data.opposes ? 'scene-wire-opposes' : ''} ${current ? 'scene-wire-current' : ''}`}
      />
      {data.directed ? (
        <path
          className="scene-arrow"
          d="M4 0-13-8V8Z"
          fill={color}
          transform={`translate(${drawn.end.x} ${drawn.end.y})rotate(${drawn.angle})`}
        />
      ) : null}
      {/* Dots run along the selected item's wires for a few seconds, then stop. */}
      {to.selected || from.selected
        ? DOTS.map((delay) => (
            <circle
              key={delay}
              r="6"
              className="scene-dot"
              fill="var(--color-raise)"
              stroke={data.opposes ? color : '#2f8a43'}
              strokeWidth="3.5"
              style={{ offsetPath: `path("${drawn.path}")`, animationDelay: `${delay}ms` }}
            />
          ))
        : null}
      <EdgeLabelRenderer>
        {/* The edge itself carries the whole sentence as its accessible name. */}
        <span
          aria-hidden="true"
          className={`scene-wire-label absolute rounded-full border-2 px-2 text-[14px] leading-[22px] font-semibold whitespace-nowrap ${
            data.opposes
              ? 'border-danger bg-danger-soft text-danger'
              : 'border-line-strong bg-raise text-ink'
          } ${current ? '' : 'opacity-90'}`}
          style={{
            transform: `translate(-50%,-50%) translate(${drawn.label.x}px,${drawn.label.y}px)`,
          }}
        >
          {data.phrase}
        </span>
      </EdgeLabelRenderer>
    </>
  );
}

export const SceneWire = memo(SceneWireComponent);
export const EDGE_TYPES = { wire: SceneWire };

const transformOf = (state: { transform: [number, number, number] }) => state.transform;

/** The angled ground under the blocks, moving and scaling with the canvas. */
export function SceneGround() {
  const [x, y, zoom] = useStore(transformOf);
  const w = GRID_X * 2 * zoom;
  const h = GRID_Y * 2 * zoom;
  // Item boxes are (120, 200) from their ground centre: shift the lines so blocks sit on crossings.
  const offset = baseOf({ x: 0, y: 0 });
  return (
    <svg aria-hidden="true" className="absolute inset-0 -z-10 h-full w-full">
      <pattern
        id="scene-grid"
        width={w}
        height={h}
        patternUnits="userSpaceOnUse"
        x={x + offset.x * zoom}
        y={y + offset.y * zoom}
      >
        <path
          d={`M0 0L${w} ${h}M${w} 0L0 ${h}`}
          stroke="var(--color-ground-grid)"
          strokeWidth={Math.max(0.6, 1.3 * Math.min(zoom, 1))}
        />
      </pattern>
      <rect width="100%" height="100%" fill="url(#scene-grid)" opacity=".7" />
    </svg>
  );
}
