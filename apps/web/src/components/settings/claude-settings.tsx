'use client';

import type { ConnectClaudeResponse } from '@bible-artisan/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import {
  CLAUDE_QUERY_KEY,
  connectClaude,
  disconnectClaude,
  fetchClaudeConnection,
} from '@/lib/claude';
import { formatNodeTime } from '@/lib/nodes';

export const CLAUDE_COPY = {
  purpose:
    'Talk a passage through with Claude and watch your study draw itself. Claude adds passages, questions, thoughts and links as you go, and starts a new study when you ask for one. It never adds a conclusion, and never changes or removes anything. Delete what you don’t want.',
  reads:
    'Claude can read all your studies: their passages, questions, notes, conclusions and history. Studies with AI turned off stay closed to it. What it reads goes to your own Claude account, under the terms you have there.',
  off: 'Not connected.',
  failed: "Couldn't do that. Try again.",
  disconnected: 'Claude is disconnected. Its key no longer works.',
  ends: 'A new key replaces the one you have now. Signing your other devices out, or changing your password, disconnects Claude too.',
  once: 'Run this once in a terminal, then start a new Claude Code session. The key in it is shown only now, and works like a password for your studies.',
} as const;

/** The one line that adds this server to Claude Code, for every folder it is used in. */
const commandFor = ({ url, key }: ConnectClaudeResponse) =>
  `claude mcp add --scope user --transport http bible-artisan ${url} --header "Authorization: Bearer ${key}"`;

/** Connects the user's own Claude to their studies (ADR 0003), and takes the connection away. */
export function ClaudeSettings() {
  const queryClient = useQueryClient();
  const connection = useQuery({ queryKey: CLAUDE_QUERY_KEY, queryFn: fetchClaudeConnection });
  const [notice, setNotice] = useState('');
  const [command, setCommand] = useState<string | null>(null);
  const status = useRef<HTMLParagraphElement>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: CLAUDE_QUERY_KEY });

  const connect = useMutation({
    mutationFn: connectClaude,
    onSuccess: (made) => {
      setNotice('');
      setCommand(commandFor(made));
      void refresh();
    },
    onError: () => setNotice(CLAUDE_COPY.failed),
    // The key is kept on this page only for as long as it is shown.
    gcTime: 0,
  });
  const disconnect = useMutation({
    mutationFn: disconnectClaude,
    onSuccess: async () => {
      setCommand(null);
      await refresh();
      setNotice(CLAUDE_COPY.disconnected);
      status.current?.focus();
    },
    onError: () => setNotice(CLAUDE_COPY.failed),
  });
  const busy = connect.isPending || disconnect.isPending;
  const state = connection.data;
  return (
    <section aria-labelledby="claude-settings-heading" className="settings-section">
      <h2 id="claude-settings-heading">Claude</h2>
      <p>{CLAUDE_COPY.purpose}</p>
      <p>{CLAUDE_COPY.reads}</p>
      {connection.isPending ? <p>Loading the connection…</p> : null}
      {connection.isError && !state ? (
        <div role="alert" className="flex flex-col gap-2">
          <p>We couldn&apos;t load the connection.</p>
          <button
            type="button"
            onClick={() => void connection.refetch()}
            className="btn btn-sm self-start"
          >
            Try again
          </button>
        </div>
      ) : null}
      {state ? (
        <>
          <p>
            <strong>
              {state.connectedAt
                ? `Connected ${formatNodeTime(state.connectedAt)}.`
                : CLAUDE_COPY.off}
            </strong>{' '}
            {state.connectedAt
              ? state.lastUsedAt
                ? `Last used ${formatNodeTime(state.lastUsedAt)}.`
                : 'Not used yet.'
              : null}
          </p>
          {command ? <Command text={command} /> : null}
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              aria-disabled={busy ? true : undefined}
              onClick={() => {
                if (!busy) connect.mutate();
              }}
              className="btn btn-sm"
            >
              {state.connected ? 'Get a new key' : 'Connect Claude'}
            </button>
            {state.connected ? (
              <button
                type="button"
                aria-disabled={busy ? true : undefined}
                onClick={() => {
                  if (!busy) disconnect.mutate();
                }}
                className="btn btn-sm"
              >
                Disconnect
              </button>
            ) : null}
          </div>
          {state.connected ? <p className="text-sm text-muted">{CLAUDE_COPY.ends}</p> : null}
        </>
      ) : null}
      <p ref={status} role="status" tabIndex={-1} className="empty:sr-only">
        {notice}
      </p>
    </section>
  );
}

/** Shown once: the server keeps only a hash of the key. */
function Command({ text }: { text: string }) {
  const [copied, setCopied] = useState('');
  const intro = useRef<HTMLParagraphElement>(null);
  useEffect(() => intro.current?.focus(), [text]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied('Copied.');
    } catch {
      setCopied("Couldn't copy it. Select it instead.");
    }
  }
  return (
    <div className="flex flex-col gap-3">
      <p ref={intro} tabIndex={-1}>
        {CLAUDE_COPY.once}
      </p>
      <code className="panel block px-3 py-2 text-sm break-all">{text}</code>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => void copy()} className="btn btn-primary btn-sm">
          Copy command
        </button>
        <span role="status" className="text-sm text-muted">
          {copied}
        </span>
      </div>
    </div>
  );
}
