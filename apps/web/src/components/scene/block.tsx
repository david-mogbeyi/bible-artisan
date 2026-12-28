import { NODE_TYPE_NAMES, type StudyNodeType } from '@bible-artisan/contracts';
import { useId } from 'react';
import {
  BASE,
  BLOCK_H,
  BLOCK_STYLE,
  BLOCK_W,
  blockPaths,
  NODE_HEIGHT,
  NODE_WIDTH,
  pictureSrc,
} from '@/lib/scene';

/** The side of a picture standing on a block. */
export const PICTURE = 196;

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
        stroke={selected ? 'var(--color-accent)' : `var(--color-node-${type})`}
        strokeWidth={selected ? 6 : 2.5}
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
          <stop offset=".35" stopColor="var(--color-shade)" stopOpacity=".34" />
          <stop offset="1" stopColor="var(--color-shade)" stopOpacity="0" />
        </radialGradient>
      </defs>
    </svg>
  );
}

/**
 * A block with its picture outside the canvas (Home, New study, sign-in): a still drawing of an
 * item of this type, sized by its class. It says nothing by itself; the words stand beside it.
 */
export function StillBlock({
  type,
  faint = false,
  className = 'w-36',
}: {
  type: StudyNodeType;
  /** There is no such item yet. */
  faint?: boolean;
  className?: string;
}) {
  const id = useId();
  const { top, left, right, depth } = BLOCK_STYLE[type];
  const paths = blockPaths(BASE, depth);
  const highest = BASE.y - depth - 142;
  return (
    <svg
      aria-hidden="true"
      data-block={NODE_TYPE_NAMES[type]}
      viewBox={`0 ${highest} ${NODE_WIDTH} ${BASE.y + BLOCK_H + 26 - highest}`}
      className={`h-auto shrink-0 ${faint ? 'opacity-45 grayscale-[35%]' : ''} ${className}`}
    >
      <defs>
        <radialGradient id={`${id}-shadow`}>
          <stop offset=".35" stopColor="var(--color-shade)" stopOpacity=".3" />
          <stop offset="1" stopColor="var(--color-shade)" stopOpacity="0" />
        </radialGradient>
        <clipPath id={`${id}-clip`}>
          <path d={paths.outline} />
        </clipPath>
      </defs>
      <ellipse cx={BASE.x} cy={BASE.y + 24} rx="119" ry="60" fill={`url(#${id}-shadow)`} />
      <g clipPath={`url(#${id}-clip)`}>
        <path d={paths.outline} fill={left} />
        <path d={paths.right} fill={right} />
        <path d={paths.top} fill={top} stroke="#fff" strokeOpacity=".75" strokeWidth="3" />
      </g>
      <path d={paths.outline} fill="none" stroke={`var(--color-node-${type})`} strokeWidth="2.5" />
      <ellipse
        cx={paths.topCentre.x + 4}
        cy={paths.topCentre.y + 4}
        rx="56"
        ry="28"
        fill={right}
        opacity=".45"
      />
      <image
        href={pictureSrc(type)}
        x={BASE.x - PICTURE / 2}
        y={highest}
        width={PICTURE}
        height={PICTURE}
      />
    </svg>
  );
}
