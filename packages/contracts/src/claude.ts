import { z } from 'zod';

/**
 * The user's own Claude (ADR 0003). While they talk a passage through, it adds the points to their
 * study over MCP: passages, questions, thoughts and the links between them. Conclusions are never
 * added: only the user concludes.
 */

/** What Claude may add as a node. A conclusion is the user's alone. */
export const CLAUDE_NODE_TYPES = ['scripture', 'question', 'thought'] as const;
export type ClaudeNodeType = (typeof CLAUDE_NODE_TYPES)[number];

/** Why Claude added something, in one or two sentences. */
export const MAX_CLAUDE_REASON_LENGTH = 600;

/** `GET /v1/me/claude`: whether a chat with Claude may read and add to this account's studies. */
export const claudeConnectionSchema = z.object({
  connected: z.boolean(),
  connectedAt: z.iso.datetime().nullable(),
  lastUsedAt: z.iso.datetime().nullable(),
});
export type ClaudeConnection = z.infer<typeof claudeConnectionSchema>;

/** `POST /v1/me/claude`: a new key, shown this once. It replaces the one before it. */
export const connectClaudeResponseSchema = z.object({
  key: z.string(),
  /** Where Claude reaches this server (MCP over HTTP). */
  url: z.url(),
  connectedAt: z.iso.datetime(),
});
export type ConnectClaudeResponse = z.infer<typeof connectClaudeResponseSchema>;
