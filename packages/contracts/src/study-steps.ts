import { NODE_TYPE_NAMES, type StudyNodeType } from './node';

/**
 * A study's steps (docs/superpowers/specs/2026-12-28-study-scene-design.md): the recorded events
 * that changed what the scene shows, oldest first. A step adds a node, or revises, challenges,
 * establishes or abandons a conclusion. Relationships made before the next step are listed under
 * it. Nothing is inferred. The study page and the published copy both work steps out here, so a
 * reader plays the same steps as the author.
 */

/** What happened to a conclusion at a step after the one that added it. */
export const STEP_CHANGES = ['Changed', 'Challenged', 'Established', 'Abandoned'] as const;
export type StepChange = (typeof STEP_CHANGES)[number];

const CONCLUSION_CHANGES: ReadonlyMap<string, StepChange> = new Map([
  ['conclusion_updated', 'Changed'],
  ['conclusion_challenged', 'Challenged'],
  ['conclusion_established', 'Established'],
  ['conclusion_abandoned', 'Abandoned'],
  ['conclusion_establishment_cleared', 'Changed'],
]);

/** The visible events steps are made from: the thread's `path` filter. */
export const PATH_EVENT_TYPES = [
  'scripture_added_to_graph',
  'question_created',
  'observation_created',
  'thought_created',
  'source_created',
  'conclusion_created',
  'conclusion_updated',
  'conclusion_challenged',
  'conclusion_established',
  'conclusion_abandoned',
  'conclusion_establishment_cleared',
  'node_connected',
  'ai_suggestion_accepted',
] as const;

export interface StepNode {
  id: string;
  type: StudyNodeType;
  createdAt: string;
}

export interface StepEvent {
  id: string;
  /** A decimal string: sequences are 64-bit. */
  sequence: string;
  type: string;
  nodeId: string | null;
  fromNodeId: string | null;
  text: string;
  occurredAt: string;
  recordedAt: string;
  correlationId: string | null;
}

export interface PathStep<N extends StepNode> {
  /** The event's id, or the node's when its creation has no event among those read. */
  id: string;
  nodeId: string;
  node: N;
  /** For a changed conclusion, what happened to it in a word; null when added. */
  change: StepChange | null;
  /** What was recorded, in the thread's words. */
  text: string;
  occurredAt: string;
  /** Every event this step stands for, oldest first; empty when none was recorded. */
  eventIds: string[];
  /** Relationships made while on this step: what was recorded, and the pair they join. */
  links: { id: string; text: string; nodeIds: string[] }[];
}

const bySequence = (a: StepEvent, b: StepEvent): number => {
  const [x, y] = [BigInt(a.sequence), BigInt(b.sequence)];
  return x < y ? -1 : x > y ? 1 : 0;
};

/** The steps of the live `nodes` from the path events (in any order). Deleted nodes have none. */
export function pathSteps<N extends StepNode>(
  nodes: readonly N[],
  events: readonly StepEvent[],
): PathStep<N>[] {
  const live = new Map(nodes.map((node) => [node.id, node]));
  const steps: PathStep<N>[] = [];
  const added = new Set<string>();
  /** The correlation id of the event the last step was made from. */
  let action: string | null = null;
  // An accepted suggestion has its own event beside the node's or relationship's: not a step.
  const ordered = events
    .filter((event) => event.type !== 'ai_suggestion_accepted')
    .sort(bySequence);
  const withEvent = new Set(
    ordered
      .filter((event) => event.type !== 'node_connected' && !CONCLUSION_CHANGES.has(event.type))
      .flatMap((event) => event.nodeId ?? []),
  );
  // Nodes whose creation is not among the events (made with the study itself, or older than those
  // read) still have a step, at the time they were made.
  const unrecorded = nodes
    .filter((node) => !withEvent.has(node.id))
    .sort((a, b) =>
      a.createdAt === b.createdAt ? (a.id < b.id ? -1 : 1) : a.createdAt < b.createdAt ? -1 : 1,
    );
  const addNode = (node: N, event: StepEvent | null) => {
    added.add(node.id);
    action = event?.correlationId ?? null;
    steps.push({
      id: event?.id ?? node.id,
      nodeId: node.id,
      node,
      change: null,
      text: event?.text ?? `${NODE_TYPE_NAMES[node.type]} added`,
      occurredAt: event?.occurredAt ?? node.createdAt,
      eventIds: event ? [event.id] : [],
      links: [],
    });
  };
  const addUnrecorded = (before: string | null) => {
    while (unrecorded[0] && (before === null || unrecorded[0].createdAt <= before)) {
      addNode(unrecorded.shift() as N, null);
    }
  };
  for (const event of ordered) {
    addUnrecorded(event.recordedAt);
    if (event.type === 'node_connected') {
      const ends = [event.fromNodeId, event.nodeId].filter((id): id is string => id !== null);
      if (ends.length > 0 && ends.every((id) => live.has(id))) {
        steps.at(-1)?.links.push({ id: event.id, text: event.text, nodeIds: ends });
      }
      continue;
    }
    const node = event.nodeId ? live.get(event.nodeId) : undefined;
    if (!node) continue;
    if (!added.has(node.id)) {
      addNode(node, event);
    } else if (CONCLUSION_CHANGES.has(event.type)) {
      const last = steps.at(-1);
      // One action's records (same correlation id) are one step.
      if (last?.nodeId === node.id && action !== null && action === event.correlationId) {
        last.eventIds.push(event.id);
        continue;
      }
      action = event.correlationId;
      steps.push({
        id: event.id,
        nodeId: node.id,
        node,
        change: CONCLUSION_CHANGES.get(event.type) ?? null,
        text: event.text,
        occurredAt: event.occurredAt,
        eventIds: [event.id],
        links: [],
      });
    }
  }
  addUnrecorded(null);
  return steps;
}
