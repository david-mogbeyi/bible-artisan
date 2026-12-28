import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ME_QUERY_KEY } from '@/lib/auth';
import { setTimeZone } from '@/lib/dates';
import { jsonResponse, renderWithQuery } from '@/test/render';
import { PREFERENCES_CHANGED_ELSEWHERE, PreferenceSettings } from './preference-settings';

const EDITION = '1b7c0a8e-5d7b-4c1e-9a3f-2f7e1c9d4b61';
const TRANSLATIONS = {
  translations: [
    {
      id: EDITION,
      abbreviation: 'WEB',
      name: 'World English Bible',
      language: 'en',
      code: 'web',
      attribution: 'Public domain',
      noticeUrl: null,
      books: [],
    },
  ],
};
const ME = { id: EDITION, email: 'reader@example.test', displayName: null, timezone: null };
const DEFAULTS = {
  displayName: null,
  timezone: null,
  readingSize: 'standard',
  defaultEditionId: null,
  signInEmails: true,
  reminderEmails: false,
  emailsAvailable: false,
  revision: 1,
};
const CHOSEN = {
  displayName: 'Ada',
  timezone: 'Africa/Lagos',
  readingSize: 'large',
  defaultEditionId: EDITION,
  signInEmails: true,
  reminderEmails: false,
};

let reads: Response[];
let writes: (Response | Error)[];
let sent: { body: unknown; key: string | undefined }[];

beforeEach(() => {
  reads = [jsonResponse(200, DEFAULTS)];
  writes = [];
  sent = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string, init?: RequestInit) => {
      if (input.endsWith('/bible/translations')) {
        return Promise.resolve(jsonResponse(200, TRANSLATIONS));
      }
      if (init?.method === 'PUT') {
        const headers = init.headers as Record<string, string>;
        sent.push({ body: JSON.parse(init.body as string), key: headers['Idempotency-Key'] });
      }
      const next = (init?.method === 'PUT' ? writes : reads).shift();
      if (!next) throw new Error(`unexpected ${input}`);
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  setTimeZone(null);
  delete document.documentElement.dataset.readingSize;
});

const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const type = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save preferences' }));
const noticed = (text: string) =>
  waitFor(() => expect(screen.getByRole('status').textContent).toBe(text));

async function open() {
  const rendered = renderWithQuery(<PreferenceSettings />);
  rendered.queryClient.setQueryData(ME_QUERY_KEY, ME);
  await screen.findByRole('option', { name: 'World English Bible' });
  return rendered;
}
function choose() {
  type('Name', ' Ada ');
  type('Time zone', 'Africa/Lagos');
  type('Bible translation', EDITION);
  fireEvent.click(field('Large'));
}

describe('Preferences', () => {
  it('shows what is saved, and saves what the user chooses', async () => {
    writes = [jsonResponse(200, { ...CHOSEN, emailsAvailable: false, revision: 2 })];
    const { queryClient } = await open();
    expect([field('Name').value, field('Time zone').value]).toStrictEqual(['', '']);
    expect([field('Bible translation').value, field('Standard').checked]).toStrictEqual(['', true]);

    choose();
    save();
    await noticed('Your preferences are saved.');
    expect(sent).toStrictEqual([
      { body: { expectedRevision: 1, ...CHOSEN }, key: expect.any(String) },
    ]);
    expect(document.documentElement.dataset.readingSize).toBe('large');
    expect(queryClient.getQueryData(ME_QUERY_KEY)).toStrictEqual({
      ...ME,
      displayName: 'Ada',
      timezone: 'Africa/Lagos',
    });
    expect(field('Name').value).toBe('Ada');
  });

  it('shows the size on a sample before it is saved, and leaves the page as it is', async () => {
    await open();
    fireEvent.click(field('Extra large'));
    const sample = screen.getByText('Scripture will look like this.');
    expect(sample.dataset.readingSize).toBe('extra_large');
    expect(document.documentElement.dataset.readingSize).toBe('standard');
  });

  it('says what is wrong with a name without sending it', async () => {
    await open();
    type('Name', 'a'.repeat(81));
    save();
    expect(screen.getByRole('alert').textContent).toBe('Use a name of at most 80 characters.');
    expect(field('Name').getAttribute('aria-invalid')).toBe('true');
    expect(sent).toStrictEqual([]);
  });

  it('keeps the choices when saving fails, and tries again with the same key', async () => {
    writes = [
      new TypeError('offline'),
      jsonResponse(200, { ...CHOSEN, emailsAvailable: false, revision: 2 }),
    ];
    await open();
    choose();
    save();
    expect((await screen.findByRole('alert')).textContent).toContain(
      "Couldn't save your preferences.",
    );
    expect(field('Name').value).toBe(' Ada ');
    save();
    await noticed('Your preferences are saved.');
    expect(sent[1]).toStrictEqual(sent[0]);
  });

  it('shows the latest when they were changed on another device', async () => {
    writes = [
      jsonResponse(409, {
        code: 'REVISION_CONFLICT',
        message: 'x',
        retryable: false,
        correlationId: 'c',
        currentRevision: 2,
      }),
    ];
    reads.push(jsonResponse(200, { ...DEFAULTS, displayName: 'Grace', revision: 2 }));
    await open();
    choose();
    save();
    await noticed(PREFERENCES_CHANGED_ELSEWHERE);
    await waitFor(() => expect(field('Name').value).toBe('Grace'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('offers a choice of emails only when the app can send them', async () => {
    await open();
    expect(screen.queryByRole('group', { name: 'Email me' })).toBeNull();
    cleanup();

    reads = [jsonResponse(200, { ...DEFAULTS, emailsAvailable: true })];
    writes = [jsonResponse(200, { ...DEFAULTS, emailsAvailable: true, revision: 2 })];
    await open();
    fireEvent.click(field('When someone signs in on a new device'));
    fireEvent.click(field("Once a week, if I haven't worked on a study"));
    save();
    await noticed('Your preferences are saved.');
    expect(sent[0]?.body).toMatchObject({ signInEmails: false, reminderEmails: true });
  });

  it('offers to try again when they cannot be loaded', async () => {
    reads = [
      jsonResponse(503, { code: 'X', message: 'x', retryable: true, correlationId: 'c' }),
      jsonResponse(200, DEFAULTS),
    ];
    renderWithQuery(<PreferenceSettings />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain("Couldn't load your preferences.");
    fireEvent.click(within(alert).getByRole('button'));
    expect(await screen.findByRole('form', { name: 'Preferences' })).toBeTruthy();
  });
});
