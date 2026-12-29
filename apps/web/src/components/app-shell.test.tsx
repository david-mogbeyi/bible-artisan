import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearLocalAccountData } from '@/lib/exports';
import { resetSaveStatus, trackWrite } from '@/lib/save-status';
import { useShowItem } from '@/lib/show-item';
import { expectNoA11yViolations } from '@/test/axe';
import { GRAPH, Q, STUDY, STUDY_ID } from '@/test/graph-fixtures';
import { jsonResponse, renderWithQuery } from '@/test/render';
import { AppShell } from './app-shell';

let pathname: string;
vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
  useRouter: () => ({ replace: vi.fn() }),
}));

const ME = {
  id: '0b7c0a8e-5d7b-4c1e-9a3f-2f7e1c9d4b60',
  email: 'reader@example.test',
  displayName: null,
  timezone: 'UTC',
};

function stubWidth(wide: boolean) {
  vi.stubGlobal('matchMedia', () => ({
    matches: wide,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
}

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  window.localStorage.clear();
  pathname = `/studies/${STUDY_ID}`;
  fetchMock = vi.fn((input: string) => {
    if (input.endsWith('/graph')) return Promise.resolve(jsonResponse(200, GRAPH));
    const item = {
      id: STUDY.id,
      title: STUDY.title,
      lifecycle: STUDY.lifecycle,
      pinned: false,
      startingReference: null,
      tags: [],
      matchedInNotes: false,
      lastActivityAt: STUDY.createdAt,
      createdAt: STUDY.createdAt,
      purgeAt: null,
    };
    return Promise.resolve(jsonResponse(200, { items: [item], nextCursor: null }));
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  act(() => resetSaveStatus());
  vi.unstubAllGlobals();
});

const shell = () =>
  renderWithQuery(
    <AppShell me={ME}>
      <main>
        <h1>Page</h1>
      </main>
    </AppShell>,
  );

describe('AppShell', () => {
  it("lists the studies on a wide screen, with the open one's questions under it", async () => {
    stubWidth(true);
    shell();
    const side = screen.getByRole('complementary', { name: 'My studies' });
    const link = await within(side).findByRole('link', { name: 'Conscience' });
    expect([link.getAttribute('href'), link.getAttribute('aria-current')]).toStrictEqual([
      `/studies/${STUDY_ID}`,
      'page',
    ]);
    const questions = await within(side).findByRole('list', { name: 'Questions' });
    expect(within(questions).getByRole('link').getAttribute('href')).toBe(
      `/studies/${STUDY_ID}?node=${Q}`,
    );
    await expectNoA11yViolations(document.body);
  });

  it('shows a question on the open study each time it is asked for, without following the link', async () => {
    stubWidth(true);
    const show = vi.fn();
    const Page = () => {
      useShowItem(STUDY_ID, show);
      return null;
    };
    renderWithQuery(
      <AppShell me={ME}>
        <Page />
      </AppShell>,
    );
    const questions = await screen.findByRole('list', { name: 'Questions' });
    const link = within(questions).getByRole('link');
    expect([fireEvent.click(link), fireEvent.click(link)]).toStrictEqual([false, false]);
    expect(show.mock.calls).toStrictEqual([[Q], [Q]]);
    // A new tab is still the browser's to open.
    link.addEventListener('click', (event) => event.preventDefault(), { once: true });
    fireEvent.click(link, { metaKey: true });
    expect(show).toHaveBeenCalledTimes(2);
  });

  it('collapses to the places and back, and is the same the next time, also after signing out', async () => {
    stubWidth(true);
    const view = shell();
    const studies = () => screen.queryByRole('complementary', { name: 'My studies' });
    const toggle = () => screen.getByRole('button', { name: 'Sidebar' });
    const state = () => [toggle().getAttribute('aria-expanded'), studies() !== null];
    expect(state()).toStrictEqual(['true', true]);
    toggle().focus();
    fireEvent.click(toggle());
    expect(state()).toStrictEqual(['false', false]);
    expect(document.activeElement).toBe(toggle());
    const main = within(screen.getByRole('navigation', { name: 'Main' }));
    expect(main.getAllByRole('link').map((link) => link.textContent)).toStrictEqual([
      'Home',
      'Studies',
      'Bible',
      'Settings',
    ]);
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
    await expectNoA11yViolations(document.body);

    view.unmount();
    await clearLocalAccountData();
    shell();
    expect(state()).toStrictEqual(['false', false]);
    fireEvent.click(toggle());
    expect(state()).toStrictEqual(['true', true]);
  });

  it('has nothing to collapse where there is only room for the places', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(min-width: 900px)',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    shell();
    expect(screen.getByRole('link', { name: 'Find a verse or a word' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Sidebar' })).toBeNull();
  });

  it('asks for no list where there is no room for it, and keeps the places behind Menu', () => {
    stubWidth(false);
    pathname = '/studies';
    const view = shell();
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    const menu = screen.getByRole('button', { name: 'Menu' });
    expect(menu.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(menu);
    expect(menu.getAttribute('aria-expanded')).toBe('true');
    const nav = screen.getByRole('navigation', { name: 'Menu' });
    expect(within(nav).getByRole('link', { name: 'Studies' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(within(nav).getByRole('link', { name: 'New study' })).toBeTruthy();
    expect(within(nav).getByRole('button', { name: 'Sign out' })).toBeTruthy();
    // Going somewhere closes it.
    pathname = '/settings';
    view.rerender(
      <QueryClientProvider client={view.queryClient}>
        <AppShell me={ME}>
          <main />
        </AppShell>
      </QueryClientProvider>,
    );
    expect(screen.queryByRole('navigation', { name: 'Menu' })).toBeNull();
  });

  it('closes the menu on Escape, back to Menu, and once the keyboard is in the page', () => {
    stubWidth(false);
    shell();
    const menu = screen.getByRole('button', { name: 'Menu' });
    const nav = () => screen.queryByRole('navigation', { name: 'Menu' });
    fireEvent.click(menu);
    expect(within(nav()!).getByText(ME.email)).toBeTruthy();
    fireEvent.keyDown(within(nav()!).getByRole('link', { name: 'Home' }), { key: 'Escape' });
    expect(nav()).toBeNull();
    expect(document.activeElement).toBe(menu);
    fireEvent.click(menu);
    const page = document.getElementById('main')!;
    // A click leaves it, so that the page does not move from under the pointer.
    act(() => page.focus());
    fireEvent.click(page);
    expect(nav()).toBeTruthy();
    fireEvent.keyUp(page, { key: 'Tab' });
    expect(nav()).toBeNull();
  });

  it('keeps every place in one list, and marks Studies as where an open study is', () => {
    stubWidth(false);
    shell();
    const main = within(screen.getByRole('navigation', { name: 'Main' }));
    expect(
      main
        .getAllByRole('link')
        .map((link) => [
          link.textContent,
          link.getAttribute('href'),
          link.getAttribute('aria-current'),
        ]),
    ).toStrictEqual([
      ['Home', '/', null],
      ['Studies', '/studies', 'true'],
      ['Bible', '/bible', null],
      ['Settings', '/settings', null],
    ]);
  });

  it('says Saved only after the server confirmed, and says when it did not', () => {
    stubWidth(false);
    shell();
    expect(screen.queryByText('Saved')).toBeNull();
    let done!: (ok: boolean) => void;
    act(() => {
      done = trackWrite('PATCH', `/studies/${STUDY_ID}`);
    });
    expect(screen.getByText('Saving…')).toBeTruthy();
    act(() => done(false));
    expect(screen.getByText('Not saved')).toBeTruthy();
    act(() => trackWrite('PATCH', `/studies/${STUDY_ID}`)(true));
    expect(screen.getByText('Saved')).toBeTruthy();
  });
});
