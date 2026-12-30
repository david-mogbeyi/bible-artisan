'use client';

import { NODE_TYPE_NAMES } from '@bible-artisan/contracts';
import { Handle, type NodeProps, Position, useStore } from '@xyflow/react';
import { Sparkles } from 'lucide-react';
import { memo, useContext } from 'react';
import { Block, PICTURE } from '@/components/scene/block';
import type { DraftFlowNode } from '@/lib/draft-view';
import type { Draft } from '@/lib/drafts';
import { BASE, BLOCK_STYLE, BLOCK_W, pictureSrc } from '@/lib/scene';
import { DraftDecisionsContext } from './use-draft-decisions';

/** Below 50% zoom the words matter more than the buttons; the list above the scene has them too. */
const compactSelector = (state: { transform: [number, number, number] }) =>
  state.transform[2] < 0.5;

/** Add and Dismiss for one draft. `name` tells apart the many buttons that read the same. */
export function DraftButtons({
  draft,
  name,
  className = 'btn btn-sm',
}: {
  draft: Draft;
  name: string;
  className?: string;
}) {
  const decisions = useContext(DraftDecisionsContext);
  if (!decisions) return null;
  return (['add', 'dismiss'] as const).map((decision) => (
    <button
      key={decision}
      type="button"
      data-draft-decision=""
      aria-disabled={decisions.pending ? true : undefined}
      aria-label={`${decision === 'add' ? 'Add' : 'Dismiss'}: ${name}`}
      onClick={() => decisions.decide(decision, [draft])}
      className={`nodrag nopan pointer-events-auto ${className}`}
    >
      {decision === 'add' ? 'Add' : 'Dismiss'}
    </button>
  ));
}

/**
 * A node that Claude suggests (ADR 0003), where it would stand: a faint block with a dashed outline
 * and label that says "AI suggested" in words, and the two buttons that decide on it. Nothing about
 * it is in the study until Add.
 */
function DraftNodeComponent({ data: { draft } }: NodeProps<DraftFlowNode>) {
  const compact = useStore(compactSelector);
  const { depth } = BLOCK_STYLE[draft.type];
  const handleTop = BASE.y - depth / 2;
  return (
    <div className="scene-draft scene-drop relative h-full w-full">
      <div className="opacity-55">
        <Block type={draft.type} selected={false} />
        {/* eslint-disable-next-line @next/next/no-img-element -- a small local picture, as in GraphNode */}
        <img
          src={pictureSrc(draft.type)}
          alt=""
          width={PICTURE}
          height={PICTURE}
          draggable={false}
          decoding="async"
          className="pointer-events-none absolute max-w-none select-none"
          style={{ left: BASE.x - PICTURE / 2, top: BASE.y - depth - 142 }}
        />
      </div>
      <div
        className="absolute left-1/2 flex w-max max-w-[250px] -translate-x-1/2 flex-col items-center gap-1.5"
        style={{ top: BASE.y + 70 }}
      >
        <div className="scene-label flex max-w-full flex-col items-center rounded-[16px] border-2 border-dashed border-line-strong bg-raise px-3.5 pt-1.5 pb-2 text-center text-ink">
          <p className="flex items-center gap-1 text-[13px] leading-tight font-semibold text-muted">
            <Sparkles aria-hidden="true" className="size-3.5" />
            AI suggested · {NODE_TYPE_NAMES[draft.type]}
          </p>
          <p
            className={`line-clamp-2 leading-snug font-bold break-words ${
              compact ? 'text-[24px]' : 'text-[18px]'
            }`}
          >
            {draft.label}
          </p>
        </div>
        {compact ? null : (
          <div className="flex gap-1.5">
            <DraftButtons draft={draft} name={draft.label} />
          </div>
        )}
      </div>
      {/* Where its wires meet it; React Flow draws none without them. */}
      <Handle
        type="target"
        position={Position.Left}
        isConnectable={false}
        className="!pointer-events-none opacity-0"
        style={{ left: BASE.x - BLOCK_W, top: handleTop }}
      />
      <Handle
        type="source"
        position={Position.Right}
        isConnectable={false}
        className="!pointer-events-none opacity-0"
        style={{ left: BASE.x + BLOCK_W, right: 'auto', top: handleTop }}
      />
    </div>
  );
}

export const DraftNode = memo(DraftNodeComponent);
