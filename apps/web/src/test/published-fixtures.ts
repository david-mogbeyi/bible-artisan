import type { PublishedStudy } from '@bible-artisan/contracts';

const note = (text: string) => ({
  type: 'doc' as const,
  content: [{ type: 'paragraph' as const, content: [{ type: 'text' as const, text }] }],
});
const common = { fromAi: false, picture: null, position: null, notes: [] };

/** A made-up published study: a question, a passage AI added, and a conclusion that changed. */
export const PUBLISHED: PublishedStudy = {
  schemaVersion: 1,
  title: 'What is conscience?',
  authorName: 'A. Reader',
  introduction: null,
  closingWords: null,
  nodes: [
    {
      ...common,
      id: 'n1',
      type: 'question',
      text: 'What is conscience?',
      position: { x: 0, y: 0 },
      notes: [note('I first asked this in spring.')],
    },
    {
      ...common,
      id: 'n2',
      type: 'scripture',
      fromAi: true,
      label: 'Romans 2:15-16',
      edition: {
        abbreviation: 'WEB',
        name: 'World English Bible',
        attribution: 'Public domain.',
        noticeUrl: null,
      },
      verses: [
        { chapter: 2, verse: 15, text: 'made-up verse fifteen' },
        { chapter: 2, verse: 16, text: 'made-up verse sixteen' },
      ],
    },
    { ...common, id: 'n3', type: 'conclusion' },
  ],
  links: [
    { id: 'l1', from: 'n2', to: 'n1', type: 'answers', note: 'It names it.', fromAi: true },
    { id: 'l2', from: 'n2', to: 'n3', type: 'supports', note: null, fromAi: false },
  ],
  steps: [
    { id: 's1', nodeId: 'n1', change: null, conclusion: null },
    { id: 's2', nodeId: 'n2', change: null, conclusion: null },
    {
      id: 's3',
      nodeId: 'n3',
      change: null,
      conclusion: { text: 'A guide', status: 'tentative', established: false, reason: null },
    },
    {
      id: 's4',
      nodeId: 'n3',
      change: 'Established',
      conclusion: {
        text: 'A witness',
        status: 'supported',
        established: true,
        reason: 'Paul says so',
      },
    },
  ],
  journey: [
    { stepId: 's1', linkIds: [] },
    { stepId: 's2', linkIds: ['l1'] },
    { stepId: 's3', linkIds: ['l2'] },
    { stepId: 's4', linkIds: [] },
  ],
  lesson: [],
};

/** The same study with a lesson: the conclusion first, then the question that led to it. */
export const PUBLISHED_WITH_LESSON: PublishedStudy = {
  ...PUBLISHED,
  introduction: 'Where this study goes.',
  closingWords: 'What to take away.',
  lesson: [
    { stepId: 's4', linkIds: [], why: 'Start from the end.' },
    { stepId: 's1', linkIds: [], why: null },
  ],
};
