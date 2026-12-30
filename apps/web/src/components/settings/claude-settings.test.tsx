import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { expectNoA11yViolations } from '@/test/axe';
import { jsonResponse, renderWithQuery } from '@/test/render';
import { CLAUDE_COPY, ClaudeSettings } from './claude-settings';

const T = '2026-12-30T09:00:00.000Z';
let connectedAt: string | null;
let sent: string[];

beforeEach(() => {
  connectedAt = null;
  sent = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (method !== 'GET') sent.push(`${method} ${input.replace(/^.*\/v1/, '')}`);
      if (method === 'POST') {
        connectedAt = T;
        return Promise.resolve(
          jsonResponse(200, {
            key: 'ba_claude_secret',
            url: 'http://localhost:4000/v1/mcp',
            connectedAt: T,
          }),
        );
      }
      if (method === 'DELETE') {
        connectedAt = null;
        return Promise.resolve(jsonResponse(204, null));
      }
      return Promise.resolve(
        jsonResponse(200, { connected: connectedAt !== null, connectedAt, lastUsedAt: null }),
      );
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it('shows the command with its key once, says what Claude reads, and disconnects', async () => {
  const { container } = renderWithQuery(<ClaudeSettings />);
  expect(screen.getByText(CLAUDE_COPY.reads)).toBeTruthy();
  fireEvent.click(await screen.findByRole('button', { name: 'Connect Claude' }));

  const command =
    'claude mcp add --scope user --transport http bible-artisan http://localhost:4000/v1/mcp --header "Authorization: Bearer ba_claude_secret"';
  expect(await screen.findByText(command)).toBeTruthy();
  await waitFor(() => expect(document.activeElement?.textContent).toBe(CLAUDE_COPY.once));
  await expectNoA11yViolations(container);
  const writeText = vi.fn(() => Promise.resolve());
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
  fireEvent.click(screen.getByRole('button', { name: 'Copy command' }));
  expect(await screen.findByText('Copied.')).toBeTruthy();
  expect(writeText).toHaveBeenCalledWith(command);

  fireEvent.click(await screen.findByRole('button', { name: 'Disconnect' }));
  expect(await screen.findByText(CLAUDE_COPY.disconnected)).toBeTruthy();
  expect(screen.queryByText(command)).toBeNull();
  expect(screen.getByRole('button', { name: 'Connect Claude' })).toBeTruthy();
  expect(sent).toStrictEqual(['POST /me/claude', 'DELETE /me/claude']);
});
