import type { PublishedStudy } from '@bible-artisan/contracts';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { expectNoA11yViolations } from '@/test/axe';
import { PUBLISHED, PUBLISHED_WITH_LESSON } from '@/test/published-fixtures';
import { jsonResponse, renderWithQuery, textOf } from '@/test/render';
import { PublicStudyPage } from './public-study-page';

const PUBLIC_ID = 'AbCdEfGhIjKlMnOpQrStUv';
let search = '';
let publicId = PUBLIC_ID;
vi.mock('next/navigation', () => ({
  useParams: () => ({ publicId }),
  useSearchParams: () => new URLSearchParams(search),
}));

let replies: (() => Promise<Response>)[];
const fetchMock = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>();

const NOT_FOUND = () =>
  Promise.resolve(
    jsonResponse(404, {
      code: 'NOT_FOUND',
      message: 'Not found',
      retryable: false,
      correlationId: 'c',
    }),
  );
const serve = (study: PublishedStudy) => () => Promise.resolve(jsonResponse(200, study));

beforeEach(() => {
  search = '';
  publicId = PUBLIC_ID;
  replies = [serve(PUBLISHED)];
  fetchMock.mockReset();
  fetchMock.mockImplementation(() => {
    const next = replies.length > 1 ? replies.shift() : replies[0];
    return (next as () => Promise<Response>)();
  });
  vi.stubGlobal('fetch', fetchMock);
  window.history.replaceState(null, '', `/p/${PUBLIC_ID}`);
});

const stepCard = () => screen.findByRole('region', { name: 'Current step' });
const scene = () => screen.getByRole('group', { name: 'The scene so far' });
const outline = () => within(screen.getByRole('navigation', { name: 'All steps' }));
const next = () => screen.getByRole('button', { name: 'Next step' });
const back = () => screen.getByRole('button', { name: 'Back to the previous step' });

describe('PublicStudyPage', () => {
  it('asks the public route as a stranger and opens on the first step', async () => {
    const { container } = renderWithQuery(<PublicStudyPage />);
    const card = await stepCard();
    expect(fetchMock.mock.calls).toHaveLength(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toMatch(new RegExp(`/v1/public/studies/${PUBLIC_ID}$`));
    expect(init).toStrictEqual({
      credentials: 'omit',
      headers: { 'content-type': 'application/json' },
    });
    expect(textOf(screen.getByRole('heading', { level: 1 }))).toContain('What is conscience?');
    expect(screen.getByText('By A. Reader')).toBeTruthy();
    expect(textOf(within(card).getByRole('heading', { level: 2 }))).toContain(
      'What is conscience?',
    );
    expect(within(card).getByText('I first asked this in spring.')).toBeTruthy();
    expect(document.title).toBe('What is conscience? · Bible Artisan');
    await expectNoA11yViolations(container);
  });

  it('shows only the steps so far in the scene, and says each step', async () => {
    renderWithQuery(<PublicStudyPage />);
    const card = await stepCard();
    expect(textOf(scene())).toContain('What is conscience?');
    expect(textOf(scene())).not.toContain('Romans 2:15-16');

    fireEvent.click(next());
    expect(textOf(scene())).toContain('Romans 2:15-16');
    expect(textOf(scene())).not.toContain('A guide');
    expect(textOf(within(card).getByRole('status'))).toContain(
      'Step 2 of 4: Scripture, Romans 2:15-16',
    );
    expect(window.location.search).toBe('?step=2&view=journey');
  });

  it('shows a passage in full with its translation, and what AI added', async () => {
    search = 'step=2';
    renderWithQuery(<PublicStudyPage />);
    const card = await stepCard();
    expect(within(card).getByText(/made-up verse fifteen/)).toBeTruthy();
    expect(within(card).getByText(/made-up verse sixteen/)).toBeTruthy();
    expect(within(card).getByText('World English Bible')).toBeTruthy();
    expect(within(card).getByText('Public domain.')).toBeTruthy();
    expect(within(card).getByText('From AI')).toBeTruthy();
    expect(textOf(card)).toContain(
      'Scripture: Romans 2:15-16 answers Question: What is conscience? (From AI)It names it.',
    );
    await waitFor(() => expect(textOf(scene())).toContain('From AI'));
  });

  it('names the translation once when its notice already names it', async () => {
    search = 'step=2';
    const notice = 'World English Bible (WEB), public domain.';
    replies = [
      serve({
        ...PUBLISHED,
        nodes: PUBLISHED.nodes.map((node) =>
          node.type === 'scripture'
            ? { ...node, edition: { ...node.edition, attribution: notice } }
            : node,
        ),
      }),
    ];
    renderWithQuery(<PublicStudyPage />);
    const card = await stepCard();
    expect(within(card).getByText(notice)).toBeTruthy();
    expect(textOf(card).split('World English Bible')).toHaveLength(2);
  });

  it("says a conclusion's status and why it changed", async () => {
    search = 'step=4';
    renderWithQuery(<PublicStudyPage />);
    const card = await stepCard();
    expect(textOf(card)).toContain('Supported · Established by the author');
    expect(textOf(card)).toContain('Why it changedPaul says so');
  });

  it('moves with Back and Next, which stop at the ends without losing the keyboard', async () => {
    renderWithQuery(<PublicStudyPage />);
    await stepCard();
    expect(back().getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(back());
    expect(textOf(screen.getByRole('status'))).toContain('Step 1 of 4');
    for (let i = 0; i < 5; i += 1) fireEvent.click(next());
    expect(textOf(screen.getByRole('status'))).toContain('Step 4 of 4');
    expect(next().getAttribute('aria-disabled')).toBe('true');
    expect((next() as HTMLButtonElement).disabled).toBe(false);
  });

  it('moves with the left and right arrows, except where they mean something else', async () => {
    renderWithQuery(
      <>
        <input aria-label="A field" />
        <div role="menu">
          <button type="button" role="menuitem">
            An action
          </button>
        </div>
        <PublicStudyPage />
      </>,
    );
    await stepCard();
    const status = screen.getByRole('status');
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    expect(textOf(status)).toContain('Step 2 of 4');
    fireEvent.keyDown(document.body, { key: 'ArrowLeft' });
    expect(textOf(status)).toContain('Step 1 of 4');
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'A field' }), { key: 'ArrowRight' });
    fireEvent.keyDown(screen.getByRole('menuitem'), { key: 'ArrowRight' });
    fireEvent.keyDown(document.body, { key: 'ArrowRight', altKey: true });
    expect(textOf(status)).toContain('Step 1 of 4');
  });

  it('lists every step and opens any of them, without the scene', async () => {
    renderWithQuery(<PublicStudyPage />);
    const card = await stepCard();
    const steps = outline().getAllByRole('button');
    expect(steps.map(textOf)).toStrictEqual([
      '1What is conscience?Question',
      '2Romans 2:15-16Scripture · From AI',
      '3A guideConclusion',
      '4A witnessConclusion established',
    ]);
    expect(steps[0]?.getAttribute('aria-current')).toBe('step');
    fireEvent.click(steps[2] as HTMLElement);
    expect(textOf(within(card).getByRole('heading', { level: 2 }))).toContain('A guide');
    expect(steps[2]?.getAttribute('aria-current')).toBe('step');
    expect(steps[0]?.hasAttribute('aria-current')).toBe(false);
    expect(document.activeElement).toBe(card);
  });

  it.each([
    ['step=99', 'Step 4 of 4'],
    ['step=abc', 'Step 1 of 4'],
    ['view=lesson&step=2', 'Step 2 of 4'],
  ])('opens ?%s on %s', async (query, expected) => {
    search = query;
    renderWithQuery(<PublicStudyPage />);
    await stepCard();
    expect(textOf(screen.getByRole('status'))).toContain(expected);
  });

  it.each([PUBLIC_ID, 'not%a/link'])(
    'says one thing about a link that opens nothing: %s',
    async (id) => {
      publicId = id;
      replies = [NOT_FOUND];
      renderWithQuery(<PublicStudyPage />);
      expect(textOf(await screen.findByRole('heading', { level: 1 }))).toBe(
        "This study isn't available.",
      );
      expect(screen.queryByRole('button')).toBeNull();
    },
  );

  it('offers Retry when the study could not be loaded', async () => {
    replies = [() => Promise.reject(new TypeError('network')), serve(PUBLISHED)];
    renderWithQuery(<PublicStudyPage />);
    const alert = await screen.findByRole('alert');
    expect(textOf(alert)).toContain("Couldn't load this study.");
    await act(async () => {
      fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
      await Promise.resolve();
    });
    expect(await stepCard()).toBeTruthy();
  });
});

describe('a published lesson', () => {
  const view = (name: string) =>
    within(screen.getByRole('group', { name: 'View' })).getByRole('button', { name });
  const status = () => textOf(screen.getByRole('status'));
  beforeEach(() => {
    replies = [serve(PUBLISHED_WITH_LESSON)];
  });

  it('opens on the lesson, with the author’s words before its first step and after its last', async () => {
    const { container } = renderWithQuery(<PublicStudyPage />);
    const card = await stepCard();
    expect(status()).toContain('Step 1 of 2: Conclusion established, A witness');
    expect(view('Lesson').getAttribute('aria-pressed')).toBe('true');
    expect(textOf(card)).toMatch(/^.*Introduction\s*Where this study goes\..*A witness/);
    expect(textOf(card)).toContain('Why this mattersStart from the end.');
    expect(textOf(card)).not.toContain('What to take away.');
    await expectNoA11yViolations(container);
    fireEvent.click(next());
    expect(textOf(card)).toMatch(/What is conscience\?.*Closing words\s*What to take away\./);
    expect(textOf(card)).not.toContain('Where this study goes.');
    expect(textOf(card)).not.toContain('Why this matters');
  });

  it('switches to the full journey and back without losing the node, and keeps both in the address', async () => {
    renderWithQuery(<PublicStudyPage />);
    const card = await stepCard();
    fireEvent.click(view('Full journey'));
    expect(status()).toContain('Step 4 of 4: Conclusion established, A witness');
    expect(window.location.search).toBe('?step=4&view=journey');
    expect(textOf(card)).not.toContain('Why this matters');
    expect(textOf(card)).not.toContain('What to take away.');
    expect(outline().getAllByRole('button')).toHaveLength(4);
    fireEvent.click(view('Lesson'));
    expect(status()).toContain('Step 1 of 2');
    expect(window.location.search).toBe('?step=1&view=lesson');
  });

  it('opens the view and step an address names', async () => {
    search = 'view=journey&step=2';
    renderWithQuery(<PublicStudyPage />);
    await stepCard();
    expect(status()).toContain('Step 2 of 4: Scripture, Romans 2:15-16');
  });

  it('opens the journey for a step sent before there was a lesson', async () => {
    replies = [serve(PUBLISHED), serve(PUBLISHED_WITH_LESSON)];
    const { unmount } = renderWithQuery(<PublicStudyPage />);
    await stepCard();
    fireEvent.click(next());
    search = window.location.search;
    unmount();
    renderWithQuery(<PublicStudyPage />);
    await stepCard();
    expect(status()).toContain('Step 2 of 4: Scripture, Romans 2:15-16');
  });

  it('offers no switch when there is only the journey', async () => {
    replies = [serve(PUBLISHED)];
    renderWithQuery(<PublicStudyPage />);
    await stepCard();
    expect(screen.queryByRole('group', { name: 'View' })).toBeNull();
  });
});
