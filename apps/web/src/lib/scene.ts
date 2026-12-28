import type { NodePicture, StudyNodeType } from '@bible-artisan/contracts';

/**
 * The study scene's drawing rules (docs/design/design-system.md): what each item type looks like,
 * the size of a block, and how a wire runs between two of them. Pure geometry in canvas units; no
 * React, no React Flow and no stored data.
 */

export interface XY {
  x: number;
  y: number;
}

/** Half the width and height of a block's top face: a 2:1-ish diamond, the isometric ground. */
export const BLOCK_W = 106;
export const BLOCK_H = 61;

/** An item's box on the canvas, picture and label included, and where its block stands in it. */
export const NODE_WIDTH = 240;
export const NODE_HEIGHT = 330;
export const BASE: XY = { x: 120, y: 200 };

/**
 * The angled grid: one step along either isometric axis is (130, ±75). Two steps is the distance
 * between neighbours, so a wire between them runs exactly along an axis.
 */
export const GRID_X = 130;
export const GRID_Y = 75;

/** An item type's picture and block. Colour is one signal of three: the picture and name are others. */
export interface BlockStyle {
  /** File name in /scene, without the extension. */
  picture: string;
  top: string;
  left: string;
  right: string;
  /** How tall the block stands. */
  depth: number;
}

export const BLOCK_STYLE: Record<StudyNodeType, BlockStyle> = {
  scripture: { picture: 'book', top: '#fdeabc', left: '#f0c869', right: '#d9a944', depth: 32 },
  question: { picture: 'lantern', top: '#dbe9fb', left: '#a9c8ee', right: '#7fa6d6', depth: 42 },
  observation: {
    picture: 'magnifier',
    top: '#d3efe9',
    left: '#93cfc4',
    right: '#69aea2',
    depth: 32,
  },
  thought: { picture: 'quill', top: '#ece4f6', left: '#c9b5e0', right: '#a68fc6', depth: 32 },
  conclusion: { picture: 'cairn', top: '#e2f1d3', left: '#b5d79a', right: '#8dba6e', depth: 58 },
  source: { picture: 'books', top: '#efe9e0', left: '#cfc4b5', right: '#aea18f', depth: 32 },
};

export const NODE_PICTURE_NAMES: Record<NodePicture, string> = {
  tablet: 'Stone tablets',
  lamp: 'Oil lamp',
  tree: 'Fruit tree',
  mountain: 'Mountain',
  jar: 'Clay jar',
  crown: 'Crown',
  gate: 'City gate',
  ship: 'Ship',
  iron: 'Hot iron',
};

export function pictureSrc(type: StudyNodeType, picture?: string | null): string {
  return `/scene/${picture ?? BLOCK_STYLE[type].picture}.webp`;
}

const point = ({ x, y }: XY) => `${round(x)} ${round(y)}`;
const round = (n: number) => Math.round(n * 10) / 10;

/** An SVG path through `points` with corners rounded to `radius`; `closed` joins the ends. */
export function roundedPath(points: readonly XY[], radius: number, closed = false): string {
  const n = points.length;
  let d = '';
  points.forEach((p, i) => {
    const move = d === '' ? 'M' : 'L';
    if (!closed && (i === 0 || i === n - 1)) {
      d += `${move}${point(p)}`;
      return;
    }
    const toward = (q: XY): XY => {
      const length = Math.hypot(q.x - p.x, q.y - p.y);
      const k = length === 0 ? 0 : Math.min(radius, length / 2) / length;
      return { x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k };
    };
    const before = toward(points[(i + n - 1) % n] as XY);
    const after = toward(points[(i + 1) % n] as XY);
    d += `${move}${point(before)}Q${point(p)} ${point(after)}`;
  });
  return closed ? `${d}Z` : d;
}

/** The four paths of a block standing at `base` (its ground centre). */
export function blockPaths(base: XY, depth: number) {
  const top = base.y - depth;
  const { x } = base;
  const face: XY[] = [
    { x: x - BLOCK_W, y: top },
    { x, y: top - BLOCK_H },
    { x: x + BLOCK_W, y: top },
    { x, y: top + BLOCK_H },
  ];
  const outline: XY[] = [
    { x: x - BLOCK_W, y: top },
    { x, y: top - BLOCK_H },
    { x: x + BLOCK_W, y: top },
    { x: x + BLOCK_W, y: base.y },
    { x, y: base.y + BLOCK_H },
    { x: x - BLOCK_W, y: base.y },
  ];
  return {
    outline: roundedPath(outline, 22, true),
    top: roundedPath(face, 24, true),
    right: `M${x} ${top + BLOCK_H}L${x + BLOCK_W} ${top}V${base.y + BLOCK_H}H${x}Z`,
    topCentre: { x, y: top },
  };
}

/** An item's ground centre from its canvas position (the top-left of its box). */
export const baseOf = (position: XY): XY => ({ x: position.x + BASE.x, y: position.y + BASE.y });

/** Shorter than this along an axis, a corner would hide inside a block: go straight instead. */
const MIN_LEG = 1;

/**
 * The ways a wire can run from `from` to `to` (ground centres), best first: straight when they
 * share an isometric axis; else round one corner or the other, each leg along an axis; else
 * straight across.
 */
export function wireRoutes(from: XY, to: XY): XY[][] {
  const across = (to.x - from.x) / GRID_X;
  const down = (to.y - from.y) / GRID_Y;
  const a = (across + down) / 2;
  const b = (across - down) / 2;
  const straight = [from, to];
  if (Math.min(Math.abs(a), Math.abs(b)) < MIN_LEG) return [straight];
  const alongA = { x: from.x + a * GRID_X, y: from.y + a * GRID_Y };
  const alongB = { x: from.x + b * GRID_X, y: from.y - b * GRID_Y };
  // The corner nearer the bottom reads best: blocks and pictures stand up, away from it.
  const corners = alongA.y >= alongB.y ? [alongA, alongB] : [alongB, alongA];
  return [...corners.map((corner) => [from, corner, to]), straight];
}

/** Whether a point is on a block standing at `base`, its picture and label included. */
function onBlock(p: XY, base: XY): boolean {
  const dx = Math.abs(p.x - base.x);
  const dy = p.y - base.y;
  if (dy > BLOCK_H) return dx < NODE_WIDTH / 2 && dy < NODE_HEIGHT - BASE.y;
  if (dy < -BLOCK_H) return dx < 60 && dy > -BASE.y;
  return dx / BLOCK_W + Math.max(0, Math.abs(dy) - 20) / BLOCK_H < 1;
}

/** Which of `wireRoutes` crosses the fewest of `others` (ground centres of the other items). */
export function clearestRoute(from: XY, to: XY, others: readonly XY[]): number {
  const routes = wireRoutes(from, to);
  if (routes.length === 1) return 0;
  let best = 0;
  let fewest = Infinity;
  routes.forEach((route, index) => {
    const crossed = others.filter((base) =>
      route.some((p, i) => {
        const next = route[i + 1];
        if (!next) return false;
        const steps = Math.max(1, Math.ceil(Math.hypot(next.x - p.x, next.y - p.y) / 40));
        for (let s = 0; s <= steps; s += 1) {
          const t = s / steps;
          if (onBlock({ x: p.x + (next.x - p.x) * t, y: p.y + (next.y - p.y) * t }, base)) {
            return true;
          }
        }
        return false;
      }),
    ).length;
    if (crossed < fewest) {
      fewest = crossed;
      best = index;
    }
  });
  return best;
}

/** Where a wire leaves (or reaches) a block, heading for `toward`: just outside its outline. */
function edgePoint(base: XY, depth: number, toward: XY): XY {
  const dx = toward.x - base.x;
  const dy = toward.y - base.y;
  const reach = Math.abs(dx) / BLOCK_W + Math.abs(dy) / BLOCK_H;
  if (reach === 0) return base;
  // Behind the block (going up), its height hides that much more of the wire.
  const k = (dy < 0 ? (depth + BLOCK_H) / BLOCK_H + 0.2 : 1.2) / reach;
  return { x: base.x + dx * Math.min(k, 1), y: base.y + dy * Math.min(k, 1) };
}

export interface Wire {
  path: string;
  end: XY;
  /** The arrowhead's direction, in degrees. */
  angle: number;
  /** Where the relationship's words go. */
  label: XY;
}

/** The drawn wire along one of `wireRoutes`, trimmed to the outline of both blocks. */
export function wire(
  from: { base: XY; depth: number },
  to: { base: XY; depth: number },
  route: number,
): Wire {
  const routes = wireRoutes(from.base, to.base);
  const points = [...((routes[route] ?? routes[0]) as XY[])];
  const last = points.length - 1;
  points[0] = edgePoint(from.base, from.depth, points[1] as XY);
  points[last] = edgePoint(to.base, to.depth, points[last - 1] as XY);
  const end = points[last];
  const before = points[last - 1] as XY;
  // The words go with the longest leg.
  let longest: [XY, XY] = [points[0], points[1] as XY];
  for (let i = 1; i < last; i += 1) {
    const leg: [XY, XY] = [points[i] as XY, points[i + 1] as XY];
    if (distance(...leg) > distance(...longest)) longest = leg;
  }
  // Above the wire, and to the side it leans away from, so the wire itself stays in sight.
  const [p, q] = longest;
  const lean = (q.x - p.x) * (q.y - p.y) < 0 ? -1 : 1;
  return {
    path: roundedPath(points, 30),
    end,
    angle: (Math.atan2(end.y - before.y, end.x - before.x) * 180) / Math.PI,
    label: { x: (p.x + q.x) / 2 + lean * 16, y: (p.y + q.y) / 2 - 30 },
  };
}

const distance = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y);
