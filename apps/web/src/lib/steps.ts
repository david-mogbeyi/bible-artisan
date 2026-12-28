'use client';

import {
  type GraphResponse,
  NODE_TYPE_NAMES,
  type NodeSummary,
  type StudyEventItem,
} from '@bible-artisan/contracts';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { fetchGraph, graphQueryKey } from './graph';
import { fetchThreadPage, threadQueryKey } from './thread';

/**
 * A study's steps (docs/superpowers/specs/2026-12-28-study-scene-design.md): the recorded events
 * that changed what the scene shows, oldest first. A step adds an item, or revises, challenges,
 * establishes or abandons a conclusion. Relationships made before the next step are listed under
 * it. The words are the Study Thread's own; nothing is inferred.
 */
export interface StudyStep {
  /** The event's id, or the item's when its creation has no event among those read. */
  id: string;
  nodeId: string;
  node: NodeSummary;
  /** For a changed conclusion, what happened to it in a word ("Challenged"); null when added. */
  change: string | null;
  /** What was recorded, in the thread's words. */
  text: string;
  occurredAt: string;
  /** Relationships made while on this step: what was recorded, and the pair they join. */
  links: { id: string; text: string; nodeIds: string[] }[];
}

const CONCLUSION_CHANGES: ReadonlyMap<string, string> = new Map([
  ['conclusion_updated', 'Changed'],
  ['conclusion_challenged', 'Challenged'],
  ['conclusion_established', 'Established'],
  ['conclusion_abandoned', 'Abandoned'],
  ['conclusion_establishment_cleared', 'Changed'],
]);

const nodeRef = (ref: { kind: string; id: string } | null | undefined): string | null =>
  ref?.kind === 'node' ? ref.id : null;

/** The steps of `nodes` from the thread's `path` events (in any order). Deleted items have none. */
export function studySteps(
  nodes: readonly NodeSummary[],
  events: readonly StudyEventItem[],
): StudyStep[] {
  const live = new Map(nodes.map((node) => [node.id, node]));
  const steps: StudyStep[] = [];
  const added = new Set<string>();
  // An accepted suggestion has its own event beside the item's or relationship's: not a step.
  const ordered = events
    .filter((event) => event.type !== 'ai_suggestion_accepted')
    .sort((a, b) =>
      BigInt(a.sequence) < BigInt(b.sequence)
        ? -1
        : BigInt(a.sequence) > BigInt(b.sequence)
          ? 1
          : 0,
    );
  const withEvent = new Set(
    ordered
      .filter((event) => event.type !== 'node_connected' && !CONCLUSION_CHANGES.has(event.type))
      .flatMap((event) => nodeRef(event.targetRef) ?? []),
  );
  // Items whose creation is not among the events (made with the study itself, or older than the
  // pages read) still have a step, at the time they were made.
  const unrecorded = nodes
    .filter((node) => !withEvent.has(node.id))
    .sort((a, b) =>
      a.createdAt === b.createdAt ? (a.id < b.id ? -1 : 1) : a.createdAt < b.createdAt ? -1 : 1,
    );
  const addNode = (node: NodeSummary, id: string, text: string, occurredAt: string) => {
    added.add(node.id);
    steps.push({ id, nodeId: node.id, node, change: null, text, occurredAt, links: [] });
  };
  const addUnrecorded = (before: string | null) => {
    while (unrecorded[0] && (before === null || unrecorded[0].createdAt <= before)) {
      const node = unrecorded.shift() as NodeSummary;
      addNode(node, node.id, `${NODE_TYPE_NAMES[node.type]} added`, node.createdAt);
    }
  };
  for (const event of ordered) {
    addUnrecorded(event.recordedAt);
    const target = nodeRef(event.targetRef);
    if (event.type === 'node_connected') {
      const ends = [nodeRef(event.originRef?.ref), target].filter(
        (id): id is string => id !== null,
      );
      if (ends.length > 0 && ends.every((id) => live.has(id))) {
        steps.at(-1)?.links.push({ id: event.id, text: event.displayText, nodeIds: ends });
      }
      continue;
    }
    const node = target ? live.get(target) : undefined;
    if (!node) continue;
    if (!added.has(node.id)) {
      addNode(node, event.id, event.displayText, event.occurredAt);
    } else if (CONCLUSION_CHANGES.has(event.type)) {
      const last = steps.at(-1);
      // One action's records (same correlation id) are one step.
      if (
        last?.nodeId === node.id &&
        event.correlationId !== null &&
        ordered.find((e) => e.id === last.id)?.correlationId === event.correlationId
      ) {
        continue;
      }
      steps.push({
        id: event.id,
        nodeId: node.id,
        node,
        change: CONCLUSION_CHANGES.get(event.type) ?? null,
        text: event.displayText,
        occurredAt: event.occurredAt,
        links: [],
      });
    }
  }
  addUnrecorded(null);
  return steps;
}

/** Newest events first, so a very long study keeps its latest steps in the thread's own words. */
const MAX_PAGES = 10;

async function fetchPathEvents(studyId: string): Promise<StudyEventItem[]> {
  const items: StudyEventItem[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const listing = {
      filter: 'path',
      order: 'desc',
      includeInternal: false,
      branchId: null,
    } as const;
    const response = await fetchThreadPage(studyId, listing, cursor);
    items.push(...response.items);
    cursor = response.nextCursor;
    if (!cursor) break;
  }
  return items;
}

const NO_NODES: GraphResponse['nodes'] = [];
const NO_EVENTS: StudyEventItem[] = [];

/**
 * The study's steps, from the graph snapshot and the thread: none until both have been read, so the
 * path never changes order under the reader. If the thread can't be read, every item still has its
 * step, from when it was made.
 */
export function useStudySteps(studyId: string): { steps: StudyStep[]; loading: boolean } {
  const graph = useQuery({ queryKey: graphQueryKey(studyId), queryFn: () => fetchGraph(studyId) });
  const events = useQuery({
    // Under the thread's key, so anything that refreshes the thread refreshes the path.
    queryKey: [...threadQueryKey(studyId), 'steps'],
    queryFn: () => fetchPathEvents(studyId),
    retry: false,
  });
  const nodes = graph.data?.nodes ?? NO_NODES;
  const items = events.data ?? NO_EVENTS;
  const loading = events.isPending;
  const steps = useMemo(() => (loading ? [] : studySteps(nodes, items)), [items, loading, nodes]);
  return { steps, loading: loading || graph.isPending };
}

/**
 * Which step is current: the one a replay has reached, else the one chosen on the path, else the
 * selected item's latest, else the study's last. -1 for a study with no steps.
 */
export function currentStepIndex(
  steps: readonly StudyStep[],
  view: { stepId: string | null; selectedId: string | null; replayIndex: number | null },
): number {
  const last = steps.length - 1;
  if (view.replayIndex !== null) return Math.min(view.replayIndex, last);
  const chosen = view.stepId ? steps.findIndex((step) => step.id === view.stepId) : -1;
  if (chosen >= 0) return chosen;
  const selected = view.selectedId
    ? steps.findLastIndex((step) => step.nodeId === view.selectedId)
    : -1;
  return selected >= 0 ? selected : last;
}

/** What a replay shows at `index`: the items added so far, and the relationships not made yet. */
export function replayView(steps: readonly StudyStep[], index: number) {
  const nodeIds = new Set(steps.slice(0, index + 1).map((step) => step.nodeId));
  const later = new Set(
    steps.slice(index + 1).flatMap((step) => step.links.map((link) => pairKey(link.nodeIds))),
  );
  return { nodeIds, later };
}

/** A pair of items whichever way their relationship runs. */
export const pairKey = (ids: readonly string[]): string => [...ids].sort().join(' ');
