import {
  type GraphEdge,
  NODE_TYPE_NAMES,
  nodePreview,
  type NodeSummary,
  type PublishedLink,
  type PublishedNode,
  type PublishedStudy,
  type StepChange,
  type StepConclusion,
} from '@bible-artisan/contracts';
import { edgeSentence } from './edges';
import {
  fallbackPositions,
  type GraphFlowEdge,
  type GraphFlowNode,
  type GraphNodeData,
  nodeData,
  type Positions,
  storedPositions,
  toFlowEdges,
  toFlowNodes,
} from './graph-view';
import { nodeOptionText } from './nodes';

/**
 * A published study as the player shows it (docs/superpowers/specs/2026-12-30-published-studies-design.md):
 * pure functions from the published copy to its steps and to the study canvas's own view objects.
 * Everything here comes from the copy; nothing is read from a study.
 */

/** The words on whatever AI added: readers tell it from the author's own by them. */
export const FROM_AI = 'From AI';

export const PUBLISHED_VIEWS = ['lesson', 'journey'] as const;
export type PublishedViewName = (typeof PUBLISHED_VIEWS)[number];

/** The views a study has, first the one it opens on. */
export function views(study: PublishedStudy): PublishedViewName[] {
  return study.lesson.length > 0 ? ['lesson', 'journey'] : ['journey'];
}

/** `?view=`: the one asked for if the study has it, else the one it opens on. */
export function viewAt(study: PublishedStudy, raw: string | null): PublishedViewName {
  const known = views(study);
  return known.find((view) => view === raw) ?? (known[0] as PublishedViewName);
}

/** `?step=`, counted from 1, as an index. Past the end is the last step; unreadable is the first. */
export function stepAt(study: PublishedStudy, view: PublishedViewName, raw: string | null): number {
  if (raw === null || !/^[0-9]{1,6}$/.test(raw)) return 0;
  return Math.min(Math.max(Number(raw) - 1, 0), Math.max(study[view].length - 1, 0));
}

/**
 * Where the step at `index` of one view is in the other: the same step, or else the first step of
 * the same node. The start, when the other view has neither.
 */
export function sameStepIn(
  study: PublishedStudy,
  from: PublishedViewName,
  index: number,
  to: PublishedViewName,
): number {
  const stepId = study[from][index]?.stepId;
  const nodeOf = new Map(study.steps.map((step) => [step.id, step.nodeId]));
  const same = study[to].findIndex((step) => step.stepId === stepId);
  if (same !== -1) return same;
  const node = stepId === undefined ? undefined : nodeOf.get(stepId);
  return Math.max(
    study[to].findIndex((step) => node !== undefined && nodeOf.get(step.stepId) === node),
    0,
  );
}

/** One step of a view, with everything the panel says about it. */
export interface PlayerStep {
  id: string;
  node: PublishedNode;
  /** The node's words at this step, whole. */
  text: string;
  /** Its short name, as the scene and the outline show it. */
  label: string;
  change: StepChange | null;
  conclusion: StepConclusion | null;
  /** "Why this matters": the author's, and only in the lesson. */
  why: string | null;
  links: { id: string; sentence: string; note: string | null; fromAi: boolean; opposes: boolean }[];
}

/** What a step is called: its node's type, and what happened to it when it wasn't new. */
export function stepTitle(step: Pick<PlayerStep, 'node' | 'change'>): string {
  const type = NODE_TYPE_NAMES[step.node.type];
  return step.change ? `${type} ${step.change.toLowerCase()}` : type;
}

function textOfNode(node: PublishedNode, conclusion: StepConclusion | null): string {
  switch (node.type) {
    case 'scripture':
      return node.label;
    case 'source':
      return node.source.title;
    case 'conclusion':
      return conclusion?.text ?? '';
    default:
      return node.text;
  }
}

/** A view's steps, in its own order. Links are worded with what each node said by that step. */
export function playerSteps(study: PublishedStudy, view: PublishedViewName): PlayerStep[] {
  const nodes = new Map(study.nodes.map((node) => [node.id, node]));
  const steps = new Map(study.steps.map((step) => [step.id, step]));
  const links = new Map(study.links.map((link) => [link.id, link]));
  const labels = new Map<string, string>();
  const nameOf = (id: string): string => {
    const type = nodes.get(id)?.type ?? 'thought';
    return nodeOptionText({ type, label: labels.get(id) ?? '', canonicalNodeId: null });
  };
  const worded = (link: PublishedLink) => ({
    id: link.id,
    sentence: edgeSentence(nameOf(link.from), link.type, nameOf(link.to)),
    note: link.note,
    fromAi: link.fromAi,
    opposes: link.type === 'contradicts',
  });
  const whys = new Map(view === 'lesson' ? study.lesson.map((s) => [s.stepId, s.why]) : []);
  return study[view].flatMap(({ stepId, linkIds }) => {
    const step = steps.get(stepId);
    const node = step ? nodes.get(step.nodeId) : undefined;
    if (!step || !node) return [];
    const text = textOfNode(node, step.conclusion);
    const label = nodePreview(text);
    labels.set(node.id, label);
    return [
      {
        id: step.id,
        node,
        text,
        label,
        change: step.change,
        conclusion: step.conclusion,
        why: whys.get(step.id) ?? null,
        links: linkIds.flatMap((id) => {
          const link = links.get(id);
          return link ? [worded(link)] : [];
        }),
      },
    ];
  });
}

/** A published node as the canvas knows nodes. Its dates are not published, so they are made up. */
function summaryOf(node: PublishedNode, step: PlayerStep, order: number): NodeSummary {
  // Long ago, so nothing counts as just added, and in the study's order, which places nodes.
  const at = new Date(order * 1000).toISOString();
  return {
    id: node.id,
    type: node.type,
    origin: node.fromAi ? 'ai' : 'user',
    label: step.label,
    status: step.conclusion?.status ?? null,
    observationKind: null,
    referenceId: null,
    canonicalNodeId: null,
    // The canvas words this "Established by me", which here would be the reader.
    established: false,
    evidenceIncomplete: false,
    revision: 1,
    createdAt: at,
    updatedAt: at,
  };
}

/** What the scene needs, worked out once per study: every node's place, and how each step draws it. */
export interface PlayerStage {
  positions: Positions;
  edges: ReadonlyMap<string, GraphEdge>;
  aiLinks: ReadonlySet<string>;
  /** By step id: a conclusion is drawn as it was at each of its steps. */
  drawn: ReadonlyMap<string, { summary: NodeSummary; data: GraphNodeData }>;
}

export function playerStage(study: PublishedStudy): PlayerStage {
  const order = new Map(study.nodes.map((node, index) => [node.id, index]));
  const drawn = new Map(
    playerSteps(study, 'journey').map((step) => {
      const summary = summaryOf(step.node, step, order.get(step.node.id) ?? 0);
      const pictures = new Map(step.node.picture ? [[step.node.id, step.node.picture]] : []);
      const data = nodeData({ nodes: [summary], branches: [] }, undefined, pictures).get(
        summary.id,
      ) as GraphNodeData;
      return [
        step.id,
        { summary, data: step.node.fromAi ? { ...data, badge: FROM_AI } : data },
      ] as const;
    }),
  );
  const edges = study.links.map((link): GraphEdge => ({
    id: link.id,
    sourceNodeId: link.from,
    targetNodeId: link.to,
    type: link.type,
    origin: 'user',
  }));
  const placed = storedPositions(
    study.nodes.flatMap(({ id, position }) => (position ? [{ nodeId: id, ...position }] : [])),
  );
  // Every node the author never placed gets its place now, so none moves as the scene fills up.
  const nodes = [...new Map([...drawn.values()].map((d) => [d.summary.id, d.summary])).values()];
  return {
    positions: { ...placed, ...fallbackPositions({ nodes, edges, branches: [] }, placed) },
    edges: new Map(edges.map((edge) => [edge.id, edge])),
    aiLinks: new Set(study.links.filter((link) => link.fromAi).map((link) => link.id)),
    drawn,
  };
}

/** The scene as built up to `index`, with that step's node as the current one. */
export function sceneAt(
  stage: PlayerStage,
  steps: readonly PlayerStep[],
  index: number,
): { nodes: GraphFlowNode[]; edges: GraphFlowEdge[]; near: string[] } {
  const summaries = new Map<string, NodeSummary>();
  const data = new Map<string, GraphNodeData>();
  const edges: GraphEdge[] = [];
  for (const step of steps.slice(0, index + 1)) {
    const drawn = stage.drawn.get(step.id);
    if (drawn) {
      summaries.set(step.node.id, drawn.summary);
      data.set(step.node.id, drawn.data);
    }
    for (const link of step.links) {
      const edge = stage.edges.get(link.id);
      if (edge) edges.push(edge);
    }
  }
  const nodes = [...summaries.values()];
  const visible = new Set(summaries.keys());
  const current = steps[index];
  const near = (current?.links ?? []).flatMap((link) => {
    const edge = stage.edges.get(link.id);
    return edge ? [edge.sourceNodeId, edge.targetNodeId] : [];
  });
  return {
    nodes: toFlowNodes(
      nodes,
      data,
      stage.positions,
      visible,
      new Set(current ? [current.node.id] : []),
      false,
    ),
    edges: toFlowEdges({ nodes, edges }, visible, stage.positions).map((edge) =>
      edge.data && stage.aiLinks.has(edge.id)
        ? {
            ...edge,
            ariaLabel: `${edge.ariaLabel ?? ''} (${FROM_AI})`,
            data: { ...edge.data, phrase: `${edge.data.phrase} · ${FROM_AI}` },
          }
        : edge,
    ),
    near: [...new Set([...(current ? [current.node.id] : []), ...near])],
  };
}
