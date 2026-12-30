import { publishedStudySchema } from '@bible-artisan/contracts';
import { describe, expect, it } from 'vitest';
import { PUBLISHED, PUBLISHED_WITH_LESSON } from '@/test/published-fixtures';
import {
  playerStage,
  playerSteps,
  sameStepIn,
  sceneAt,
  stepAt,
  viewAt,
  views,
} from './published-view';

describe('a published study in the player', () => {
  it('uses fixtures the server could have made', () => {
    expect(publishedStudySchema.parse(PUBLISHED)).toStrictEqual(PUBLISHED);
    expect(publishedStudySchema.parse(PUBLISHED_WITH_LESSON)).toStrictEqual(PUBLISHED_WITH_LESSON);
  });

  it('opens on the lesson when there is one, and never on a view it lacks', () => {
    expect(views(PUBLISHED)).toStrictEqual(['journey']);
    expect(views(PUBLISHED_WITH_LESSON)).toStrictEqual(['lesson', 'journey']);
    expect(viewAt(PUBLISHED, 'lesson')).toBe('journey');
    expect(viewAt(PUBLISHED_WITH_LESSON, null)).toBe('lesson');
    expect(viewAt(PUBLISHED_WITH_LESSON, 'journey')).toBe('journey');
    expect(viewAt(PUBLISHED_WITH_LESSON, 'elsewhere')).toBe('lesson');
  });

  it.each([
    [null, 0],
    ['1', 0],
    ['3', 2],
    ['99', 3],
    ['0', 0],
    ['-2', 0],
    ['abc', 0],
    ['2.5', 0],
    ['99999999999999999999', 0],
  ])('reads ?step=%s as step index %i', (raw, index) => {
    expect(stepAt(PUBLISHED, 'journey', raw)).toBe(index);
  });

  it('words links with what each node said by that step', () => {
    const [, passage, conclusion, established] = playerSteps(PUBLISHED, 'journey');
    expect(passage?.links).toStrictEqual([
      {
        id: 'l1',
        sentence: 'Scripture: Romans 2:15-16 answers Question: What is conscience?',
        note: 'It names it.',
        fromAi: true,
        opposes: false,
      },
    ]);
    expect(conclusion?.links[0]?.sentence).toBe(
      'Scripture: Romans 2:15-16 supports Conclusion: A guide',
    );
    expect([conclusion?.label, established?.label]).toStrictEqual(['A guide', 'A witness']);
  });

  it('draws only what the steps so far have shown, a conclusion as it was then', () => {
    const stage = playerStage(PUBLISHED);
    const steps = playerSteps(PUBLISHED, 'journey');
    const drawn = (index: number) => {
      const scene = sceneAt(stage, steps, index);
      return {
        nodes: scene.nodes.map((node) => [node.id, node.data.summary.label, node.selected]),
        edges: scene.edges.map((edge) => [edge.id, edge.data?.phrase]),
        near: scene.near,
      };
    };
    expect(drawn(0)).toStrictEqual({
      nodes: [['n1', 'What is conscience?', true]],
      edges: [],
      near: ['n1'],
    });
    expect(drawn(1)).toStrictEqual({
      nodes: [
        ['n1', 'What is conscience?', false],
        ['n2', 'Romans 2:15-16', true],
      ],
      edges: [['l1', 'answers · From AI']],
      near: ['n2', 'n1'],
    });
    expect(drawn(2).nodes.at(-1)).toStrictEqual(['n3', 'A guide', true]);
    expect(drawn(3).nodes.at(-1)).toStrictEqual(['n3', 'A witness', true]);
  });

  it('keeps every node where it is as the scene fills up, placed by the author or not', () => {
    const stage = playerStage(PUBLISHED);
    const steps = playerSteps(PUBLISHED, 'journey');
    const at = (index: number, id: string) =>
      sceneAt(stage, steps, index).nodes.find((node) => node.id === id)?.position;
    expect(at(0, 'n1')).toStrictEqual({ x: 0, y: 0 });
    expect(at(3, 'n1')).toStrictEqual(at(0, 'n1'));
    expect(at(3, 'n2')).toStrictEqual(at(1, 'n2'));
    expect(
      new Set([at(3, 'n1'), at(3, 'n2'), at(3, 'n3')].map((p) => JSON.stringify(p))).size,
    ).toBe(3);
  });

  it('marks what AI added on the scene too', () => {
    const stage = playerStage(PUBLISHED);
    const { nodes } = sceneAt(stage, playerSteps(PUBLISHED, 'journey'), 1);
    expect(nodes.map((node) => node.data.badge)).toStrictEqual([undefined, 'From AI']);
  });

  it('finds the same step in the other view, or the same node, or the start', () => {
    const study = PUBLISHED_WITH_LESSON;
    // The lesson is s4 (n3) then s1 (n1); the journey is s1, s2 (n2), s3 (n3), s4.
    expect([0, 1].map((at) => sameStepIn(study, 'lesson', at, 'journey'))).toStrictEqual([3, 0]);
    expect([0, 1, 2, 3].map((at) => sameStepIn(study, 'journey', at, 'lesson'))).toStrictEqual([
      1, 0, 0, 0,
    ]);
    const other = { ...study, lesson: [...study.lesson].reverse() };
    // s3 isn't in the lesson, but its node is; s2's node isn't.
    expect([1, 2].map((at) => sameStepIn(other, 'journey', at, 'lesson'))).toStrictEqual([0, 1]);
  });

  it('gives a step its reason in the lesson only', () => {
    const whys = (view: 'lesson' | 'journey') =>
      playerSteps(PUBLISHED_WITH_LESSON, view).map((step) => step.why);
    expect(whys('lesson')).toStrictEqual(['Start from the end.', null]);
    expect(whys('journey')).toStrictEqual([null, null, null, null]);
  });
});
