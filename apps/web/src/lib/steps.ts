'use client';

import {
  type GraphResponse,
  type NodeSummary,
  pathSteps,
  type PathStep,
  type StudyEventItem,
} from '@bible-artisan/contracts';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { fetchGraph, graphQueryKey } from './graph';
import { fetchThreadPage, threadQueryKey } from './thread';

/** A step of the study page: see `pathSteps`, which the published copy uses too. */
export type StudyStep = Omit<PathStep<NodeSummary>, 'eventIds'>;

const nodeRef = (ref: { kind: string; id: string } | null | undefined): string | null =>
  ref?.kind === 'node' ? ref.id : null;

/** The steps of `nodes` from the thread's `path` events (in any order). Deleted items have none. */
export function studySteps(
  nodes: readonly NodeSummary[],
  events: readonly StudyEventItem[],
): StudyStep[] {
  return pathSteps(
    nodes,
    events.map((event) => ({
      id: event.id,
      sequence: event.sequence,
      type: event.type,
      nodeId: nodeRef(event.targetRef),
      fromNodeId: nodeRef(event.originRef?.ref),
      text: event.displayText,
      occurredAt: event.occurredAt,
      recordedAt: event.recordedAt,
      correlationId: event.correlationId,
    })),
  );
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
