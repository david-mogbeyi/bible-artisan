import type { NodeSummary, StudyEventItem } from '@bible-artisan/contracts';
import { describe, expect, it } from 'vitest';
import { currentStepIndex, pairKey, replayView, studySteps } from './steps';

const time = (n: number) => `2026-10-02T10:${String(n).padStart(2, '0')}:00.000Z`;
const node = (id: string, minute: number, type: NodeSummary['type'] = 'question'): NodeSummary => ({
  id,
  type,
  origin: 'user',
  label: `Item ${id}`,
  status: null,
  observationKind: null,
  referenceId: null,
  canonicalNodeId: null,
  established: false,
  evidenceIncomplete: false,
  revision: 1,
  createdAt: time(minute),
  updatedAt: time(minute),
});
const ref = (id: string) => ({ kind: 'node' as const, id, label: id, deleted: false });
const event = (
  n: number,
  type: string,
  targetId: string,
  extra: Partial<StudyEventItem> = {},
): StudyEventItem => ({
  id: `event-${n}`,
  sequence: String(n),
  type,
  visibility: 'visible',
  actorKind: 'user',
  occurredAt: time(n),
  recordedAt: time(n),
  sessionId: null,
  displayText: `${type} ${targetId}`,
  targetRef: ref(targetId),
  originRef: null,
  branchId: null,
  parentVisitEventId: null,
  correlationId: null,
  delayedSync: false,
  ...extra,
});
const connected = (n: number, from: string, to: string) =>
  event(n, 'node_connected', to, {
    originRef: { ref: ref(from) },
  } as unknown as Partial<StudyEventItem>);

describe('studySteps', () => {
  it('is every added item in order, with the relationships made before the next step', () => {
    const steps = studySteps(
      [node('a', 1), node('b', 2, 'scripture')],
      [connected(3, 'b', 'a'), event(2, 'scripture_added', 'b'), event(1, 'question_created', 'a')],
    );
    expect(
      steps.map((s) => [s.id, s.nodeId, s.change, s.links.map((l) => l.nodeIds)]),
    ).toStrictEqual([
      ['event-1', 'a', null, []],
      ['event-2', 'b', null, [['b', 'a']]],
    ]);
  });

  it("doesn't take an accepted suggestion about an item for its creation", () => {
    const steps = studySteps(
      [node('main', 0), node('b', 1)],
      [
        event(1, 'question_created', 'b'),
        event(2, 'ai_suggestion_accepted', 'main'),
        connected(3, 'b', 'main'),
      ],
    );
    expect(steps.map((s) => [s.nodeId, s.links.length])).toStrictEqual([
      ['main', 0],
      ['b', 1],
    ]);
  });

  it('gives a changed conclusion a step of its own, once per action', () => {
    const steps = studySteps(
      [node('c', 1, 'conclusion')],
      [
        event(1, 'conclusion_drafted', 'c'),
        event(2, 'conclusion_updated', 'c', { correlationId: 'one' }),
        event(3, 'conclusion_challenged', 'c', { correlationId: 'one' }),
        event(4, 'conclusion_established', 'c', { correlationId: 'two' }),
      ],
    );
    expect(steps.map((s) => s.change)).toStrictEqual([null, 'Changed', 'Established']);
  });

  it('keeps an item whose creation is not among the events, at the time it was made', () => {
    const steps = studySteps(
      [node('late', 5), node('early', 1), node('b', 3)],
      [event(3, 'question_created', 'b')],
    );
    expect(steps.map((s) => s.nodeId)).toStrictEqual(['early', 'b', 'late']);
  });

  it('has no step for a deleted item, nor a relationship to one', () => {
    const steps = studySteps(
      [node('a', 1)],
      [
        event(1, 'question_created', 'a'),
        event(2, 'question_created', 'gone'),
        connected(3, 'a', 'gone'),
      ],
    );
    expect(steps.map((s) => [s.nodeId, s.links])).toStrictEqual([['a', []]]);
  });

  it('orders by sequence as a number, not as text', () => {
    const steps = studySteps(
      [node('a', 1), node('b', 1)],
      [event(10, 'question_created', 'b'), event(9, 'question_created', 'a')],
    );
    expect(steps.map((s) => s.nodeId)).toStrictEqual(['a', 'b']);
  });
});

describe('the current step and replay', () => {
  const steps = studySteps(
    [node('a', 1), node('c', 2, 'conclusion')],
    [
      event(1, 'question_created', 'a'),
      event(2, 'conclusion_drafted', 'c'),
      connected(3, 'c', 'a'),
      event(4, 'conclusion_challenged', 'c'),
    ],
  );

  it('is where a replay is, else the chosen step, else the selected item, else the last', () => {
    const at = (view: Partial<Parameters<typeof currentStepIndex>[1]>) =>
      currentStepIndex(steps, { stepId: null, selectedId: null, replayIndex: null, ...view });
    expect(at({})).toBe(2);
    expect(at({ selectedId: 'a' })).toBe(0);
    // The selected item's latest step, unless an earlier one was chosen on the path.
    expect(at({ selectedId: 'c' })).toBe(2);
    expect(at({ selectedId: 'c', stepId: 'event-2' })).toBe(1);
    expect(at({ selectedId: 'c', stepId: 'event-2', replayIndex: 0 })).toBe(0);
    expect(currentStepIndex([], { stepId: null, selectedId: null, replayIndex: null })).toBe(-1);
  });

  it('shows only the items and relationships there were by then', () => {
    const first = replayView(steps, 0);
    expect([...first.nodeIds]).toStrictEqual(['a']);
    expect([...first.later]).toStrictEqual([pairKey(['a', 'c'])]);
    expect(replayView(steps, 1).later.size).toBe(0);
  });
});
