import { describe, expect, it } from 'vitest';
import {
  publicationChoicesSchema,
  type PublicationChoices,
  publishedStudySchema,
  type PublishedStudy,
} from './publication';

const ID = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

const study = (): PublishedStudy => ({
  schemaVersion: 1,
  title: 'Grace',
  authorName: null,
  introduction: null,
  closingWords: null,
  nodes: [
    {
      id: 'n1',
      type: 'thought',
      fromAi: false,
      picture: null,
      position: null,
      text: 'A thought',
      notes: [
        { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a' }] }] },
      ],
    },
  ],
  links: [],
  steps: [{ id: 's1', nodeId: 'n1', change: null, conclusion: null }],
  journey: [{ stepId: 's1', linkIds: [] }],
  lesson: [],
});

const choices = (values: Partial<PublicationChoices> = {}): PublicationChoices => ({
  title: 'Grace',
  authorName: '',
  introduction: '',
  closingWords: '',
  privateNodeIds: [],
  journeyStepIds: [],
  lesson: [],
  setAside: [],
  includedNoteIds: [],
  ...values,
});

describe('publishedStudySchema', () => {
  it('accepts a published study', () => {
    expect(publishedStudySchema.parse(study())).toStrictEqual(study());
  });

  it.each([
    ['a mention', { type: 'nodeMention', attrs: { nodeId: ID, label: 'Hidden' } }],
    ['a passage link', { type: 'scriptureReference', attrs: { referenceId: ID, label: 'John 3' } }],
  ])('refuses a note that still holds %s', (_name, inline) => {
    const value = study() as unknown as { nodes: { notes: unknown[] }[] };
    value.nodes[0]!.notes = [{ type: 'doc', content: [{ type: 'paragraph', content: [inline] }] }];
    expect(publishedStudySchema.safeParse(value).success).toBe(false);
  });

  it('refuses a field it does not name, wherever it is, and a stored id', () => {
    const base = study();
    const [node] = base.nodes;
    const [step] = base.steps;
    for (const value of [
      { ...base, studyId: ID },
      { ...base, nodes: [{ ...node, createdAt: '2026-01-01T00:00:00.000Z' }] },
      { ...base, nodes: [{ ...node, id: ID }] },
      { ...base, steps: [{ ...step, text: 'Connected “A” to “B”' }] },
      { ...base, journey: [{ stepId: 's1', linkIds: [], occurredAt: 'x' }] },
    ]) {
      expect(publishedStudySchema.safeParse(value).success).toBe(false);
    }
  });
});

describe('publicationChoicesSchema', () => {
  it('takes each step once', () => {
    const ok = choices({ journeyStepIds: [ID], lesson: [{ stepId: OTHER, why: '' }] });
    expect(publicationChoicesSchema.safeParse(ok).success).toBe(true);
    const both = choices({ journeyStepIds: [ID], lesson: [{ stepId: ID, why: '' }] });
    expect(publicationChoicesSchema.safeParse(both).success).toBe(false);
    expect(publicationChoicesSchema.safeParse(choices({ journeyStepIds: [ID, ID] })).success).toBe(
      false,
    );
  });

  it('keeps words for a step out of the lesson, once, and not for one in it', () => {
    const aside = { stepId: ID, why: 'Kept' };
    const accepts = (values: Partial<PublicationChoices>) =>
      publicationChoicesSchema.safeParse(choices(values)).success;
    expect(accepts({ journeyStepIds: [ID], setAside: [aside] })).toBe(true);
    expect(accepts({ setAside: [aside, aside] })).toBe(false);
    expect(accepts({ lesson: [{ stepId: ID, why: '' }], setAside: [aside] })).toBe(false);
  });

  it.each([
    ['title', 200],
    ['authorName', 80],
    ['introduction', 1000],
    ['closingWords', 1000],
  ])('takes a %s of up to %i characters', (field, max) => {
    const of = (length: number) =>
      publicationChoicesSchema.safeParse(choices({ [field]: 'a'.repeat(length) })).success;
    expect([of(max), of(max + 1)]).toStrictEqual([true, false]);
  });

  it('takes 600 characters of why a step matters, and needs a title', () => {
    const why = (length: number) =>
      publicationChoicesSchema.safeParse(
        choices({ lesson: [{ stepId: ID, why: 'a'.repeat(length) }] }),
      ).success;
    expect([why(600), why(601)]).toStrictEqual([true, false]);
    expect(publicationChoicesSchema.safeParse(choices({ title: '  ' })).success).toBe(false);
  });
});
