import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectNoA11yViolations } from '@/test/axe';
import { jsonResponse, renderWithQuery } from '@/test/render';
import { PrivacyPage } from './privacy-page';
import { AboutSettings } from './settings/about-settings';

const ABOUT = {
  supportEmail: null as string | null,
  services: [] as string[],
  translations: [
    {
      id: '0b7c0a8e-5d7b-4c1e-9a3f-2f7e1c9d4b60',
      name: 'World English Bible',
      abbreviation: 'WEB',
      attribution: 'World English Bible (WEB), public domain. Published by eBible.org.',
      noticeUrl: 'https://ebible.org/web/',
    },
  ],
};

let answers: Response[];
const fetchMock = vi.fn();
beforeEach(() => {
  answers = [];
  fetchMock.mockReset().mockImplementation(() => Promise.resolve(answers.shift()));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});
/** The words of the part under a heading. */
const part = (title: string) =>
  within(screen.getByRole('heading', { name: title }).parentElement as HTMLElement);

describe('About and privacy', () => {
  it('names each outside service the server uses, and no other', async () => {
    answers = [
      jsonResponse(200, {
        ...ABOUT,
        supportEmail: 'help@example.test',
        services: ['stytch', 'google'],
      }),
    ];
    const { container } = renderWithQuery(<PrivacyPage />);
    await waitFor(() =>
      expect(
        part('Other companies')
          .getAllByRole('listitem')
          .map((item) => item.querySelector('strong')?.textContent),
      ).toStrictEqual(['Stytch', 'Google']),
    );
    expect(part('Help').getByRole('link').getAttribute('href')).toBe('mailto:help@example.test');
    expect(part('The Bible text').getByRole('listitem').textContent).toContain(
      ABOUT.translations[0]?.attribution,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await expectNoA11yViolations(container);
  });

  it('says so when the server uses none and names nobody to write to', async () => {
    answers = [jsonResponse(200, ABOUT)];
    renderWithQuery(<PrivacyPage />);
    expect(await screen.findByText(/sends nothing about you to anyone/)).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Help' })).toBeNull();
  });

  it('never claims there are no services when it could not ask', async () => {
    answers = [jsonResponse(503, {}), jsonResponse(200, ABOUT)];
    renderWithQuery(<PrivacyPage />);
    const [first] = await screen.findAllByRole('alert');
    expect(screen.queryByText(/sends nothing about you/)).toBeNull();
    expect(screen.getByRole('heading', { name: 'What is kept' })).toBeTruthy();
    fireEvent.click(within(first as HTMLElement).getByRole('button'));
    expect(await screen.findByText(/sends nothing about you to anyone/)).toBeTruthy();
  });
});

describe('About and privacy in Settings', () => {
  it('leads to the page, and to the support address when there is one', async () => {
    answers = [jsonResponse(200, { ...ABOUT, supportEmail: 'help@example.test' })];
    renderWithQuery(<AboutSettings />);
    expect(screen.getByRole('link', { name: 'Read about privacy' }).getAttribute('href')).toBe(
      '/privacy',
    );
    const write = await screen.findByRole('link', { name: 'Write to help@example.test' });
    expect(write.getAttribute('href')).toBe('mailto:help@example.test');
  });
});
