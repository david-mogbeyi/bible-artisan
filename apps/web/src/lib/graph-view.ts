import {
  type Branch,
  EDGE_PHRASES,
  type GraphEdge,
  type GraphResponse,
  isSymmetricEdgeType,
  type NodeSummary,
  type StudyNodeType,
} from '@bible-artisan/contracts';
import type { Edge, Node } from '@xyflow/react';
import { branchNodeIds } from './branches';
import { nodeOptionText, nodeStateText } from './nodes';
import {
  BLOCK_STYLE,
  baseOf,
  clearestRoute,
  GRID_X,
  GRID_Y,
  NODE_HEIGHT,
  NODE_WIDTH,
  type XY,
} from './scene';

/**
 * The canvas view model (BIB-28): pure functions from the library-independent graph snapshot to
 * React Flow view objects and back. Domain DTOs in, React Flow objects out; the only thing that
 * ever returns to the API is `{ nodeId, x, y }`. Nothing here changes stored data: filters, focus,
 * branch collapse and show-only (BIB-60), and arrangement previews are presentation (FR-GRAPH-008).
 */

export { NODE_HEIGHT, NODE_WIDTH, type XY };

/** Below this width the canvas is read-only (PRD section 11: no drag editing on phones). */
export const MIN_EDIT_WIDTH = 900;

/** Arrange works on one atomic save's worth of nodes (PRD section 24 batch maximum). */
export const MAX_ARRANGE_NODES = 100;

export type Positions = Readonly<Record<string, XY>>;

/**
 * The snapshot's content, without its layout: what everything derived here is keyed on, so a
 * position save (a new `positions` and `viewRevision`) rebuilds nothing but moved nodes.
 */
export type GraphContent = Pick<GraphResponse, 'nodes' | 'edges' | 'branches'>;

/**
 * What a canvas node renders: the summary, whether it roots a branch, and how many members its
 * collapsed branch hides (0 when not collapsed). Built once per snapshot and view.
 */
export interface GraphNodeData extends Record<string, unknown> {
  summary: NodeSummary;
  /** The picture the user chose for a passage, or null for its type's own. */
  picture: string | null;
  branchRoot: boolean;
  hiddenCount: number;
  /** A short fact in words under the label, for a published study: "From AI". */
  badge?: string;
}

export type GraphFlowNode = Node<GraphNodeData, 'study'>;

/** What a wire renders: its relationship in words, and the route that crosses the fewest blocks. */
export interface GraphEdgeData extends Record<string, unknown> {
  phrase: string;
  /** Two-way relationships have no arrowhead. */
  directed: boolean;
  /** A relationship that disagrees: dashed and clay, besides its words. */
  opposes: boolean;
  route: number;
  fromDepth: number;
  toDepth: number;
}

export type GraphFlowEdge = Edge<GraphEdgeData, 'wire'>;

/** Oldest first, ties by id: the order every deterministic rule here uses. */
function byAge(a: NodeSummary, b: NodeSummary): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Oldest first, ties by id, for branches. */
function byBranchAge(a: Pick<Branch, 'id' | 'createdAt'>, b: Pick<Branch, 'id' | 'createdAt'>) {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Blocks are taller than the text cards layouts were first saved with, so the scene draws a stored
 * height at twice the distance and halves it again to save. A layout made before the scene opens as
 * its owner left it, only roomier, and nothing stored is ever rewritten to fit the new look.
 */
const HEIGHT_SCALE = 2;
export const toDisplay = (stored: XY): XY => ({ x: stored.x, y: stored.y * HEIGHT_SCALE });
export const toStored = (shown: XY): XY => ({ x: shown.x, y: shown.y / HEIGHT_SCALE });

export function storedPositions(positions: GraphResponse['positions']): Record<string, XY> {
  return Object.fromEntries(positions.map((p) => [p.nodeId, toDisplay(p)]));
}

/** Neighbours stand two grid steps apart, along an isometric axis. */
const STEP_X = GRID_X * 2;
const STEP_Y = GRID_Y * 2;
/** How many blocks wide the scene grows before it turns back. */
const COLUMNS = 6;
/** Two items closer than this both ways would overlap (a picture on a label, or worse). */
const CLEAR_X = STEP_X - 10;
const CLEAR_Y = 290;

const isMultiple = (value: number, step: number) =>
  Math.abs(value / step - Math.round(value / step)) < 0.01;

/** Whether every one of these positions sits on the angled grid. */
export function onGrid(positions: Iterable<XY>): boolean {
  for (const p of positions) if (!isMultiple(p.x, GRID_X) || !isMultiple(p.y, GRID_Y)) return false;
  return true;
}

const snapped = (p: XY): XY => ({
  x: Math.round(p.x / GRID_X) * GRID_X,
  y: Math.round(p.y / GRID_Y) * GRID_Y,
});

/**
 * The positions already taken, bucketed by item-sized cells, so checking a candidate looks at its
 * neighboring cells only (no scan of every node).
 */
class Occupancy {
  private readonly cells = new Map<string, XY[]>();
  minX = Infinity;
  maxX = -Infinity;
  minY = Infinity;
  maxY = -Infinity;

  constructor(taken: Iterable<XY>) {
    for (const position of taken) this.add(position);
  }

  add(position: XY): void {
    const key = `${Math.floor(position.x / CLEAR_X)}:${Math.floor(position.y / CLEAR_Y)}`;
    const cell = this.cells.get(key);
    if (cell) cell.push(position);
    else this.cells.set(key, [position]);
    this.minX = Math.min(this.minX, position.x);
    this.maxX = Math.max(this.maxX, position.x);
    this.minY = Math.min(this.minY, position.y);
    this.maxY = Math.max(this.maxY, position.y);
  }

  /** True when a node at `position` would overlap a taken one. */
  collides(position: XY): boolean {
    const cx = Math.floor(position.x / CLEAR_X);
    const cy = Math.floor(position.y / CLEAR_Y);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (const other of this.cells.get(`${cx + dx}:${cy + dy}`) ?? []) {
          if (
            Math.abs(other.x - position.x) < CLEAR_X &&
            Math.abs(other.y - position.y) < CLEAR_Y
          ) {
            return true;
          }
        }
      }
    }
    return false;
  }
}

/**
 * Every place around an item, nearest first: up and to the right, then down and to the right, then
 * the same to the left, then further out. All of them are along the grid's axes or two of them.
 */
const AROUND: readonly (XY & { cost: number })[] = (() => {
  const reach = 24;
  const places: { x: number; y: number; cost: number }[] = [];
  for (let i = -reach; i <= reach; i += 1) {
    for (let j = -reach; j <= reach; j += 1) {
      if ((i + j) % 2 !== 0 || (i === 0 && j === 0)) continue;
      const cost = Math.max(Math.abs(i), Math.abs(j)) + (i <= 0 ? 0.4 : 0) + (j > 0 ? 0.1 : 0);
      places.push({ x: i * STEP_X, y: j * STEP_Y, cost: cost + (i === 0 ? 0.3 : 0) });
    }
  }
  return places.sort((a, b) => a.cost - b.cost);
})();

/** What each row the scene would grow taller by is worth, against distance (a landscape canvas). */
const GROWTH_COST = 0.5;

/**
 * The best free place near `anchor`: close to it, without the scene growing wider than it should,
 * and rather where the scene already is than making it taller, so a chain zigzags along instead of
 * climbing away.
 */
function beside(anchor: XY, occupancy: Occupancy): XY {
  const left = Math.min(occupancy.minX, anchor.x);
  const right = Math.max(left + (COLUMNS - 1) * STEP_X, occupancy.maxX);
  let best: XY | null = null;
  let lowest = Infinity;
  for (const offset of AROUND) {
    // Sorted by cost: nothing further on can beat what is found.
    if (offset.cost >= lowest) break;
    const place = { x: anchor.x + offset.x, y: anchor.y + offset.y };
    if (place.x < left - 1 || place.x > right + 1) continue;
    const taller = Math.max(occupancy.minY - place.y, place.y - occupancy.maxY, 0) / STEP_Y;
    const cost = offset.cost + taller * GROWTH_COST;
    if (cost >= lowest || occupancy.collides(place)) continue;
    best = place;
    lowest = cost;
  }
  if (best) return best;
  // Everything near is taken (a hub with over a thousand links): start again below it all.
  return { x: left, y: occupancy.maxY + STEP_Y * 2 };
}

/**
 * Places `nodes` (oldest first) one at a time: each beside the newest already placed item it is
 * linked to, else beside its branch's root, else next along from the item before it. The same
 * input always gives the same places.
 */
function place(
  nodes: readonly NodeSummary[],
  links: ReadonlyMap<string, readonly string[]>,
  rootOf: ReadonlyMap<string, string>,
  placed: Map<string, XY>,
  occupancy: Occupancy,
  start: XY,
  previous: XY | null,
): Record<string, XY> {
  const result: Record<string, XY> = {};
  const order = new Map([...placed.keys()].map((id, index) => [id, index]));
  let last = previous;
  for (const node of nodes) {
    const linked = (links.get(node.id) ?? [])
      .filter((id) => placed.has(id))
      .sort((a, b) => (order.get(b) ?? 0) - (order.get(a) ?? 0))[0];
    const anchorId = linked ?? rootOf.get(node.id);
    const anchor = (anchorId ? placed.get(anchorId) : undefined) ?? last;
    const position = anchor ? beside(anchor, occupancy) : start;
    result[node.id] = position;
    placed.set(node.id, position);
    order.set(node.id, order.size);
    occupancy.add(position);
    last = position;
  }
  return result;
}

/**
 * Places for nodes with no stored or local position, never saved until moved. `previous` keeps a
 * node's place for the page session, so placing one node never makes another jump. A new node goes
 * beside what it is linked to, else beside the root of its oldest branch (BIB-60), else next along
 * the path, and never on top of another node.
 */
export function fallbackPositions(
  { nodes, edges, branches }: GraphContent,
  placed: Positions,
  previous: Positions = {},
): Record<string, XY> {
  const kept: Record<string, XY> = {};
  const unplaced: NodeSummary[] = [];
  const taken = new Map<string, XY>();
  for (const node of [...nodes].sort(byAge)) {
    const at = placed[node.id] ?? previous[node.id];
    if (!at) {
      unplaced.push(node);
      continue;
    }
    taken.set(node.id, at);
    if (!placed[node.id]) kept[node.id] = at;
  }
  if (unplaced.length === 0) return kept;

  /** Member node id → the root of the oldest branch it is a member of. */
  const rootOf = new Map<string, string>();
  for (const branch of [...branches].sort(byBranchAge)) {
    for (const id of branch.memberNodeIds) {
      if (!rootOf.has(id) && id !== branch.rootNodeId) rootOf.set(id, branch.rootNodeId);
    }
  }
  const last = [...taken.values()].at(-1) ?? null;
  return {
    ...kept,
    ...place(
      unplaced,
      adjacency(edges),
      rootOf,
      taken,
      new Occupancy(taken.values()),
      { x: 0, y: 0 },
      last,
    ),
  };
}

/** Undirected adjacency over live edges (focus ignores direction). */
function adjacency(edges: readonly GraphEdge[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  const link = (a: string, b: string) => {
    const list = map.get(a);
    if (list) list.push(b);
    else map.set(a, [b]);
  };
  for (const edge of edges) {
    link(edge.sourceNodeId, edge.targetNodeId);
    link(edge.targetNodeId, edge.sourceNodeId);
  }
  return map;
}

/** Hop distance from `start` over live edges, up to `maxDepth`. */
function distances(
  start: string,
  edges: readonly GraphEdge[],
  maxDepth: number,
): Map<string, number> {
  const next = adjacency(edges);
  const seen = new Map<string, number>([[start, 0]]);
  let frontier = [start];
  for (let depth = 1; depth <= maxDepth && frontier.length > 0; depth += 1) {
    const following: string[] = [];
    for (const id of frontier) {
      for (const other of next.get(id) ?? []) {
        if (seen.has(other)) continue;
        seen.set(other, depth);
        following.push(other);
      }
    }
    frontier = following;
  }
  return seen;
}

export interface FocusOption {
  nodeId: string;
  /** Hops shown around the node: 2 by default, +1 per Expand. */
  depth: number;
}

export const FOCUS_DEPTH = 2;

/** The canvas zoom range (PRD section 12: 25–200%). */
export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 2;
/** React Flow's default fit padding: the bounds take 1 / (1 + padding) of each canvas side. */
const FIT_PADDING = 0.1;

/**
 * The shown nodes a "fit" brings into view (BIB-52, PRD section 12): all of them when their bounds
 * fit the canvas at the smallest zoom. Otherwise (a focused view whose few nodes sit far apart in
 * a large study's layout) those nearest `anchorId` that fit together, so the fit never centres on
 * the empty space between them. Without a shown anchor it starts at the top-left node.
 */
export function fitNodeIds(
  ids: Iterable<string>,
  positions: Positions,
  anchorId: string | null,
  canvas: { width: number; height: number },
  minZoom: number = MIN_ZOOM,
): string[] {
  const placed = [...ids].filter((id) => positions[id]);
  if (placed.length === 0 || canvas.width <= 0 || canvas.height <= 0) return placed;
  const maxWidth = canvas.width / (1 + FIT_PADDING) / minZoom;
  const maxHeight = canvas.height / (1 + FIT_PADDING) / minZoom;
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const grown = (b: typeof box, p: XY) => ({
    minX: Math.min(b.minX, p.x),
    minY: Math.min(b.minY, p.y),
    maxX: Math.max(b.maxX, p.x + NODE_WIDTH),
    maxY: Math.max(b.maxY, p.y + NODE_HEIGHT),
  });
  const fits = (b: typeof box) => b.maxX - b.minX <= maxWidth && b.maxY - b.minY <= maxHeight;
  const all = placed.reduce((b, id) => grown(b, positions[id] as XY), box);
  if (fits(all)) return placed;

  const anchored = anchorId && placed.includes(anchorId) ? positions[anchorId] : undefined;
  const anchor =
    anchored ??
    placed
      .map((id) => positions[id] as XY)
      .reduce((a, b) => (b.y < a.y || (b.y === a.y && b.x < a.x) ? b : a));
  const distance = (p: XY) => (p.x - anchor.x) ** 2 + (p.y - anchor.y) ** 2;
  const nearest = [...placed].sort(
    (a, b) => distance(positions[a] as XY) - distance(positions[b] as XY),
  );
  const result: string[] = [];
  let bounds = box;
  for (const id of nearest) {
    const next = grown(bounds, positions[id] as XY);
    if (!fits(next)) continue;
    bounds = next;
    result.push(id);
  }
  return result;
}

export interface ViewOptions {
  hiddenTypes: ReadonlySet<StudyNodeType>;
  focus: FocusOption | null;
  /** Show only this branch's nodes (BIB-60). An id no longer in the snapshot is ignored. */
  soloBranchId?: string | null;
  /** Collapsed branches (BIB-60). Ids no longer in the snapshot are ignored. */
  collapsedBranchIds?: readonly string[];
}

export interface Visibility {
  visible: ReadonlySet<string>;
  /** Show only: nodes outside the shown branch. */
  outsideBranch: number;
  /** Nodes hidden by the type filters (including Sources), among those show-only leaves. */
  hiddenByFilters: number;
  /** Nodes the filters would show but branch collapse hides. */
  hiddenByCollapse: number;
  /** Nodes the filters and collapse would show but focus hides. */
  hiddenByFocus: number;
  /** In focus: nodes exactly one hop beyond the shown set that Expand would add. */
  nearby: number;
  /** Per collapsed branch's root node: how many of the branch's members collapse hides. */
  collapsedByRoot: ReadonlyMap<string, number>;
}

/**
 * What collapsing `collapsedBranchIds` hides (PRD section 12: "branch collapse hides members
 * exclusive to that branch and shows counts; shared nodes stay visible"): every member of a
 * collapsed branch that belongs to no branch left open, where a node's own rooted branch counts as
 * a branch it belongs to. Roots always stay. Counted per collapsed branch's root.
 */
function collapse(
  branches: GraphContent['branches'],
  collapsedBranchIds: readonly string[],
): { hidden: ReadonlySet<string>; byRoot: ReadonlyMap<string, number> } {
  const collapsed = new Set(collapsedBranchIds);
  const hidden = new Set<string>();
  const byRoot = new Map<string, number>();
  if (!branches.some((branch) => collapsed.has(branch.id))) return { hidden, byRoot };
  const roots = new Set(branches.map((branch) => branch.rootNodeId));
  const open = new Set(
    branches.filter((branch) => !collapsed.has(branch.id)).flatMap(branchNodeIds),
  );
  for (const branch of branches) {
    if (!collapsed.has(branch.id)) continue;
    const exclusive = branch.memberNodeIds.filter((id) => !roots.has(id) && !open.has(id));
    for (const id of exclusive) hidden.add(id);
    byRoot.set(branch.rootNodeId, exclusive.length);
  }
  return { hidden, byRoot };
}

/**
 * Which nodes the canvas (and List View) shows (FR-GRAPH-008: presentation only). Show-only keeps
 * one branch's root and members; type filters hide whole types; collapse hides collapsed branches'
 * exclusive members; focus keeps the focused node and every node within `depth` hops (direction
 * ignored). They compose as an intersection, except that the focused node stays visible even if
 * its type is filtered. An edge is drawn only when both of its nodes are visible (`toFlowEdges`).
 */
export function visibility(graph: GraphContent, options: ViewOptions): Visibility {
  const solo = options.soloBranchId
    ? graph.branches.find((branch) => branch.id === options.soloBranchId)
    : undefined;
  const soloIds = solo ? new Set(branchNodeIds(solo)) : null;
  const inBranch = soloIds ? graph.nodes.filter((node) => soloIds.has(node.id)) : graph.nodes;
  const byType = inBranch.filter((node) => !options.hiddenTypes.has(node.type));
  const collapsed = collapse(graph.branches, options.collapsedBranchIds ?? []);
  const kept = byType.filter((node) => !collapsed.hidden.has(node.id));
  const counts = {
    outsideBranch: graph.nodes.length - inBranch.length,
    hiddenByFilters: inBranch.length - byType.length,
    hiddenByCollapse: byType.length - kept.length,
    collapsedByRoot: collapsed.byRoot,
  };
  const focusNode = options.focus
    ? graph.nodes.find((node) => node.id === options.focus?.nodeId)
    : undefined;
  if (!options.focus || !focusNode) {
    return {
      visible: new Set(kept.map((node) => node.id)),
      ...counts,
      hiddenByFocus: 0,
      nearby: 0,
    };
  }
  const depth = options.focus.depth;
  const hops = distances(focusNode.id, graph.edges, depth + 1);
  const shown = new Set(
    kept.filter((node) => (hops.get(node.id) ?? Infinity) <= depth).map((node) => node.id),
  );
  shown.add(focusNode.id);
  const nearby = kept.filter((node) => hops.get(node.id) === depth + 1).length;
  const filteredShown = kept.filter((node) => shown.has(node.id)).length;
  return {
    visible: shown,
    ...counts,
    hiddenByFocus: kept.length - filteredShown,
    nearby,
  };
}

/** The choices that can hide an item, apart from focus. */
export interface HidingChoices {
  hiddenTypes: ReadonlySet<StudyNodeType>;
  soloBranchId: string | null;
  collapsedBranchIds: string[];
}

/**
 * The same choices without those that hide `nodeId`, or null when none of them does. Every other
 * choice stays as the user made it.
 */
export function withoutHiding(
  graph: GraphContent,
  choices: HidingChoices,
  nodeId: string,
): HidingChoices | null {
  const type = graph.nodes.find((node) => node.id === nodeId)?.type;
  if (!type) return null;
  const { hiddenTypes, soloBranchId, collapsedBranchIds } = choices;
  const solo = graph.branches.find((branch) => branch.id === soloBranchId);
  const outside = solo !== undefined && !branchNodeIds(solo).includes(nodeId);
  const collapsed = collapse(graph.branches, collapsedBranchIds).hidden.has(nodeId);
  if (!hiddenTypes.has(type) && !outside && !collapsed) return null;
  const holding = new Set(
    graph.branches
      .filter((branch) => branch.memberNodeIds.includes(nodeId))
      .map((branch) => branch.id),
  );
  return {
    hiddenTypes: new Set([...hiddenTypes].filter((hidden) => hidden !== type)),
    soloBranchId: outside ? null : soloBranchId,
    collapsedBranchIds: collapsed
      ? collapsedBranchIds.filter((id) => !holding.has(id))
      : collapsedBranchIds,
  };
}

/**
 * "Showing 40 of 52 nodes · 5 outside Branch: … · 8 hidden by filters · 3 in collapsed branches ·
 * 4 hidden by focus · 9 more nearby". `soloLabel` names the branch shown alone, if any.
 */
export function visibilityText(
  total: number,
  view: Visibility,
  focused: boolean,
  soloLabel: string | null = null,
): string {
  const count = (n: number) => n.toLocaleString('en-US');
  const parts = [`Showing ${count(view.visible.size)} of ${count(total)} nodes`];
  if (soloLabel) parts.push(`${count(view.outsideBranch)} outside ${soloLabel}`);
  if (view.hiddenByFilters > 0) parts.push(`${count(view.hiddenByFilters)} hidden by filters`);
  if (view.hiddenByCollapse > 0) {
    parts.push(`${count(view.hiddenByCollapse)} in collapsed branches`);
  }
  if (focused) {
    parts.push(`${count(view.hiddenByFocus)} hidden by focus`);
    parts.push(`${count(view.nearby)} more nearby`);
  }
  return parts.join(' · ');
}

/** The last data object built for a summary (query results keep unchanged summaries' identity). */
const dataBySummary = new WeakMap<NodeSummary, GraphNodeData>();

/**
 * The data objects canvas nodes render. A node whose summary, branch-root flag and hidden count
 * (`Visibility.collapsedByRoot`) and picture are unchanged keeps its data object, so its memoized canvas node
 * does not re-render.
 */
export function nodeData(
  graph: Omit<GraphContent, 'edges'>,
  hiddenByRoot: ReadonlyMap<string, number> = new Map(),
  pictures: ReadonlyMap<string, string> = new Map(),
): Map<string, GraphNodeData> {
  const roots = new Set(graph.branches.map((branch) => branch.rootNodeId));
  return new Map(
    graph.nodes.map((summary) => {
      const branchRoot = roots.has(summary.id);
      const hiddenCount = hiddenByRoot.get(summary.id) ?? 0;
      const picture = pictures.get(summary.id) ?? null;
      const kept = dataBySummary.get(summary);
      if (
        kept?.branchRoot === branchRoot &&
        kept.hiddenCount === hiddenCount &&
        kept.picture === picture
      ) {
        return [summary.id, kept];
      }
      const data = { summary, picture, branchRoot, hiddenCount };
      dataBySummary.set(summary, data);
      return [summary.id, data];
    }),
  );
}

/** A node's accessible name: "Question: What is conscience?, Open". */
export function nodeAccessibleName(summary: NodeSummary): string {
  const state = nodeStateText(summary);
  return `${nodeOptionText(summary, 200)}${state ? `, ${state}` : ''}`;
}

/** Keeps every node's z-index positive, above the wires, wherever it stands. */
const Z_BASE = 100_000;

/** The last flow node built for a data object, reused while nothing it shows has changed. */
const flowNodeByData = new WeakMap<GraphNodeData, GraphFlowNode>();

/**
 * React Flow nodes for the visible nodes. A node whose data, position, selection, movability and
 * connectability are unchanged is the same object as last time, so React Flow and the memoized
 * node component skip it: moving or saving one node touches only that node.
 */
export function toFlowNodes(
  nodes: readonly NodeSummary[],
  data: ReadonlyMap<string, GraphNodeData>,
  positions: Positions,
  visible: ReadonlySet<string>,
  selected: ReadonlySet<string>,
  movable: boolean,
  /** Its handles start a drag-to-connect (BIB-29): editable and wide only. */
  connectable = false,
): GraphFlowNode[] {
  const result: GraphFlowNode[] = [];
  for (const summary of nodes) {
    const nodeDataItem = data.get(summary.id);
    const position = positions[summary.id];
    if (!visible.has(summary.id) || !nodeDataItem || !position) continue;
    const isSelected = selected.has(summary.id);
    const kept = flowNodeByData.get(nodeDataItem);
    if (
      kept &&
      kept.position.x === position.x &&
      kept.position.y === position.y &&
      kept.selected === isSelected &&
      kept.draggable === movable &&
      kept.connectable === connectable
    ) {
      result.push(kept);
      continue;
    }
    const node: GraphFlowNode = {
      id: summary.id,
      type: 'study',
      position,
      data: nodeDataItem,
      selected: isSelected,
      draggable: movable,
      connectable,
      deletable: false,
      // A collapsed branch's root says what it hides, in words (never color or position alone).
      ariaLabel: `${nodeAccessibleName(summary)}${
        nodeDataItem.hiddenCount > 0
          ? `, ${nodeDataItem.hiddenCount.toLocaleString('en-US')} hidden`
          : ''
      }`,
      width: NODE_WIDTH,
      height: NODE_HEIGHT,
      // Higher on the canvas goes in front: an item's words are never behind the picture below it.
      zIndex: Z_BASE - Math.round(position.y / GRID_Y),
    };
    flowNodeByData.set(nodeDataItem, node);
    result.push(node);
  }
  return result;
}

/**
 * Whether a handle drop may open the Connect dialog (BIB-29): never from a node onto itself
 * (FR-GRAPH-005; the server refuses self-relationships too).
 */
export function isValidConnection(connection: { source: string; target: string }): boolean {
  return connection.source !== connection.target;
}

/** Above this many shown nodes, wires take the first route instead of looking for a clear one. */
const MAX_ROUTED_NODES = 150;
const OPPOSING: ReadonlySet<string> = new Set(['contradicts']);

/** The last flow edge built for a snapshot edge, reused while its route is unchanged. */
const flowEdgeByEdge = new WeakMap<GraphEdge, GraphFlowEdge>();

/**
 * Wires between visible nodes. Directed types get an arrowhead toward the target; two-way types
 * none. Each carries its relationship in words (label and accessible name), never color alone.
 */
export function toFlowEdges(
  graph: Omit<GraphContent, 'branches'>,
  visible: ReadonlySet<string>,
  positions: Positions = {},
): GraphFlowEdge[] {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const routed = visible.size <= MAX_ROUTED_NODES;
  const bases = routed
    ? [...visible].flatMap((id) => {
        const at = positions[id];
        return at ? [{ id, base: baseOf(at) }] : [];
      })
    : [];
  return graph.edges.flatMap((edge) => {
    const source = byId.get(edge.sourceNodeId);
    const target = byId.get(edge.targetNodeId);
    if (!source || !target || !visible.has(source.id) || !visible.has(target.id)) return [];
    const from = positions[source.id];
    const to = positions[target.id];
    const route =
      routed && from && to
        ? clearestRoute(
            baseOf(from),
            baseOf(to),
            bases.filter(({ id }) => id !== source.id && id !== target.id).map(({ base }) => base),
          )
        : 0;
    const phrase = EDGE_PHRASES[edge.type].outgoing;
    const ariaLabel = `${nodeOptionText(source)} ${phrase} ${nodeOptionText(target)}`;
    const kept = flowEdgeByEdge.get(edge);
    if (kept?.data?.route === route && kept.ariaLabel === ariaLabel) return [kept];
    const flowEdge: GraphFlowEdge = {
      id: edge.id,
      type: 'wire',
      source: source.id,
      target: target.id,
      ariaLabel,
      deletable: false,
      data: {
        phrase,
        directed: !isSymmetricEdgeType(edge.type),
        opposes: OPPOSING.has(edge.type),
        route,
        fromDepth: BLOCK_STYLE[source.type].depth,
        toDepth: BLOCK_STYLE[target.type].depth,
      },
    };
    flowEdgeByEdge.set(edge, flowEdge);
    return [flowEdge];
  });
}

/**
 * New places for `ids`, by the same rule a new node is placed with, all on the angled grid: the
 * oldest where the set's top-left corner is now, or, with `anchorId` (a branch's root, BIB-60),
 * that node first and exactly where it stands. Input order is fixed (nodes by age), so the same
 * snapshot always proposes the same places. It covers exactly `ids`: nothing outside the set moves,
 * and nothing in it lands on something outside.
 */
export function arrange(
  ids: readonly string[],
  graph: Omit<GraphContent, 'branches'>,
  current: Positions,
  anchorId: string | null = null,
): Record<string, XY> {
  const set = new Set(ids);
  const nodes = graph.nodes
    .filter((node) => set.has(node.id))
    .sort((a, b) => Number(b.id === anchorId) - Number(a.id === anchorId) || byAge(a, b));
  if (nodes.length === 0) return {};
  const outside = graph.nodes.flatMap((node) => {
    const at = set.has(node.id) ? undefined : current[node.id];
    return at ? [at] : [];
  });
  const links = adjacency(
    graph.edges.filter((edge) => set.has(edge.sourceNodeId) && set.has(edge.targetNodeId)),
  );
  const fixed = anchorId ? current[anchorId] : undefined;
  const before = nodes.map((node) => current[node.id]).filter((p): p is XY => p !== undefined);
  const corner = snapped({
    x: before.length > 0 ? Math.min(...before.map((p) => p.x)) : 0,
    y: before.length > 0 ? Math.min(...before.map((p) => p.y)) : 0,
  });
  const occupancy = new Occupancy(outside);
  const start = fixed ?? (occupancy.collides(corner) ? beside(corner, occupancy) : corner);
  // The scene's width is the arranged set's own, whatever stands around it.
  occupancy.minX = start.x;
  occupancy.maxX = start.x;
  return place(nodes, links, new Map(), new Map(), occupancy, start, null);
}

/** A scene with more items than this opens on one question rather than all at once. */
export const SCENE_FOCUS_THRESHOLD = 40;
/** Fewer items than this around the question is no scene: the whole study shows instead. */
const MIN_FOCUSED = 5;
/** From here on even an unlinked question opens alone: drawing everything would be slow. */
const ALWAYS_FOCUS_THRESHOLD = 500;

/**
 * What a large study opens focused on (PRD section 12): its main question, else its oldest branch's
 * root, else its oldest node. Null for a smaller study, or when hardly anything is linked to it
 * (then the whole scene says more), which opens in full.
 */
export function focusStart(graph: GraphContent, mainQuestionNodeId: string | null): string | null {
  if (graph.nodes.length <= SCENE_FOCUS_THRESHOLD) return null;
  const live = new Set(graph.nodes.map((node) => node.id));
  const root = graph.branches.find((branch) => live.has(branch.rootNodeId))?.rootNodeId;
  const start =
    (mainQuestionNodeId && live.has(mainQuestionNodeId) ? mainQuestionNodeId : undefined) ??
    root ??
    [...graph.nodes].sort(byAge)[0]?.id ??
    null;
  if (!start || graph.nodes.length >= ALWAYS_FOCUS_THRESHOLD) return start;
  return distances(start, graph.edges, FOCUS_DEPTH).size >= MIN_FOCUSED ? start : null;
}
