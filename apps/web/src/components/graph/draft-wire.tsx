'use client';

import {
  BaseEdge,
  EdgeLabelRenderer,
  type EdgeProps,
  useInternalNode,
  useStore,
} from '@xyflow/react';
import { Sparkles } from 'lucide-react';
import { memo } from 'react';
import type { DraftFlowEdge } from '@/lib/draft-view';
import { baseOf, wire } from '@/lib/scene';
import { DraftButtons } from './draft-node';

/** Further out, wires run close together: their buttons would cover the nodes. */
const roomSelector = (state: { transform: [number, number, number] }) => state.transform[2] >= 0.7;

/**
 * A link that Claude suggests (ADR 0003): a thin dashed wire with its relationship in words and the
 * two buttons that decide on it. Adding it adds the drafted nodes at its ends too.
 */
function DraftWireComponent({ id, source, target, data }: EdgeProps<DraftFlowEdge>) {
  const from = useInternalNode(source);
  const to = useInternalNode(target);
  const room = useStore(roomSelector);
  if (!from || !to || !data) return null;
  const drawn = wire(
    { base: baseOf(from.internals.positionAbsolute), depth: data.fromDepth },
    { base: baseOf(to.internals.positionAbsolute), depth: data.toDepth },
    data.route,
  );
  return (
    <>
      <BaseEdge id={id} path={drawn.path} className="scene-wire scene-wire-draft" />
      {data.directed ? (
        <path
          className="scene-arrow"
          d="M4 0-13-8V8Z"
          fill="var(--color-muted)"
          transform={`translate(${drawn.end.x} ${drawn.end.y})rotate(${drawn.angle})`}
        />
      ) : null}
      <EdgeLabelRenderer>
        <div
          className="scene-wire-label absolute flex items-center gap-1 rounded-full border-2 border-dashed border-line-strong bg-raise px-2 text-[14px] leading-[22px] font-semibold whitespace-nowrap text-ink"
          style={{
            transform: `translate(-50%,-50%) translate(${drawn.label.x}px,${drawn.label.y}px)`,
          }}
        >
          <Sparkles aria-hidden="true" className="size-3.5 text-muted" />
          <span className="sr-only">AI suggested:</span>
          {data.phrase}
          {room ? (
            <DraftButtons
              draft={data.draft}
              name={data.sentence}
              className="min-h-6 rounded-full px-1.5 text-[13px] font-semibold underline underline-offset-2 hover:bg-subtle"
            />
          ) : null}
        </div>
      </EdgeLabelRenderer>
    </>
  );
}

export const DraftWire = memo(DraftWireComponent);
