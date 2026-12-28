import {
  NODE_ORIGIN_NAMES,
  NODE_TYPE_NAMES,
  type NodeSummary,
  type StudyNodeType,
} from '@bible-artisan/contracts';
import { pictureSrc } from '@/lib/scene';
import { nodeStateText } from '@/lib/nodes';

export const DUPLICATE_BADGE = 'Duplicate';

/** Each item type's tint (docs/design/design-system.md), always beside the type's name (1.4.1). */
const TINT: Record<StudyNodeType, string> = {
  scripture: 'bg-node-scripture-soft',
  observation: 'bg-node-observation-soft',
  thought: 'bg-node-thought-soft',
  question: 'bg-node-question-soft',
  conclusion: 'bg-node-conclusion-soft',
  source: 'bg-node-source-soft',
};

/**
 * What an item's button says in a list: its type's picture (decorative), type, origin and state,
 * then its words. `verb` comes first for screen readers, where the list has several buttons.
 */
export function ItemSummary({ node, verb }: { node: NodeSummary; verb?: string }) {
  const state = nodeStateText(node);
  return (
    <span className="flex w-full min-w-0 items-center gap-3">
      <span
        aria-hidden="true"
        className={`grid size-11 shrink-0 place-items-center rounded-lg border border-ink/15 ${TINT[node.type]}`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- small, static and already webp */}
        <img src={pictureSrc(node.type)} alt="" className="size-9 object-contain" loading="lazy" />
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="flex flex-wrap items-center gap-1 text-[12px] text-muted">
          {verb ? <span className="sr-only">{verb}</span> : null} {NODE_TYPE_NAMES[node.type]} ·{' '}
          {NODE_ORIGIN_NAMES[node.origin]}
          {state ? ` · ${state}` : ''}
          {node.canonicalNodeId ? (
            <>
              {' · '}
              <span className="chip">{DUPLICATE_BADGE}</span>
            </>
          ) : null}
        </span>{' '}
        <span className="leading-snug font-semibold break-words text-ink">{node.label}</span>
      </span>
    </span>
  );
}
