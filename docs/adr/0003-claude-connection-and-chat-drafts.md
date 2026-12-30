# ADR 0003: The user's own Claude, and drafts from a chat

- Status: accepted (owner, 2026-12-30)
- PRD: sections 12, 16, 21, 25, 29. AGENTS.md rules 1–4 and 6–9

A user talks a passage through in Claude and wants the study graph to draw itself as they talk.

## Decision

1. **The conversation stays in Claude.** Bible Artisan serves MCP over Streamable HTTP at `/v1/mcp`
   (`modules/mcp`), stateless, in the API process. There is no new service and no chat screen of our
   own. The tools are `list_studies`, `read_study`, `read_passage`, `draft` and `withdraw_drafts`.
2. **Claude drafts; only the user adds.** A draft is an `ai_suggestion` (`chat_nodes`, `chat_links`)
   outside the canonical graph, drawn dashed and labelled "AI suggested". Drafting writes no
   StudyEvent and moves no revision. `POST …/ai/drafts/accept` and `…/dismiss` take a session, never
   Claude's key, and decide a group in one mutation: a revision and a StudyEvent for each draft, all
   or nothing. A dismissed draft is not drawn again.
3. **No drafted conclusions.** Claude can draft passages, questions, thoughts and links. A drafted
   passage must resolve to one range of the study's own translation; it is never moved to a nearby
   verse.
4. **One key per account.** Settings makes it and shows it once; we keep its SHA-256. It opens
   `/v1/mcp` and no other route, and a session does not open `/v1/mcp`. It ends when the user
   disconnects or makes a new one, with account deletion, and with everything that signs the user's
   other devices out.
5. **Claude can read everything, for now.** The owner chose this on 2026-12-30, to be restricted
   later. A study with its AI switch off is the exception: it can be neither read nor drafted in.
   Trashed studies are not listed.
6. **The page polls.** While Claude is connected and the page is in view, the study asks for its
   drafts every three seconds. A push channel needs a measured reason (AGENTS.md rule 9).

## Data terms

ADR 0002 covers the AI requests that Bible Artisan makes itself, under Anthropic's commercial API
terms. This is different: the user's own Claude fetches the study, so what it reads is handled under
the terms and settings of the user's Claude account, which may be a consumer plan. The account's AI
consent (BIB-40) does not apply; making the key, beside a plain statement of what Claude can read,
is the user's choice. The privacy page says the same.

## Deferred

- OAuth and public hosting, which claude.ai on the web and phones need. Until then it works with
  Claude Code on a computer that can reach the API.
- Restricting what Claude can read, such as per-study access or leaving notes out.
- Creating a study from Claude.
