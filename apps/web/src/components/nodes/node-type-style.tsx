import { NODE_TYPE_NAMES, type StudyNodeType } from '@bible-artisan/contracts';
import {
  BookOpen,
  CircleCheck,
  CircleHelp,
  Eye,
  Lightbulb,
  type LucideIcon,
  ScrollText,
} from 'lucide-react';

/**
 * Each node type's icon and tint (docs/design/design-system.md). Color is never the only signal:
 * the icon is decorative and the type's name is always written beside it (WCAG 1.4.1).
 */
export const NODE_TYPE_STYLE: Record<
  StudyNodeType,
  { icon: LucideIcon; chip: string; accentBorder: string; tint: string }
> = {
  scripture: {
    icon: BookOpen,
    chip: 'bg-node-scripture-soft text-node-scripture border-node-scripture/25',
    accentBorder: 'border-l-node-scripture',
    tint: 'bg-node-scripture-soft',
  },
  observation: {
    icon: Eye,
    chip: 'bg-node-observation-soft text-node-observation border-node-observation/25',
    accentBorder: 'border-l-node-observation',
    tint: 'bg-node-observation-soft',
  },
  thought: {
    icon: Lightbulb,
    chip: 'bg-node-thought-soft text-node-thought border-node-thought/25',
    accentBorder: 'border-l-node-thought',
    tint: 'bg-node-thought-soft',
  },
  question: {
    icon: CircleHelp,
    chip: 'bg-node-question-soft text-node-question border-node-question/25',
    accentBorder: 'border-l-node-question',
    tint: 'bg-node-question-soft',
  },
  conclusion: {
    icon: CircleCheck,
    chip: 'bg-node-conclusion-soft text-node-conclusion border-node-conclusion/25',
    accentBorder: 'border-l-node-conclusion',
    tint: 'bg-node-conclusion-soft',
  },
  source: {
    icon: ScrollText,
    chip: 'bg-node-source-soft text-node-source border-node-source/25',
    accentBorder: 'border-l-node-source',
    tint: 'bg-node-source-soft',
  },
};

/** The type's icon and name as a tinted chip. */
export function NodeTypeChip({ type, className = '' }: { type: StudyNodeType; className?: string }) {
  const { icon: Icon, chip } = NODE_TYPE_STYLE[type];
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-px text-[11px] font-semibold tracking-wide uppercase ${chip} ${className}`}
    >
      <Icon aria-hidden="true" className="size-3" strokeWidth={2.25} />
      {NODE_TYPE_NAMES[type]}
    </span>
  );
}

/** The type's icon alone, decorative (its name is always written next to it). */
export function NodeTypeIcon({ type }: { type: StudyNodeType }) {
  const { icon: Icon } = NODE_TYPE_STYLE[type];
  return <Icon aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2.25} />;
}
