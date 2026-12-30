import type { PublicationResponse, PublicationStep, StepSetting } from '@bible-artisan/contracts';
import { describe, expect, it } from 'vitest';
import {
  draftFrom,
  isChanged,
  newSteps,
  setNote,
  setStep,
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
