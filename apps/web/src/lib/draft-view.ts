import {
  type DraftEnd,
  type DraftLink,
  type DraftNode,
  type GraphEdge,
  type NodeSummary,
} from '@bible-artisan/contracts';
import type { Edge, Node } from '@xyflow/react';
import type { Draft } from './drafts';
import { edgeSentence } from './edges';
import {
  fallbackPositions,
  type GraphContent,
  type GraphEdgeData,
  type GraphFlowNode,
  type Positions,
  toFlowEdges,
} from './graph-view';
import { nodeOptionText } from './nodes';
import { GRID_X, GRID_Y, NODE_HEIGHT, NODE_WIDTH, type XY } from './scene';

/**
 * Claude's drafts as the scene draws them (ADR 0003): beside the study's own nodes, never among
 * them. They are not selectable, movable or connectable, and their places are never saved.
 */

export type DraftFlowNode = Node<{ draft: DraftNode }, 'draft'>;
export type CanvasNode = GraphFlowNode | DraftFlowNode;
export type DraftFlowEdge = Edge<GraphEdgeData & { draft: DraftLink; sentence: string }, 'draft'>;

export interface DraftScene {
  nodes: DraftNode[];
  links: DraftLink[];
  /** The drafted nodes in the graph's own shape, for the rules that place and word nodes. */
  summaries: NodeSummary[];
  edges: GraphEdge[];
}

const asSummary = (draft: DraftNode): NodeSummary => ({
  id: draft.id,
  type: draft.type,
  origin: 'ai',
  label: draft.label,
  status: draft.type === 'question' ? 'open' : null,
  observationKind: null,
  referenceId: draft.referenceId,
  canonicalNodeId: null,
  established: false,
  evidenceIncomplete: false,
  revision: draft.revision,
  createdAt: draft.createdAt,
  updatedAt: draft.createdAt,
});

/**
 * What there is to decide on, against the graph as it is now. `added` maps a node just added to the
 * draft it was, which is left out once the node is there: the two would stand on the same spot. A
 * link is left out until both of its ends are there.
 */
export function draftScene(
  graph: Pick<GraphContent, 'nodes'>,
  drafts: readonly Draft[],
  added: Readonly<Record<string, string>> = {},
): DraftScene {
  const here = new Set(graph.nodes.map((node) => node.id));
  const gone = new Set(Object.keys(added).flatMap((id) => (here.has(id) ? [added[id]] : [])));
  const nodes = drafts.filter((d): d is DraftNode => d.kind === 'node' && !gone.has(d.id));
  for (const node of nodes) here.add(node.id);
  const links = drafts.filter(
    (d): d is DraftLink => d.kind === 'link' && here.has(d.source.id) && here.has(d.target.id),
  );
  return {
    nodes,
    links,
    summaries: nodes.map(asSummary),
    edges: links.map((link) => ({
      id: link.id,
      sourceNodeId: link.source.id,
      targetNodeId: link.target.id,
      type: link.type,
      origin: 'ai',
    })),
  };
}

/** A drafted node is as tall as any, and its buttons under it. */
const DRAFT_HEIGHT = NODE_HEIGHT + 45;

const samePlace = (a: XY, b: XY) => Math.abs(a.x - b.x) < GRID_X && Math.abs(a.y - b.y) < GRID_Y;

/**
 * A place for each draft by the rule every new node is placed with: beside what it is linked to, on
 * nothing else. It keeps that place for the page session, also once it is decided on (an added node
 * takes it over), unless a node of the study came to stand there.
 */
export function placeDrafts(
  graph: GraphContent,
  scene: DraftScene,
  placed: Positions,
  previous: Positions = {},
): Record<string, XY> {
  if (scene.nodes.length === 0) return { ...previous };
  const taken = graph.nodes.flatMap((node) => placed[node.id] ?? []);
  const kept = Object.fromEntries(
    Object.entries(previous).filter(([, at]) => !taken.some((other) => samePlace(at, other))),
  );
  return {
    ...kept,
    ...fallbackPositions(
      {
        nodes: [...graph.nodes, ...scene.summaries],
        edges: [...graph.edges, ...scene.edges],
        branches: graph.branches,
      },
      placed,
      kept,
    ),
  };
}

export function toDraftNodes(scene: DraftScene, places: Positions): DraftFlowNode[] {
  return scene.nodes.flatMap((draft) => {
    const position = places[draft.id];
    if (!position) return [];
    return {
      id: draft.id,
      type: 'draft',
      position,
      data: { draft },
      // The buttons on it are what can be operated, by pointer and by keyboard.
      selectable: false,
      focusable: false,
      draggable: false,
      connectable: false,
      deletable: false,
      width: NODE_WIDTH,
      height: DRAFT_HEIGHT,
      // In front of the study's own nodes where the two overlap: there is something to decide.
      zIndex: 150_000 - Math.round(position.y / GRID_Y),
    };
  });
}

export function toDraftEdges(
  graph: GraphContent,
  scene: DraftScene,
  visible: ReadonlySet<string>,
  positions: Positions,
): DraftFlowEdge[] {
  if (scene.links.length === 0) return [];
  const links = new Map(scene.links.map((link) => [link.id, link]));
  const nodes = [...graph.nodes, ...scene.summaries];
  const shown = new Set([...visible, ...scene.nodes.map((draft) => draft.id)]);
  return toFlowEdges({ nodes, edges: scene.edges }, shown, positions).flatMap((edge) => {
    const draft = links.get(edge.id);
    if (!draft || !edge.data) return [];
    return {
      ...edge,
      type: 'draft',
      selectable: false,
      focusable: false,
      data: { ...edge.data, draft, sentence: String(edge.ariaLabel) },
    };
  });
}

/** A drafted link as a sentence: "Scripture: Deuteronomy 29:4 parallels Scripture: Isaiah 6:9–10". */
export function draftSentence(link: DraftLink, nameOf: (end: DraftEnd) => string): string {
  return edgeSentence(nameOf(link.source), link.type, nameOf(link.target));
}

/** Names either end of a drafted link: a node of the study or another draft. */
export function endNames(
  nodes: readonly NodeSummary[],
  drafts: readonly Draft[],
): (end: DraftEnd) => string {
  const names = new Map<string, string>(nodes.map((node) => [node.id, nodeOptionText(node)]));
  for (const draft of drafts) {
    if (draft.kind === 'node') names.set(draft.id, nodeOptionText(asSummary(draft)));
  }
  return (end) => names.get(end.id) ?? 'a node';
}

/** The drafts to add with `chosen`: a link brings along the drafted nodes that it joins. */
export function withEnds(chosen: readonly Draft[], drafts: readonly Draft[]): Draft[] {
  const wanted = new Set(
    chosen.flatMap((draft) =>
      draft.kind === 'link' ? [draft.id, draft.source.id, draft.target.id] : [draft.id],
    ),
  );
  return drafts.filter((draft) => wanted.has(draft.id));
}

/** "2 nodes and 1 link". */
export function countDrafts(drafts: readonly Draft[]): string {
  const nodes = drafts.filter((draft) => draft.kind === 'node').length;
  const links = drafts.length - nodes;
  return [
    ...(nodes > 0 ? [`${nodes} ${nodes === 1 ? 'node' : 'nodes'}`] : []),
    ...(links > 0 ? [`${links} ${links === 1 ? 'link' : 'links'}`] : []),
  ].join(' and ');
}
