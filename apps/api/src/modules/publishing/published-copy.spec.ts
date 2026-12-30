import type { NoteDocument, PublicationChoices, PublishedStudy } from '@bible-artisan/contracts';
import { describe, expect, it } from 'vitest';
import { buildPublication } from './publication-builder';
import { publicationChanges } from './publication-changes';
import type {
  MaterialEdge,
  MaterialEvent,
  MaterialNode,
  MaterialVersion,
  PublicationMaterial,
} from './publication-material';
import { defaultChoices, nodesFromAi, settledSteps } from './publication-settings';

/** `id('a')` is always the same uuid. */
const id = (name: string): string => {
  const hex = Buffer.from(name.padEnd(6, '.')).toString('hex').slice(0, 12);
  return `00000000-0000-4000-8000-${hex}`;
};
const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();

const node = (name: string, minute: number, values: Partial<MaterialNode> = {}): MaterialNode => ({
  id: id(name),
  type: 'thought',
  origin: 'user',
  text: `Thought ${name}`,
  source: null,
  referenceId: null,
  createdAt: at(minute),
  ...values,
});

let sequence = 0;
const event = (type: string, name: string, values: Partial<MaterialEvent> = {}): MaterialEvent => {
  sequence += 1;
  return {
    id: id(`e${name}`),
    sequence: String(sequence),
    type,
    nodeId: id(name),
    fromNodeId: null,
    versionId: null,
    correlationId: null,
    occurredAt: at(sequence),
    recordedAt: at(sequence),
    edgeId: null,
    changedFromNodeId: null,
    duplicateOfNodeId: null,
    outcome: null,
    ...values,
  };
};
const connected = (name: string, from: string, to: string): MaterialEvent =>
  event('node_connected', to, { id: id(`e${name}`), fromNodeId: id(from), edgeId: id(name) });

const edge = (
  name: string,
  from: string,
  to: string,
  values: Partial<MaterialEdge> = {},
): MaterialEdge => ({
  id: id(name),
  sourceNodeId: id(from),
  targetNodeId: id(to),
  type: 'supports',
  note: null,
  fromAi: false,
  ...values,
});

const version = (name: string, of: string, number: number, statement: string): MaterialVersion => ({
  id: id(name),
  nodeId: id(of),
  versionNumber: number,
  statement,
  status: 'tentative',
  established: false,
  reason: null,
});

const material = (values: Partial<PublicationMaterial>): PublicationMaterial => ({
  studyTitle: 'Private title',
  nodes: [],
  edges: [],
  versions: [],
  events: [],
  copiedFromAi: [],
  positions: new Map(),
  pictures: new Map(),
  passages: new Map(),
  notes: [],
  ...values,
});

const choices = (values: Partial<PublicationChoices> = {}): PublicationChoices => ({
  ...defaultChoices('Shared title'),
  ...values,
});

const paragraph = (...content: NonNullable<NoteDocument['content'][number]['content']>) =>
  ({ type: 'doc', content: [{ type: 'paragraph', content }] }) as NoteDocument;

const created = (...names: string[]) => names.map((name) => event('node_created', name));

const settings = (
  of: PublicationMaterial,
  chosen: PublicationChoices,
  publishedBefore = true,
): (string | null)[] => settledSteps(of, chosen, publishedBefore).map((step) => step.setting);

const texts = (study: PublishedStudy) =>
  study.nodes.map((shared) => ('text' in shared ? shared.text : shared.type));

describe('settledSteps', () => {
  it('shares every step until the first publish and leaves new ones out after it', () => {
    const study = material({ nodes: [node('a', 1), node('b', 2)], events: created('a', 'b') });
    const chosen = choices({ journeyStepIds: [id('ea')] });
    expect(settings(study, chosen, false)).toEqual(['journey', 'journey']);
    expect(settings(study, chosen, true)).toEqual(['journey', null]);
  });

  it('keeps a node private when it was changed or duplicated from a private one', () => {
    const study = material({
      nodes: [node('b', 2), node('c', 3), node('d', 4)],
      events: [
        // `a` was private, then changed into `b`: it is deleted, so it is in no list of nodes.
        event('node_created', 'b', { changedFromNodeId: id('a') }),
        event('node_created', 'c', { duplicateOfNodeId: id('b') }),
        event('node_created', 'd'),
      ],
    });
    const chosen = choices({ privateNodeIds: [id('a')] });
    expect(settings(study, chosen, false)).toEqual(['private', 'private', 'journey']);
    // Undoing the change brings `a` back in place of `b`, still private.
    const undone = { ...study, nodes: [node('a', 1), node('d', 4)] };
    expect(settings(undone, chosen, false)).toEqual(['private', 'journey']);
    // The author may share the copy itself.
    const shared = { ...chosen, journeyStepIds: [id('ec')] };
    expect(settings(study, shared, true)).toEqual(['private', 'journey', null]);
  });

  it('makes every step of a private node private, whatever else is stored', () => {
    const study = material({
      nodes: [node('c', 1, { type: 'conclusion', text: 'Second' })],
      versions: [version('v1', 'c', 1, 'First'), version('v2', 'c', 2, 'Second')],
      events: [
        event('conclusion_created', 'c', { versionId: id('v1') }),
        event('conclusion_updated', 'c', { id: id('e2'), versionId: id('v2') }),
      ],
    });
    const chosen = choices({ privateNodeIds: [id('c')], journeyStepIds: [id('e2')] });
    expect(settings(study, chosen, false)).toEqual(['private', 'private']);
  });
});

describe('buildPublication', () => {
  it('shares only shared steps, with its own ids, and no link to what is private', () => {
    const study = material({
      nodes: [node('a', 1), node('b', 2), node('c', 3, { origin: 'ai' })],
      edges: [
        edge('l1', 'a', 'b', { note: 'Names the private node' }),
        edge('l2', 'a', 'c', { note: 'Because', fromAi: true }),
      ],
      events: [...created('a', 'b', 'c'), connected('l1', 'a', 'b'), connected('l2', 'a', 'c')],
      positions: new Map([
        [id('a'), { x: 10, y: 20 }],
        [id('b'), { x: 1, y: 2 }],
      ]),
    });
    const { study: shared, sources } = buildPublication(
      study,
      choices({ authorName: 'A. Author', privateNodeIds: [id('b')] }),
      false,
    );
    const plain = { picture: null, notes: [], type: 'thought' };
    expect(shared).toStrictEqual({
      schemaVersion: 1,
      title: 'Shared title',
      authorName: 'A. Author',
      introduction: null,
      closingWords: null,
      nodes: [
        { ...plain, id: 'n1', fromAi: false, position: { x: 10, y: 20 }, text: 'Thought a' },
        { ...plain, id: 'n2', fromAi: true, position: null, text: 'Thought c' },
      ],
      links: [{ id: 'l1', from: 'n1', to: 'n2', type: 'supports', note: 'Because', fromAi: true }],
      steps: [
        { id: 's1', nodeId: 'n1', change: null, conclusion: null },
        { id: 's2', nodeId: 'n2', change: null, conclusion: null },
      ],
      journey: [
        { stepId: 's1', linkIds: [] },
        { stepId: 's2', linkIds: ['l1'] },
      ],
      lesson: [],
    });
    expect(sources).toStrictEqual({
      nodes: [id('a'), id('c')],
      links: [id('l2')],
      steps: [id('ea'), id('ec')],
    });
  });

  it('shows a link when it was made in the journey, and when both ends show in the lesson', () => {
    const study = material({
      nodes: [node('a', 1), node('b', 2), node('c', 3), node('d', 4)],
      edges: [edge('l1', 'a', 'b'), edge('l2', 'a', 'c')],
      // l1 was made while on step 3, though both its ends were there at step 2; l2 on step 4.
      events: [
        ...created('a', 'b', 'c'),
        connected('l1', 'a', 'b'),
        ...created('d'),
        connected('l2', 'a', 'c'),
      ],
    });
    const linksAt = (view: { linkIds: string[] }[]) => view.map((step) => step.linkIds);
    const lesson = ['ec', 'eb', 'ea'].map((name) => ({ stepId: id(name), why: '' }));
    const { study: shared } = buildPublication(study, choices({ lesson }), false);
    expect(linksAt(shared.journey)).toEqual([[], [], ['l1'], ['l2']]);
    expect(shared.lesson.map((step) => step.stepId)).toEqual(['s3', 's2', 's1']);
    expect(linksAt(shared.lesson)).toEqual([[], [], ['l1', 'l2']]);
    // With step 4 left out, l2 goes on the last shared step instead of vanishing.
    const { study: shorter } = buildPublication(
      study,
      choices({ privateNodeIds: [id('d')] }),
      false,
    );
    expect(linksAt(shorter.journey)).toEqual([[], [], ['l1', 'l2']]);
  });

  it("gives each of a conclusion's steps its own wording and leaves out an unshared one", () => {
    const study = material({
      nodes: [node('c', 1, { type: 'conclusion', text: 'Third wording' })],
      versions: [
        version('v1', 'c', 1, 'First wording'),
        version('v2', 'c', 2, 'Second wording'),
        version('v3', 'c', 3, 'Third wording'),
      ],
      events: [
        event('conclusion_created', 'c', { versionId: id('v1') }),
        event('conclusion_updated', 'c', { id: id('e2'), versionId: id('v2') }),
        event('conclusion_updated', 'c', { id: id('e3'), versionId: id('v3') }),
      ],
    });
    const { study: shared } = buildPublication(
      study,
      choices({ journeyStepIds: [id('ec'), id('e2')] }),
      true,
    );
    expect(shared.steps.map((step) => step.conclusion?.text)).toEqual([
      'First wording',
      'Second wording',
    ]);
    expect(JSON.stringify(shared)).not.toContain('Third');
  });

  it('names a mentioned node as published, and an unshared one not at all', () => {
    const mention = (name: string, label: string) =>
      ({ type: 'nodeMention', attrs: { nodeId: id(name), label } }) as const;
    const study = material({
      nodes: [node('a', 1), node('b', 2), node('c', 3)],
      events: created('a', 'b', 'c'),
      notes: [
        {
          id: id('note1'),
          nodeId: id('a'),
          content: paragraph(
            mention('b', 'Old name of b'),
            { type: 'text', text: ' and ', marks: [{ type: 'bold' }] },
            mention('c', 'Secret c'),
            { type: 'scriptureReference', attrs: { referenceId: id('ref'), label: 'John 3:16' } },
          ),
        },
        { id: id('note2'), nodeId: id('a'), content: paragraph({ type: 'text', text: 'Kept' }) },
        { id: id('note3'), nodeId: id('c'), content: paragraph({ type: 'text', text: 'On c' }) },
      ],
    });
    const { study: shared } = buildPublication(
      study,
      choices({ privateNodeIds: [id('c')], includedNoteIds: [id('note1'), id('note3')] }),
      false,
    );
    expect(shared.nodes.map((n) => n.notes)).toEqual([
      [
        paragraph(
          { type: 'text', text: 'Thought b' },
          { type: 'text', text: ' and ', marks: [{ type: 'bold' }] },
          { type: 'text', text: 'another node' },
          { type: 'text', text: 'John 3:16' },
        ),
      ],
      [],
    ]);
  });

  it('shares the introduction and closing words only with a lesson', () => {
    const study = material({ nodes: [node('a', 1)], events: created('a') });
    const words = { introduction: 'Welcome', closingWords: 'Goodbye' };
    expect(buildPublication(study, choices(words), false).study).toMatchObject({
      introduction: null,
      closingWords: null,
    });
    const lesson = [{ stepId: id('ea'), why: 'It opens the question' }];
    expect(buildPublication(study, choices({ ...words, lesson }), false).study).toMatchObject({
      ...words,
      lesson: [{ stepId: 's1', why: 'It opens the question', linkIds: [] }],
    });
  });

  it('marks what AI added, and a node changed from it', () => {
    const study = material({
      nodes: [node('a', 1), node('b', 2), node('c', 3)],
      events: [
        event('node_created', 'a'),
        event('ai_suggestion_accepted', 'x', { outcome: 'created' }),
        event('ai_suggestion_accepted', 'c', { id: id('eused'), outcome: 'existing' }),
        event('ai_suggestion_accepted', 'a', {
          id: id('elink'),
          outcome: 'created',
          edgeId: id('l1'),
        }),
        event('node_created', 'b', { changedFromNodeId: id('x') }),
        event('node_created', 'c'),
      ],
    });
    const { study: shared } = buildPublication(study, choices(), false);
    expect(shared.nodes.map((n) => n.fromAi)).toEqual([false, true, false]);
  });

  it('builds a duplicated study, which has no history', () => {
    const study = material({
      nodes: [node('a', 1), node('c', 1, { type: 'conclusion', text: 'So it is' })],
      versions: [version('v1', 'c', 1, 'So it is')],
      edges: [edge('l1', 'a', 'c')],
    });
    const { study: shared } = buildPublication(study, choices(), false);
    expect(texts(shared)).toEqual(['Thought a', 'conclusion']);
    expect(shared.steps[1]?.conclusion?.text).toBe('So it is');
    expect(shared.journey[1]?.linkIds).toEqual(['l1']);
  });
});

describe('publicationChanges', () => {
  const study = material({
    nodes: [node('a', 1), node('b', 2)],
    events: created('a', 'b'),
    notes: [{ id: id('note'), nodeId: id('a'), content: paragraph({ type: 'text', text: 'N' }) }],
  });
  const all = choices({ journeyStepIds: [id('ea'), id('eb')] });
  const before = buildPublication(study, all, true);
  const changes = (values: Partial<PublicationMaterial>, chosen = all) =>
    publicationChanges(before, buildPublication({ ...study, ...values }, chosen, true));

  it('finds nothing when nothing changed', () => {
    expect(changes({})).toEqual([]);
  });

  it('names each thing an update would change', () => {
    expect(changes({ nodes: [node('a', 1, { text: 'Reworded' }), node('b', 2)] })).toEqual([
      { kind: 'wording', text: 'Reworded' },
    ]);
    expect(changes({ edges: [edge('l1', 'a', 'b')] })).toEqual([
      { kind: 'link_added', text: '“Thought a” supports “Thought b”' },
    ]);
    expect(changes({}, { ...all, includedNoteIds: [id('note')] })).toEqual([
      { kind: 'note', text: 'Thought a' },
    ]);
    expect(changes({ positions: new Map([[id('a'), { x: 1, y: 1 }]]) })).toEqual([
      { kind: 'scene', text: '' },
    ]);
    expect(changes({}, { ...all, title: 'Another' })).toEqual([{ kind: 'details', text: '' }]);
    expect(changes({}, { ...all, privateNodeIds: [id('a')] })).toEqual([
      { kind: 'step_removed', text: 'Thought a' },
    ]);
  });

  it("names a conclusion's reworded step", () => {
    const conclusion = (statement: string) =>
      buildPublication(
        material({
          nodes: [node('c', 1, { type: 'conclusion', text: statement })],
          versions: [version('v1', 'c', 1, statement)],
        }),
        choices({ journeyStepIds: [id('c')] }),
        false,
      );
    expect(publicationChanges(conclusion('Before'), conclusion('After'))).toEqual([
      { kind: 'wording', text: 'After' },
    ]);
  });

  it("tells the author's own copy of a passage from a node copied from AI's", () => {
    const events = [
      event('ai_suggestion_accepted', 'passage', { outcome: 'created' }),
      event('ai_suggestion_accepted', 'thought', { outcome: 'created' }),
      // The same verses again, by the author; and a copy of AI's words, by "Duplicate".
      event('scripture_added_to_graph', 'again', { duplicateOfNodeId: id('passage') }),
      event('thought_created', 'copy', { duplicateOfNodeId: id('thought') }),
    ];
    expect([...nodesFromAi({ nodes: [], events, copiedFromAi: [] })]).toStrictEqual([
      id('passage'),
      id('thought'),
      id('copy'),
    ]);
  });
});
