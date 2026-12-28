import type { NodeSummary, StudyResponse } from '@bible-artisan/contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UNDO_COPY, UndoControls } from '@/components/graph/undo-controls';
import { UndoProvider } from '@/lib/undo';
import { expectNoA11yViolations } from '@/test/axe';
import { EDITION_ID, REFERENCE_ID, TRANSLATION } from '@/test/bible-fixtures';
import { envelope, STUDY, STUDY_ID } from '@/test/graph-fixtures';
import { jsonResponse, renderWithQuery, textOf } from '@/test/render';
import { CHANGE_TYPE_COPY } from './change-type';
import { NodesSection } from './nodes-section';

const OLD = '10000000-2222-4333-8444-555555555555';
const OTHER = '20000000-2222-4333-8444-555555555555';
const NEW = '30000000-2222-4333-8444-555555555555';
const EDGE = 'e1000000-2222-4333-8444-555555555555';
const T = '2026-10-02T12:00:00.000Z';
const REFERENCE = {
  id: REFERENCE_ID,
  editionId: EDITION_ID,
  bookCode: 'ROM',
  bookName: 'Romans',
  startChapter: 9,
  startVerse: 1,
  endChapter: 9,
  endVerse: 1,
  precision: 'verse',
  label: 'Romans 9:1',
};
const NODES = `/studies/${STUDY_ID}/nodes`;

const summary = (id: string, type: NodeSummary['type'], label: string): NodeSummary => ({
  id,
  type,
  origin: type === 'scripture' ? 'scripture' : 'user',
  label,
  status: type === 'question' ? 'open' : type === 'conclusion' ? 'tentative' : null,
  observationKind: type === 'observation' ? 'textual_observation' : null,
  referenceId: null,
  canonicalNodeId: null,
  established: false,
  evidenceIncomplete: false,
  revision: 1,
  createdAt: T,
  updatedAt: T,
});

/** A node as the detail endpoint serves it, from its list summary. */
function detailOf(node: NodeSummary, text: string) {
  const common = {
    id: node.id,
    studyId: STUDY_ID,
    type: node.type,
    origin: node.origin,
    canonicalNodeId: null,
    revision: node.revision,
    createdAt: T,
    updatedAt: T,
  };
  switch (node.type) {
    case 'question':
      return { ...common, text, status: 'open' };
    case 'conclusion':
      return {
        ...common,
        text,
        status: 'tentative',
        establishedAt: null,
        evidenceIncomplete: false,
        liveEvidenceCount: 0,
        version: { id: 'cccccccc-2222-4333-8444-555555555551', number: 1 },
      };
    case 'scripture':
      return { ...common, reference: REFERENCE };
    case 'observation':
      return {
        ...common,
        text,
        observationKind: 'textual_observation',
        establishedAt: null,
        derivedFromNote: null,
      };
    default:
      return { ...common, text, derivedFromNote: null };
  }
}

let nodes: NodeSummary[];
let edges: unknown[];
let text: string;
let posts: { path: string; body: unknown; key: string | undefined }[];
let replies: (Response | Error)[];

beforeEach(() => {
  text = 'Conscience bears witness';
  nodes = [summary(OLD, 'thought', text), summary(OTHER, 'observation', 'Paul appeals')];
  edges = [];
  posts = [];
  replies = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string, init: RequestInit = {}) => {
      const url = new URL(input, 'http://api.test');
      const path = url.pathname.replace(/^\/v1/, '');
      if ((init.method ?? 'GET') !== 'GET') {
        posts.push({
          path,
          body: JSON.parse(init.body as string),
          key: (init.headers as Record<string, string>)['Idempotency-Key'],
        });
        const next = replies.shift();
        return next instanceof Response
          ? Promise.resolve(next)
          : Promise.reject(next ?? new Error(`unexpected ${path}`));
      }
      if (path === '/bible/translations') {
        return Promise.resolve(jsonResponse(200, { translations: [TRANSLATION] }));
      }
      if (path === `/studies/${STUDY_ID}/graph`) {
        return Promise.resolve(
          jsonResponse(200, {
            studyId: STUDY_ID,
            contentRevision: 3,
            viewRevision: 1,
            nodes,
            edges,
            branches: [],
            positions: [],
            pictures: [],
          }),
        );
      }
      if (path === NODES) {
        return Promise.resolve(
          jsonResponse(200, { items: url.searchParams.has('state') ? [] : nodes }),
        );
      }
      const node = nodes.find((n) => path === `${NODES}/${n.id}`);
      if (node) return Promise.resolve(jsonResponse(200, detailOf(node, text)));
      return Promise.resolve(jsonResponse(200, { items: [] }));
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const mutation = (id: string, type: NodeSummary['type'], revision: number) => ({
  id,
  studyId: STUDY_ID,
  type,
  origin: 'user',
  revision,
  referenceId: null,
  createdAt: T,
  updatedAt: T,
  lastEventSequence: '9',
  versionId: null,
  previousVersionId: null,
  warnings: [],
});

/** The server's 201 for a type change of `OLD`. */
const converted = (type: NodeSummary['type'], extra: Record<string, unknown> = {}) =>
  jsonResponse(201, {
    ...mutation(NEW, type, 1),
    studyRevision: 5,
    canonicalNodeId: null,
    original: { id: OLD, type: nodes[0]?.type, revision: 2, deleted: true },
    removedEdges: [],
    movedEdgeCount: 0,
    droppedEdges: [],
    movedNoteCount: 0,
    mainQuestionCleared: false,
    establishmentClearedNodeIds: [],
    ...extra,
  });

async function openDialog(study: StudyResponse = STUDY) {
  const view = renderWithQuery(
    <UndoProvider>
      <UndoControls studyId={STUDY_ID} editable />
      <NodesSection study={study} onReload={() => Promise.resolve()} />
    </UndoProvider>,
  );
  const listed = await screen.findByRole('list');
  fireEvent.click(within(listed).getAllByRole('button')[0] as HTMLElement);
  fireEvent.click(await screen.findByRole('button', { name: CHANGE_TYPE_COPY.open }));
  return { ...view, dialog: await screen.findByRole('dialog', { name: /^Change this/ }) };
}

const choose = (dialog: HTMLElement, name: string) =>
  fireEvent.click(within(dialog).getByRole('radio', { name }));
const press = (dialog: HTMLElement, name: string) =>
  fireEvent.click(within(dialog).getByRole('button', { name }));
const keep = (dialog: HTMLElement) =>
  within(dialog).getByRole<HTMLInputElement>('checkbox', { name: /^Keep the/ });
const KEY: unknown = expect.stringMatching(/^[0-9a-f-]{36}$/);

describe('Change to…', () => {
  it('changes a thought into a conclusion in its place, says what moved, then undoes and redoes it in place', async () => {
    replies.push(
      converted('conclusion', {
        removedEdges: [{ edgeId: EDGE, revision: 2 }],
        movedEdgeCount: 1,
        movedNoteCount: 2,
      }),
    );
    const { dialog, container } = await openDialog();
    expect(document.activeElement).toBe(within(dialog).getByRole('radio', { name: 'Scripture' }));
    expect(within(dialog).queryByRole('radio', { name: 'Thought' })).toBeNull();
    choose(dialog, 'Conclusion');
    expect(
      within(dialog).getByRole<HTMLTextAreaElement>('textbox', { name: 'Statement' }).value,
    ).toBe(text);
    expect(keep(dialog).checked).toBe(false);
    expect(textOf(dialog)).toContain(
      'The new conclusion takes its place and starts Tentative. Relationships and notes move to it. The thought goes to Deleted nodes, where you can restore it.',
    );
    await expectNoA11yViolations(container);

    const thought = nodes[0] as NodeSummary;
    const conclusion = summary(NEW, 'conclusion', text);
    nodes = [conclusion, nodes[1] as NodeSummary];
    press(dialog, 'Change to conclusion');
    const said =
      'Changed Thought: Conscience bears witness to a conclusion. 1 relationship and 2 notes moved with it. The thought is in Deleted nodes.';
    // Announced, and shown above the new node.
    await waitFor(() => expect(screen.getAllByText(said)).toHaveLength(2));
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Conclusion'));
    expect(posts).toStrictEqual([
      {
        path: `${NODES}/${OLD}/convert`,
        body: { expectedRevision: 1, keepOriginal: false, to: { type: 'conclusion', text } },
        key: KEY,
      },
    ]);

    const inPlace = (id: string, revision: number, replaced: { id: string; revision: number }) =>
      jsonResponse(200, {
        ...mutation(id, id === OLD ? 'thought' : 'conclusion', revision),
        canonicalNodeId: null,
        restoredEdgeIds: [],
        restoredEdges: [],
        skippedEdges: [],
        establishmentClearedNodeIds: [],
        replaced: {
          ...replaced,
          removedEdges: [],
          unmovedEdges: id === OLD ? [{ edgeId: EDGE, type: 'answers', otherNodeId: OTHER }] : [],
        },
      });
    replies.push(
      inPlace(OLD, 3, { id: NEW, revision: 2 }),
      inPlace(NEW, 3, { id: OLD, revision: 4 }),
    );
    nodes = [thought, nodes[1] as NodeSummary];
    const command = 'Change thought to conclusion';
    fireEvent.click(screen.getByRole('button', { name: `Undo: ${command}` }));
    // A relationship the thought can't have is not lost without a word.
    expect(
      await screen.findByText(
        `${UNDO_COPY.undid(command)} 1 relationship could not come with it. Redo brings it back.`,
      ),
    ).toBeTruthy();
    // The thought is back and open; nothing still says it was changed.
    expect(await screen.findByRole('region', { name: 'Thought' })).toBeTruthy();
    expect(screen.queryByText(said)).toBeNull();
    nodes = [conclusion, nodes[1] as NodeSummary];
    fireEvent.click(screen.getByRole('button', { name: `Redo: ${command}` }));
    expect(await screen.findByText(UNDO_COPY.redid(command))).toBeTruthy();
    expect(await screen.findByRole('region', { name: 'Conclusion' })).toBeTruthy();
    expect(posts.slice(1)).toStrictEqual([
      {
        path: `${NODES}/${OLD}/restore`,
        body: { expectedRevision: 2, inPlaceOf: { nodeId: NEW, expectedRevision: 1 } },
        key: KEY,
      },
      {
        path: `${NODES}/${NEW}/restore`,
        body: { expectedRevision: 2, inPlaceOf: { nodeId: OLD, expectedRevision: 3 } },
        key: KEY,
      },
    ]);
  });

  it('looks up a thought that is just a passage, and suggests replacing it only then', async () => {
    text = 'Rom 9:1';
    nodes = [summary(OLD, 'thought', text)];
    replies.push(jsonResponse(200, { outcome: 'resolved', reference: REFERENCE }));
    const { dialog } = await openDialog();
    choose(dialog, 'Scripture');
    expect(await within(dialog).findByText(/^Resolved: /)).toBeTruthy();
    const passage = within(dialog).getByRole<HTMLInputElement>('textbox', { name: 'Passage' });
    expect(passage.value).toBe('Rom 9:1');
    expect(keep(dialog).checked).toBe(false);
    replies.push(converted('scripture', { referenceId: REFERENCE.id }));
    press(dialog, 'Change to scripture');
    await waitFor(() => expect(posts).toHaveLength(2));
    expect(posts[1]?.body).toStrictEqual({
      expectedRevision: 1,
      keepOriginal: false,
      to: { type: 'scripture', referenceId: REFERENCE.id },
    });
  });

  it('keeps a thought with words of its own when it becomes a passage, and links the two', async () => {
    replies.push(jsonResponse(200, { outcome: 'not_reference' }));
    const { dialog } = await openDialog();
    choose(dialog, 'Scripture');
    await waitFor(() => expect(posts).toHaveLength(1));
    // Not a passage: the field stays empty, with no error about words nobody typed there.
    const passage = within(dialog).getByRole<HTMLInputElement>('textbox', { name: 'Passage' });
    expect(passage.value).toBe('');
    const submit = within(dialog).getByRole('button', { name: 'Change to scripture' });
    expect(submit.getAttribute('aria-disabled')).toBe('true');
    replies.push(jsonResponse(200, { outcome: 'resolved', reference: REFERENCE }));
    fireEvent.change(passage, { target: { value: 'Rom 9:1' } });
    press(dialog, 'Resolve');
    await within(dialog).findByText(/^Resolved: /);
    expect(keep(dialog).checked).toBe(true);
    expect(textOf(dialog)).toContain(
      'The thought stays as it is, with its relationships and notes. The new passage is linked to it as “Derived from”.',
    );
    replies.push(
      converted('scripture', {
        referenceId: REFERENCE.id,
        original: { id: OLD, type: 'thought', revision: 1, deleted: false },
      }),
    );
    press(dialog, 'Change to scripture');
    expect(
      (
        await screen.findAllByText(
          'Added a passage derived from Thought: Conscience bears witness. The thought stays as it was.',
        )
      ).length,
    ).toBeGreaterThan(0);
    expect(posts.at(-1)?.body).toStrictEqual({
      expectedRevision: 1,
      keepOriginal: true,
      to: { type: 'scripture', referenceId: REFERENCE.id },
    });
  });

  it('names, before and after, the relationships that cannot follow a question', async () => {
    text = 'What is conscience?';
    nodes = [
      summary(OLD, 'question', text),
      { ...summary(OTHER, 'observation', 'Paul appeals'), revision: 1 },
    ];
    edges = [{ id: EDGE, sourceNodeId: OTHER, targetNodeId: OLD, type: 'answers', origin: 'user' }];
    const { dialog } = await openDialog({
      ...STUDY,
      mainQuestion: { nodeId: OLD, text },
    } as StudyResponse);
    choose(dialog, 'Thought');
    await waitFor(() =>
      expect(textOf(dialog)).toContain(
        "This relationship won't move, because it must point to a question:Observation: Paul appeals answers this question",
      ),
    );
    expect(textOf(dialog)).toContain("This is the study's main question.");
    replies.push(
      converted('thought', {
        removedEdges: [{ edgeId: EDGE, revision: 2 }],
        droppedEdges: [{ edgeId: EDGE, type: 'answers', otherNodeId: OTHER }],
        mainQuestionCleared: true,
      }),
    );
    press(dialog, 'Change to thought');
    expect(
      (
        await screen.findAllByText(
          "Changed Question: What is conscience? to a thought. 1 relationship didn't move, because it must point to a question: Observation: Paul appeals answers this question. The study has no main question now. The question is in Deleted nodes.",
        )
      ).length,
    ).toBeGreaterThan(0);
  });

  it('asks for an observation’s kind and for shorter words before sending anything', async () => {
    text = 'a'.repeat(4001);
    const { dialog } = await openDialog();
    choose(dialog, 'Observation');
    press(dialog, 'Change to observation');
    expect(within(dialog).getByText('Choose a kind.')).toBeTruthy();
    choose(dialog, 'Conclusion');
    expect(within(dialog).getByText(CHANGE_TYPE_COPY.tooLong('conclusion'))).toBeTruthy();
    press(dialog, 'Change to conclusion');
    expect(within(dialog).getByText('Use at most 4,000 characters.')).toBeTruthy();
    expect(posts).toStrictEqual([]);
  });

  it('keeps what was typed after a lost answer and resends the same request, and never overwrites a newer version', async () => {
    replies.push(new TypeError('offline'), jsonResponse(409, envelope('REVISION_CONFLICT')));
    const { dialog } = await openDialog();
    choose(dialog, 'Question');
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Statement' }), {
      target: { value: 'Does conscience bear witness?' },
    });
    press(dialog, 'Change to question');
    expect(await within(dialog).findByText(CHANGE_TYPE_COPY.unknown)).toBeTruthy();
    press(dialog, 'Retry');
    expect(await within(dialog).findByText(CHANGE_TYPE_COPY.conflict)).toBeTruthy();
    expect(posts).toHaveLength(2);
    expect(posts[1]).toStrictEqual(posts[0]);
    // Reload starts again from the version saved elsewhere.
    text = 'Changed elsewhere';
    nodes = [{ ...(nodes[0] as NodeSummary), label: text, revision: 2 }];
    press(dialog, 'Reload');
    await waitFor(() =>
      expect(within(dialog).queryByRole('button', { name: 'Reload' })).toBeNull(),
    );
    choose(dialog, 'Question');
    expect(
      within(dialog).getByRole<HTMLTextAreaElement>('textbox', { name: 'Statement' }).value,
    ).toBe('Changed elsewhere');
    replies.push(converted('question'));
    press(dialog, 'Change to question');
    await waitFor(() => expect(posts).toHaveLength(3));
    expect(posts[2]?.body).toStrictEqual({
      expectedRevision: 2,
      keepOriginal: false,
      to: { type: 'question', text: 'Changed elsewhere' },
    });
  });

  it('waits for an unsaved edit of the node, so the words are never left without one', async () => {
    text = 'It is a witness';
    nodes = [summary(OLD, 'conclusion', text)];
    renderWithQuery(<NodesSection study={STUDY} onReload={() => Promise.resolve()} />);
    const listed = await screen.findByRole('list');
    fireEvent.click(within(listed).getAllByRole('button')[0] as HTMLElement);
    const detail = await screen.findByRole('region', { name: 'Conclusion' });
    fireEvent.click(within(detail).getByRole('button', { name: 'Revise statement' }));
    const statement = within(detail).getByRole('textbox', { name: 'Statement' });
    fireEvent.change(statement, { target: { value: 'It is a faithful witness' } });
    const open = within(detail).getByRole('button', { name: CHANGE_TYPE_COPY.open });
    fireEvent.click(open);
    expect(within(detail).getByRole('alert').textContent).toBe(CHANGE_TYPE_COPY.unsaved);
    expect(screen.queryByRole('dialog', { name: /^Change this/ })).toBeNull();
    // Once nothing is unsaved the message goes and the dialog opens.
    fireEvent.change(statement, { target: { value: text } });
    await waitFor(() => expect(screen.queryByText(CHANGE_TYPE_COPY.unsaved)).toBeNull());
    fireEvent.click(open);
    expect(screen.getByRole('dialog', { name: 'Change this conclusion to…' })).toBeTruthy();
  });

  it('is not offered in a read-only study', async () => {
    renderWithQuery(
      <NodesSection
        study={{ ...STUDY, lifecycle: 'archived' }}
        onReload={() => Promise.resolve()}
      />,
    );
    const listed = await screen.findByRole('list');
    fireEvent.click(within(listed).getAllByRole('button')[0] as HTMLElement);
    await screen.findByRole('region', { name: 'Thought' });
    expect(screen.queryByRole('button', { name: CHANGE_TYPE_COPY.open })).toBeNull();
  });
});
