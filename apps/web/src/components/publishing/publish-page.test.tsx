import type {
  PublicationMutationResponse,
  PublicationPreview,
  PublicationResponse,
  PublicationStep,
} from '@bible-artisan/contracts';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { expectNoA11yViolations } from '@/test/axe';
import { PUBLISHED } from '@/test/published-fixtures';
import { jsonResponse, renderWithQuery, textOf } from '@/test/render';
import { FORM_COPY } from './publish-form';
import { LESSON_COPY } from './publish-lesson';
import { PREVIEW_COPY } from './publish-preview';
import { PUBLISH_COPY, PublishPage } from './publish-page';
import { STEPS_COPY } from './publish-steps';

const STUDY_ID = 'aaaaaaaa-2222-4333-8444-555555555555';
const id = (n: number) => `${n}0000000-2222-4333-8444-555555555555`;
const [Q, S, C] = [id(1), id(2), id(3)];
const [STEP_Q, STEP_S, STEP_C, STEP_C2] = [id(4), id(5), id(6), id(7)];
const NOTE = id(8);
const T = '2026-12-30T10:00:00.000Z';
const PUBLIC_ID = 'AbCdEfGhIjKlMnOpQrStUv';
const [DIGEST, NEXT_DIGEST] = ['a'.repeat(43), 'b'.repeat(43)];

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useParams: () => ({ studyId: STUDY_ID }),
  usePathname: () => `/studies/${STUDY_ID}/publish`,
}));

const ME = { id: id(9), email: 'reader@example.test', displayName: 'A. Reader', timezone: 'UTC' };
const STUDY = {
  id: STUDY_ID,
  title: 'My private title',
  description: null,
  lifecycle: 'active',
  pinned: false,
  revision: 1,
  contentRevision: 5,
  startingReference: null,
  mainQuestion: null,
  originalQuestion: null,
  tags: [],
  branchId: null,
  purgeAt: null,
  createdAt: T,
};
const step = (
  stepId: string,
  nodeId: string,
  type: PublicationStep['type'],
  label: string,
  over: Partial<PublicationStep> = {},
): PublicationStep => ({
  id: stepId,
  nodeId,
  type,
  label,
  change: null,
  conclusion: null,
  fromAi: false,
  setting: 'journey',
  ...over,
});
const said = (text: string, reason: string | null = null) =>
  ({ text, status: 'tentative', established: false, reason }) as const;
const PUBLICATION: PublicationResponse = {
  studyId: STUDY_ID,
  revision: 1,
  saved: false,
  published: null,
  publishedBefore: false,
  title: 'My private title',
  authorName: '',
  introduction: '',
  closingWords: '',
  steps: [
    step(STEP_Q, Q, 'question', 'What is conscience?'),
    step(STEP_S, S, 'source', 'A commentary', { fromAi: true }),
    step(STEP_C, C, 'conclusion', 'A guide', { conclusion: said('A guide') }),
    step(STEP_C2, C, 'conclusion', 'A witness', {
      change: 'Changed',
      conclusion: said('A witness', 'Paul says so'),
    }),
  ],
  lesson: [],
  setAside: [],
  links: [],
  notes: [
    { id: NOTE, nodeId: Q, preview: 'See the commentary', included: false, mentionedNodeIds: [S] },
  ],
};
const PREVIEW: PublicationPreview = {
  revision: 2,
  digest: DIGEST,
  study: PUBLISHED,
  changes: null,
};
const LIVE = { publicId: PUBLIC_ID, publishedAt: T };

let publication: PublicationResponse;
let preview: PublicationPreview;
let lifecycle: string;
/** Every change sent: its method, body and key. */
let sent: { method: string; body: Record<string, unknown>; key: string | null }[];
let answer: (method: string, n: number) => Response | Promise<Response>;

const ok = (over: Partial<PublicationMutationResponse> = {}) =>
  jsonResponse(200, { studyId: STUDY_ID, revision: 2, published: publication.published, ...over });
const problem = (status: number, code: string) =>
  jsonResponse(status, {
    code,
    message: 'secret server words',
    retryable: false,
    correlationId: 'c',
  });

beforeEach(() => {
  publication = PUBLICATION;
  preview = PREVIEW;
  lifecycle = 'active';
  sent = [];
  answer = () => ok();
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string, init?: RequestInit) => {
      const path = input.replace(/^.*\/v1/, '');
      const method = init?.method ?? 'GET';
      if (path === '/me') return Promise.resolve(jsonResponse(200, ME));
      if (path === `/studies/${STUDY_ID}`) {
        return Promise.resolve(jsonResponse(200, { ...STUDY, lifecycle }));
      }
      if (path === `/studies/${STUDY_ID}/publication/preview`) {
        return Promise.resolve(jsonResponse(200, preview));
      }
      if (path === `/studies/${STUDY_ID}/publication`) {
        if (method === 'GET') return Promise.resolve(jsonResponse(200, publication));
        sent.push({
          method,
          body: JSON.parse(init?.body as string) as Record<string, unknown>,
          key: new Headers(init?.headers).get('idempotency-key'),
        });
        return Promise.resolve(answer(method, sent.length));
      }
      return Promise.resolve(jsonResponse(503, {}));
    }),
  );
});

const open = async () => {
  const view = renderWithQuery(<PublishPage />);
  await screen.findByRole('textbox', { name: 'Title for readers' });
  return view;
};
const group = (name: string | RegExp) => within(screen.getByRole('group', { name }));
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const pressed = (name: string | RegExp, button: string) =>
  group(name).getByRole('button', { name: button }).getAttribute('aria-pressed') === 'true';
const openPreview = async () => {
  press('Preview as a reader');
  await screen.findByRole('region', { name: 'Current step' });
};

describe('PublishPage', () => {
  it('starts with everything shared, notes left out, and the name shown before it is sent', async () => {
    const { container } = await open();
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: /Name shown/ }).value).toBe(
      'A. Reader',
    );
    expect(screen.getByText('Lesson 0 · Journey only 4 · Private 0')).toBeTruthy();
    expect(pressed(/^Step 1, Question/, 'Journey only')).toBe(true);
    expect(screen.getByRole<HTMLInputElement>('checkbox').checked).toBe(false);
    // Each earlier wording of a conclusion is there to be seen before it is shared.
    expect(screen.getByText('A guide')).toBeTruthy();
    expect(screen.getByText('Tentative · Why it changed: Paul says so')).toBeTruthy();
    expect(screen.getByText(STEPS_COPY.quotation)).toBeTruthy();
    expect(sent).toStrictEqual([]);
    await expectNoA11yViolations(container);
  });

  it('saves the choices, shows the preview, and publishes exactly what was previewed', async () => {
    await open();
    fireEvent.click(group(/^Step 4, Conclusion changed/).getByRole('button', { name: 'Private' }));
    expect(pressed(/^Step 3, Conclusion/, 'Private')).toBe(true);
    expect(textOf(document.body)).toContain('so 1 step (3) is private too.');
    fireEvent.click(screen.getByRole('checkbox', { name: /Include my note/ }));
    await openPreview();
    expect(sent.map(({ method, body }) => [method, body])).toStrictEqual([
      [
        'PUT',
        {
          expectedRevision: 1,
          title: 'My private title',
          authorName: 'A. Reader',
          introduction: '',
          closingWords: '',
          privateNodeIds: [C],
          journeyStepIds: [STEP_Q, STEP_S],
          lesson: [],
          setAside: [],
          includedNoteIds: [NOTE],
        },
      ],
    ]);
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));

    press('Publish…');
    const dialog = screen.getByRole('dialog', { name: 'Publish this study?' });
    expect(textOf(dialog)).toContain('Anyone with the link can see it, without an account.');
    expect(textOf(dialog)).toContain(
      'It shares 4 steps. 1 step and 1 relationship came from AI, and readers are told which.',
    );
    expect(textOf(dialog)).toContain("copies people make can't be taken back");
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }));

    publication = { ...PUBLICATION, saved: true, revision: 3, published: LIVE };
    answer = () => ok({ revision: 3, published: LIVE });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Publish' }));
    const link = await screen.findByRole('link', { name: new RegExp(`/p/${PUBLIC_ID}`) });
    expect(link.getAttribute('href')).toBe(`http://localhost:3000/p/${PUBLIC_ID}`);
    expect(sent[1]?.body).toStrictEqual({ expectedRevision: 2, digest: DIGEST });
    expect(screen.getByText(PUBLISH_COPY.published)).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Published' })),
    );
  });

  it('publishes nothing when the first publish is cancelled', async () => {
    await open();
    await openPreview();
    press('Publish…');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Publish…' }));
    expect(sent.map(({ method }) => method)).toStrictEqual(['PUT']);
  });

  it('shows the preview again when the study changed since, and publishes only that', async () => {
    publication = { ...PUBLICATION, saved: true, revision: 2, published: LIVE };
    preview = { ...PREVIEW, changes: [{ kind: 'wording', text: 'What is conscience?' }] };
    await open();
    await openPreview();
    expect(sent).toStrictEqual([]);
    expect(screen.getByText('Changed wording: What is conscience?')).toBeTruthy();
    answer = (_method, n) =>
      n === 1 ? problem(409, 'PUBLICATION_PREVIEW_STALE') : ok({ published: LIVE });
    preview = {
      ...PREVIEW,
      digest: NEXT_DIGEST,
      changes: [{ kind: 'link_added', text: '“A” supports “B”' }],
    };
    press('Update');
    expect(textOf(await screen.findByText(PREVIEW_COPY.stale))).toBeTruthy();
    expect(screen.getByText('New relationship: “A” supports “B”')).toBeTruthy();
    expect(textOf(document.body)).not.toContain('secret server words');
    press('Update');
    expect(await screen.findByText(PUBLISH_COPY.updated)).toBeTruthy();
    expect(sent.map(({ body }) => body['digest'])).toStrictEqual([DIGEST, NEXT_DIGEST]);
    expect(sent[0]?.key).not.toBe(sent[1]?.key);
  });

  it('has nothing to update when readers already see this', async () => {
    publication = { ...PUBLICATION, saved: true, published: LIVE };
    preview = { ...PREVIEW, changes: [] };
    await open();
    await openPreview();
    expect(screen.getByText(PREVIEW_COPY.same)).toBeTruthy();
    press('Update');
    expect(sent).toStrictEqual([]);
  });

  it('leaves new steps out until they are chosen, one by one or all together', async () => {
    publication = {
      ...PUBLICATION,
      saved: true,
      publishedBefore: true,
      published: LIVE,
      steps: PUBLICATION.steps.map((s) =>
        s.id === STEP_Q || s.id === STEP_S ? { ...s, setting: null } : s,
      ),
    };
    await open();
    expect(screen.getAllByText(STEPS_COPY.isNew)).toHaveLength(2);
    expect(screen.getByText('Lesson 0 · Journey only 2 · Private 0 · New 2')).toBeTruthy();
    expect(pressed(/^Step 1/, 'Journey only')).toBe(false);
    press(STEPS_COPY.shareNew);
    expect(screen.getByText('Lesson 0 · Journey only 4 · Private 0')).toBeTruthy();
    press('Save');
    expect(await screen.findByText(FORM_COPY.saved)).toBeTruthy();
    expect(sent[0]?.body['journeyStepIds']).toStrictEqual([STEP_Q, STEP_S, STEP_C, STEP_C2]);
  });

  it('names a node an added note mentions that readers will not get', async () => {
    await open();
    const box = screen.getByRole('checkbox', { name: /Include my note/ });
    fireEvent.click(group(/^Step 2/).getByRole('button', { name: 'Private' }));
    expect(textOf(document.body)).not.toContain('This note names');
    fireEvent.click(box);
    expect(textOf(document.body)).toContain(
      "This note names “A commentary”, which you aren't sharing. Readers will see “another node” there.",
    );
    expect(screen.queryByText(STEPS_COPY.quotation)).toBeNull();
  });

  it('asks for a title, and for something to share, before it previews', async () => {
    await open();
    const title = screen.getByRole<HTMLInputElement>('textbox', { name: 'Title for readers' });
    fireEvent.change(title, { target: { value: '  ' } });
    press('Preview as a reader');
    expect(screen.getByText(FORM_COPY.titleRequired)).toBeTruthy();
    expect(document.activeElement).toBe(title);
    fireEvent.change(title, { target: { value: 'For readers' } });
    for (const name of [/^Step 1/, /^Step 2/, /^Step 3/]) {
      fireEvent.click(group(name).getByRole('button', { name: 'Private' }));
    }
    press('Preview as a reader');
    expect(textOf(screen.getByRole('alert'))).toBe(FORM_COPY.nothingShared);
    expect(sent).toStrictEqual([]);
  });

  it('says so when the choices changed in another tab, and loads them', async () => {
    await open();
    answer = () => problem(409, 'REVISION_CONFLICT');
    press('Save');
    const alert = await screen.findByRole('alert');
    expect(textOf(alert)).toContain(FORM_COPY.conflict);
    publication = { ...PUBLICATION, saved: true, revision: 4, title: 'From the other tab' };
    fireEvent.click(within(alert).getByRole('button', { name: 'Reload' }));
    expect(await screen.findByDisplayValue('From the other tab')).toBeTruthy();
  });

  it('retries a save whose answer was lost with the same key', async () => {
    await open();
    answer = (_method, n) => (n === 1 ? Promise.reject(new TypeError('network')) : ok());
    press('Save');
    const alert = await screen.findByRole('alert');
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText(FORM_COPY.saved)).toBeTruthy();
    expect(sent[1]).toStrictEqual(sent[0]);
  });

  it('unpublishes only when asked twice, and keeps choices not saved yet', async () => {
    publication = { ...PUBLICATION, saved: true, revision: 3, published: LIVE };
    await open();
    fireEvent.click(group(/^Step 1/).getByRole('button', { name: 'Private' }));
    press('Unpublish…');
    const dialog = screen.getByRole('dialog', { name: 'Unpublish this study?' });
    expect(sent).toStrictEqual([]);
    answer = () => ok({ revision: 4, published: null });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Unpublish' }));
      await Promise.resolve();
    });
    expect(await screen.findByText(PUBLISH_COPY.unpublished)).toBeTruthy();
    expect(sent.map(({ method, body }) => [method, body])).toStrictEqual([
      ['DELETE', { expectedRevision: 3 }],
    ]);
    expect(screen.queryByRole('heading', { name: 'Published' })).toBeNull();
    expect(pressed(/^Step 1/, 'Private')).toBe(true);
    press('Save');
    await waitFor(() => expect(sent[1]?.body['expectedRevision']).toBe(4));
  });

  it('unpublishes though another tab changed the choices, and never writes over those', async () => {
    publication = { ...PUBLICATION, saved: true, revision: 3, published: LIVE };
    await open();
    fireEvent.click(group(/^Step 1/).getByRole('button', { name: 'Private' }));
    publication = { ...publication, revision: 5, title: 'From the other tab' };
    answer = (method, n) =>
      n === 2 ? ok({ revision: 6, published: null }) : problem(409, 'REVISION_CONFLICT');
    press('Unpublish…');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Unpublish' }));
    expect(await screen.findByText(PUBLISH_COPY.unpublished)).toBeTruthy();
    expect(sent.map(({ method, body }) => [method, body['expectedRevision']])).toStrictEqual([
      ['DELETE', 3],
      ['DELETE', 5],
    ]);
    press('Save');
    expect(textOf(await screen.findByRole('alert'))).toContain(FORM_COPY.conflict);
    expect(sent[2]?.body['expectedRevision']).toBe(3);
  });

  it('says it is unpublished when another tab already did that', async () => {
    publication = { ...PUBLICATION, saved: true, revision: 3, published: LIVE };
    await open();
    publication = { ...publication, revision: 4, published: null };
    answer = () => problem(422, 'PUBLICATION_NOT_PUBLISHED');
    press('Unpublish…');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Unpublish' }));
    expect(await screen.findByText(PUBLISH_COPY.unpublished)).toBeTruthy();
    expect(sent).toHaveLength(1);
  });

  it('keeps a choice made while saving, and does not preview without it', async () => {
    await open();
    let finish: (response: Response) => void = () => undefined;
    answer = () => new Promise((resolve) => (finish = resolve));
    press('Preview as a reader');
    await waitFor(() => expect(sent).toHaveLength(1));
    fireEvent.click(group(/^Step 1/).getByRole('button', { name: 'Private' }));
    await act(async () => {
      finish(ok());
      await Promise.resolve();
    });
    expect(await screen.findByText(FORM_COPY.changedSince)).toBeTruthy();
    expect(pressed(/^Step 1/, 'Private')).toBe(true);
    answer = () => ok({ revision: 3 });
    await openPreview();
    expect(sent[1]?.body).toMatchObject({ expectedRevision: 2, privateNodeIds: [Q] });
  });

  it('copies the link', async () => {
    publication = { ...PUBLICATION, saved: true, published: LIVE };
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', Object.assign(navigator, { clipboard: { writeText } }));
    await open();
    press('Copy link');
    expect(await screen.findByText('Link copied.')).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(`http://localhost:3000/p/${PUBLIC_ID}`);
  });

  it('offers nothing for a study in the trash', async () => {
    lifecycle = 'trashed';
    renderWithQuery(<PublishPage />);
    expect(await screen.findByText(PUBLISH_COPY.trashed)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Preview as a reader' })).toBeNull();
  });
});

describe('the lesson on the publish screen', () => {
  const lessonRows = () =>
    within(screen.getByRole('list', { name: 'Lesson steps' }))
      .getAllByRole('listitem')
      .map((row) => textOf(row).match(/Step (\d+) in your study/)?.[1]);
  const choose = (name: RegExp, setting: string) =>
    fireEvent.click(group(name).getByRole('button', { name: setting }));
  const words = (name: string | RegExp) =>
    screen.getByRole<HTMLTextAreaElement>('textbox', { name });
  const type = (name: string | RegExp, value: string) =>
    fireEvent.change(words(name), { target: { value } });

  it('says an introduction goes nowhere without a lesson, and starts one with its first step', async () => {
    const { container } = await open();
    expect(screen.getByText(LESSON_COPY.none)).toBeTruthy();
    expect(screen.getByText(STEPS_COPY.noLesson)).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Lesson steps' })).toBeNull();
    choose(/^Step 4/, 'Lesson');
    choose(/^Step 1/, 'Lesson');
    expect(screen.queryByText(LESSON_COPY.none)).toBeNull();
    expect(screen.getByText(STEPS_COPY.settings)).toBeTruthy();
    expect(screen.getByText('Lesson 2 · Journey only 2 · Private 0')).toBeTruthy();
    // In the study's order, whichever was chosen first.
    expect(lessonRows()).toStrictEqual(['1', '4']);
    await expectNoA11yViolations(container);
  });

  it('sends the lesson in its order with its words', async () => {
    await open();
    for (const name of [/^Step 1/, /^Step 2/, /^Step 3/]) choose(name, 'Lesson');
    press('Move up: step 3, A guide');
    type(/^Why this matters .*: step 3, A guide$/, 'Start from the end.');
    type('Introduction (optional)', 'Where this goes.');
    type('Closing words (optional)', 'What to take away.');
    press('Save');
    expect(await screen.findByText(FORM_COPY.saved)).toBeTruthy();
    expect(sent[0]?.body).toMatchObject({
      introduction: 'Where this goes.',
      closingWords: 'What to take away.',
      journeyStepIds: [STEP_C2],
      lesson: [
        { stepId: STEP_Q, why: '' },
        { stepId: STEP_C, why: 'Start from the end.' },
        { stepId: STEP_S, why: '' },
      ],
    });
  });

  it('moves a step with buttons that keep the keyboard, say where it went and stop at the ends', async () => {
    await open();
    for (const name of [/^Step 1/, /^Step 2/, /^Step 3/]) choose(name, 'Lesson');
    const down = () =>
      screen.getByRole('button', { name: 'Move down: step 1, What is conscience?' });
    down().focus();
    fireEvent.click(down());
    expect(lessonRows()).toStrictEqual(['2', '1', '3']);
    expect(document.activeElement).toBe(down());
    expect(screen.getByText('Step 1, What is conscience?: now 2 of 3 in the lesson.')).toBeTruthy();
    fireEvent.click(down());
    expect(lessonRows()).toStrictEqual(['2', '3', '1']);
    expect(down().getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(down());
    expect(lessonRows()).toStrictEqual(['2', '3', '1']);
    expect(document.activeElement).toBe(down());
  });

  it('moves a step by dragging, to the side of the row it is dropped on', async () => {
    await open();
    for (const name of [/^Step 1/, /^Step 2/, /^Step 3/]) choose(name, 'Lesson');
    const rows = () =>
      within(screen.getByRole('list', { name: 'Lesson steps' })).getAllByRole('listitem');
    const dataTransfer = { setData: vi.fn(), setDragImage: vi.fn(), effectAllowed: '' };
    const drag = (from: number, onto: number, clientY: number) => {
      const target = rows()[onto] as HTMLElement;
      target.getBoundingClientRect = () => ({ top: 0, height: 100 }) as DOMRect;
      fireEvent.dragStart(within(rows()[from] as HTMLElement).getByTitle('Drag to move'), {
        dataTransfer,
      });
      const event = new MouseEvent('dragover', { bubbles: true, cancelable: true, clientY });
      fireEvent(target, event);
      fireEvent.drop(target);
    };
    drag(0, 2, 90);
    expect(lessonRows()).toStrictEqual(['2', '3', '1']);
    drag(2, 0, 10);
    expect(lessonRows()).toStrictEqual(['1', '2', '3']);
    drag(0, 1, 10);
    expect(lessonRows()).toStrictEqual(['1', '2', '3']);
    // Nothing of the study is handed to whatever else it could be dropped on.
    expect(dataTransfer.setData.mock.calls[0]).toStrictEqual(['application/x-lesson-step', '1']);
  });

  it('points out a step that comes before one it is linked to, and lets it be', async () => {
    publication = { ...PUBLICATION, links: [{ from: S, to: Q }] };
    await open();
    choose(/^Step 1/, 'Lesson');
    choose(/^Step 2/, 'Lesson');
    expect(textOf(document.body)).not.toContain('which came first in your study');
    press('Move down: step 1, What is conscience?');
    expect(screen.getByText('Linked to step 1, which came first in your study.')).toBeTruthy();
    // It shows on the other row, so a screen reader is told where.
    expect(
      screen.getByText(/Step 2 is linked to step 1, which came first in your study\.$/),
    ).toBeTruthy();
    await openPreview();
    expect(sent[0]?.body['lesson']).toStrictEqual([
      { stepId: STEP_S, why: '' },
      { stepId: STEP_Q, why: '' },
    ]);
  });
});
