import { describe, expect, it } from 'vitest';
import { pathSteps, type StepEvent, type StepNode } from './study-steps';

const time = (n: number) => `2026-10-02T10:${String(n).padStart(2, '0')}:00.000Z`;
const node = (id: string, minute: number, type: StepNode['type'] = 'question'): StepNode => ({
  id,
  type,
  createdAt: time(minute),
});
const event = (n: number, type: string, nodeId: string, extra: Partial<StepEvent> = {}) => ({
  id: `event-${n}`,
  sequence: String(n),
  type,
  nodeId,
  fromNodeId: null,
  text: type,
  occurredAt: time(n),
  recordedAt: time(n),
  correlationId: null,
  ...extra,
});

describe('pathSteps', () => {
  it('names every event a step stands for', () => {
    const steps = pathSteps(
      [node('c', 1, 'conclusion'), node('q', 9)],
      [
        event(1, 'conclusion_created', 'c'),
        event(2, 'conclusion_updated', 'c', { correlationId: 'one' }),
        event(3, 'conclusion_challenged', 'c', { correlationId: 'one' }),
        event(4, 'conclusion_updated', 'c', { correlationId: 'two' }),
      ],
    );
    expect(steps.map(({ id, change, eventIds }) => ({ id, change, eventIds }))).toStrictEqual([
      { id: 'event-1', change: null, eventIds: ['event-1'] },
      { id: 'event-2', change: 'Changed', eventIds: ['event-2', 'event-3'] },
      { id: 'event-4', change: 'Changed', eventIds: ['event-4'] },
      { id: 'q', change: null, eventIds: [] },
    ]);
  });

  it('keeps the event a relationship was recorded by', () => {
    const [first] = pathSteps(
      [node('a', 1), node('b', 2)],
      [
        event(3, 'node_connected', 'b', { fromNodeId: 'a' }),
        event(1, 'question_created', 'a'),
        event(2, 'question_created', 'b'),
      ],
    ).slice(-1);
    expect(first?.links).toStrictEqual([
      { id: 'event-3', text: 'node_connected', nodeIds: ['a', 'b'] },
    ]);
  });
});
