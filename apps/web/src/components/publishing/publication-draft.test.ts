import type { PublicationResponse, PublicationStep, StepSetting } from '@bible-artisan/contracts';
import { describe, expect, it } from 'vitest';
import {
  draftFrom,
  isChanged,
  lessonOf,
  moveTo,
  newSteps,
  outOfOrder,
  type PublicationDraft,
  setNote,
  setStep,
  setWhy,
  shareAllNew,
  toRequest,
  unsharedMentions,
} from './publication-draft';

const step = (
  id: string,
  nodeId: string,
  setting: StepSetting | null,
  label = `Node ${nodeId}`,
): PublicationStep => ({
  id,
  nodeId,
  type: 'thought',
  label,
  change: null,
  conclusion: null,
  fromAi: false,
  setting,
});

const response = (over: Partial<PublicationResponse> = {}): PublicationResponse => ({
  studyId: 'study',
  revision: 3,
  saved: true,
  published: null,
  publishedBefore: false,
  title: 'A title',
  authorName: '',
  introduction: '',
  closingWords: '',
  steps: [
    step('s1', 'a', 'journey'),
    step('s2', 'b', 'journey'),
    step('s3', 'a', 'journey', 'Node a, changed'),
  ],
  lesson: [],
  setAside: [],
  links: [],
  notes: [
    { id: 'note1', nodeId: 'a', preview: 'One', included: true, mentionedNodeIds: ['b', 'gone'] },
    { id: 'note2', nodeId: 'b', preview: 'Two', included: false, mentionedNodeIds: [] },
  ],
  ...over,
});
const settings = (draft: { steps: PublicationStep[] }) => draft.steps.map((s) => s.setting);

describe('the publishing choices', () => {
  it("suggests the account's name only until something is saved", () => {
    expect(draftFrom(response({ saved: false }), 'David').authorName).toBe('David');
    expect(draftFrom(response({ saved: false }), null).authorName).toBe('');
    expect(draftFrom(response({ saved: true }), 'David').authorName).toBe('');
  });

  it('makes every step of a node private together, and shares them together again', () => {
    const draft = draftFrom(response(), null);
    const hidden = setStep(draft, 's3', 'private');
    expect(settings(hidden)).toStrictEqual(['private', 'journey', 'private']);
    expect(settings(setStep(hidden, 's1', 'journey'))).toStrictEqual([
      'journey',
      'journey',
      'journey',
    ]);
  });

  it('leaves a new step of a shared node out until it is chosen itself', () => {
    const draft = draftFrom(
      response({
        steps: [step('s1', 'a', 'journey'), step('s2', 'a', null), step('s3', 'b', null)],
      }),
      null,
    );
    expect(newSteps(draft).map((s) => s.id)).toStrictEqual(['s2', 's3']);
    expect(settings(setStep(draft, 's3', 'journey'))).toStrictEqual(['journey', null, 'journey']);
    expect(settings(shareAllNew(draft))).toStrictEqual(['journey', 'journey', 'journey']);
  });

  it('never shares a private step with "Share all new steps"', () => {
    const draft = draftFrom(
      response({ steps: [step('s1', 'a', 'private'), step('s2', 'b', null)] }),
      null,
    );
    expect(settings(shareAllNew(draft))).toStrictEqual(['private', 'journey']);
  });

  it('sends the choices, and says nothing about a step left undecided', () => {
    const draft = draftFrom(
      response({
        steps: [
          step('s1', 'a', 'private'),
          step('s2', 'a', 'private'),
          step('s3', 'b', 'journey'),
          step('s4', 'c', null),
        ],
      }),
      null,
    );
    expect(toRequest(setNote(draft, 'note2', true), 3)).toStrictEqual({
      expectedRevision: 3,
      title: 'A title',
      authorName: '',
      introduction: '',
      closingWords: '',
      privateNodeIds: ['a'],
      journeyStepIds: ['s3'],
      lesson: [],
      setAside: [],
      includedNoteIds: ['note1', 'note2'],
    });
  });

  it('knows when something was changed and changed back', () => {
    const draft = draftFrom(response(), null);
    const hidden = setStep(draft, 's2', 'private');
    expect(isChanged(hidden, draft)).toBe(true);
    expect(isChanged(setStep(hidden, 's2', 'journey'), draft)).toBe(false);
    expect(isChanged(setNote(setNote(draft, 'note1', false), 'note1', true), draft)).toBe(false);
  });

  it("names the nodes a note mentions that readers won't get", () => {
    const [note] = response().notes;
    const draft = draftFrom(response(), null);
    if (!note) throw new Error('no note');
    expect(unsharedMentions(draft, note)).toStrictEqual([null]);
    expect(unsharedMentions(setStep(draft, 's2', 'private'), note)).toStrictEqual(['Node b', null]);
  });
});

describe('the lesson', () => {
  const steps = ['s1', 's2', 's3', 's4'].map((id, i) => step(id, 'abcd'.charAt(i), 'journey'));
  const plain = draftFrom(response({ steps }), null);
  const order = (draft: PublicationDraft) => lessonOf(draft).map(({ step: s }) => s.id);
  const pick = (...ids: string[]) => ids.reduce((d, id) => setStep(d, id, 'lesson'), plain);

  it('takes a step in at its place in the study, whatever order steps are picked in', () => {
    expect(order(pick('s3', 's1', 's4'))).toStrictEqual(['s1', 's3', 's4']);
    // Among steps the author moved, it goes before the first one that came after it.
    const moved = moveTo(pick('s1', 's3', 's4'), 's4', 0);
    expect(order(setStep(moved, 's2', 'lesson'))).toStrictEqual(['s2', 's4', 's1', 's3']);
  });

  it('moves a step to a place, and no further than the ends', () => {
    const draft = pick('s1', 's2', 's3');
    expect(order(moveTo(draft, 's3', 0))).toStrictEqual(['s3', 's1', 's2']);
    expect(order(moveTo(draft, 's1', 1))).toStrictEqual(['s2', 's1', 's3']);
    expect(order(moveTo(draft, 's2', 9))).toStrictEqual(['s1', 's3', 's2']);
    expect(order(moveTo(draft, 's2', -1))).toStrictEqual(['s2', 's1', 's3']);
    expect(order(moveTo(draft, 's4', 0))).toStrictEqual(['s1', 's2', 's3']);
  });

  it('keeps the words of a step taken out, so putting it back loses nothing', () => {
    const written = setWhy(pick('s1', 's2'), 's2', 'It starts here.');
    const out = setStep(written, 's2', 'private');
    expect(toRequest(out, 3)).toMatchObject({
      privateNodeIds: ['b'],
      lesson: [{ stepId: 's1', why: '' }],
      setAside: [{ stepId: 's2', why: 'It starts here.' }],
    });
    // Also once it was saved like that and read again.
    const { lesson, setAside } = toRequest(out, 3);
    const again = draftFrom(response({ steps: out.steps, lesson, setAside }), null);
    expect(isChanged(again, out)).toBe(false);
    expect(toRequest(setStep(again, 's2', 'lesson'), 3)).toMatchObject({
      lesson: [
        { stepId: 's1', why: '' },
        { stepId: 's2', why: 'It starts here.' },
      ],
      setAside: [],
    });
    expect(toRequest(setStep(out, 's2', 'lesson'), 3).lesson).toStrictEqual([
      { stepId: 's1', why: '' },
      { stepId: 's2', why: 'It starts here.' },
    ]);
    expect(isChanged(setStep(out, 's2', 'lesson'), written)).toBe(false);
  });

  it('sees no change in a step taken in and out again, whichever others have words', () => {
    const setAside = ['s2', 's3'].map((stepId) => ({ stepId, why: `Words for ${stepId}` }));
    const saved = draftFrom(response({ steps, setAside }), null);
    const back = setStep(setStep(saved, 's3', 'lesson'), 's3', 'journey');
    expect(isChanged(back, saved)).toBe(false);
  });

  it('says which linked step came first in the study but comes later in the lesson', () => {
    const links = [
      { from: 'a', to: 'c' },
      { from: 'd', to: 'c' },
    ];
    const draft = { ...pick('s1', 's3', 's4'), links };
    expect([...outOfOrder(draft)]).toStrictEqual([]);
    // s3 now comes before s1, which it is linked to and which came first; s4 is after both.
    expect([...outOfOrder(moveTo(draft, 's3', 0))]).toStrictEqual([['s3', 1]]);
    // Of two, the earliest.
    const last = moveTo(
      moveTo({ ...draft, links: [...links, { from: 'a', to: 'd' }] }, 's4', 0),
      's3',
      1,
    );
    expect([...outOfOrder(last)]).toStrictEqual([
      ['s4', 1],
      ['s3', 1],
    ]);
  });

  it('is content when the reader has met the linked node by another of its steps', () => {
    const twice = draftFrom(
      response({
        steps: [step('s1', 'a', 'lesson'), step('s2', 'a', 'lesson'), step('s3', 'b', 'lesson')],
        lesson: ['s2', 's3', 's1'].map((stepId) => ({ stepId, why: '' })),
        links: [{ from: 'a', to: 'b' }],
      }),
      null,
    );
    expect([...outOfOrder(twice)]).toStrictEqual([]);
  });
});
