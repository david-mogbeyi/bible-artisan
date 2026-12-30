# ADR 0003: The user's own Claude adds to their studies

- Status: accepted (owner, 2026-12-30); decision 2 replaced the same day (see "What changed")
- PRD: sections 12, 16, 21, 25, 29. AGENTS.md rules 1–4 and 6–9

A user talks a passage through in Claude and wants the study graph to draw itself as they talk.

## Decision

1. **The conversation stays in Claude.** Bible Artisan serves MCP over Streamable HTTP at `/v1/mcp`
   (`modules/mcp`), stateless, in the API process. There is no new service and no chat screen of our
   own. The tools are `list_studies`, `read_study`, `read_passage`,
   `create_study` and `add_to_study`.
2. **Claude adds directly.** A call to `add_to_study` is one study mutation: every node and link in
   it with its StudyEvents, or none. Nobody approves each one first. Claude can only add. It has no
   tool that changes or removes anything, so there is no revision to expect, and what the study
   already holds is reported and not repeated, so a retry adds nothing. What Claude added and
   the user removed stays out: Claude is told so if it tries again.
3. **No conclusions.** Claude can add passages, questions, thoughts and links; only the user
   concludes. A passage must resolve to one range of the study's own translation; it is never moved
   to a nearby verse.
4. **Where it came from stays on record, quietly.** A question, thought or link from Claude has the
   origin "From AI" in its details, the Study Thread says it came from a chat with Claude, and an
   `ai_suggestion` row (`chat_nodes`, `chat_links`) keeps why it was added. The scene draws it like
   any other node.
5. **One key per account.** Settings makes it and shows it once; we keep its SHA-256. It opens
   `/v1/mcp` and no other route, and a session does not open `/v1/mcp`. It ends when the user
   disconnects or makes a new one, with account deletion, and with everything that signs the user's
   other devices out.
6. **Claude can reach every study, for now.** The owner chose this on 2026-12-30, to be restricted
   later. A study with its AI switch off is the exception: it can be neither read nor added to.
   Trashed studies are not listed, and only an active study can be added to.
7. **Claude starts a study when asked.** `create_study` takes a title, and the passage and main
   question if there are any, and creates the study as `POST /v1/studies` does. Its instructions
   allow it only when the user asks for a new study or agrees to one; nothing enforces that, and an
   unwanted study goes to the trash like any other. MCP sends no Idempotency-Key, so a title the
   user already has outside the trash answers with that study. The Study Thread says the study
   started from a chat. Its question is recorded as the user's, as the tool asks for their words.
8. **The page polls.** While Claude is connected and the page is in view, the study page asks for the
   study's content revision every three seconds, and refreshes when it has moved. A push channel
   needs a measured reason (AGENTS.md rule 9).

## What changed

Until 2026-12-30 Claude drafted: what it drew was a suggestion, dashed and labelled "AI suggested",
that the user added or dismissed. The owner used it on a real study and asked for the step to go. The
cost is that a poor addition is in the study until it is deleted. Links from that time may name an
`ai_suggestion` at their ends (`source_suggestion_id`, `target_suggestion_id`); nothing writes those
columns any more. A draft still open then stays `proposed` and is shown nowhere.

The label went with it: an AI origin reads "From AI", or "Origin: AI" on a link and in an export,
and no longer adds that the user adopted it (PRD FR-AI-013), which is not true of what Claude adds.
The Study Thread still records each suggestion the user accepted.

## Data terms

ADR 0002 covers the AI requests that Bible Artisan makes itself, under Anthropic's commercial API
terms. This is different: the user's own Claude fetches the study, so what it reads is handled under
the terms and settings of the user's Claude account, which may be a consumer plan. The account's AI
consent (BIB-40) does not apply; making the key, beside a plain statement of what Claude can read,
is the user's choice. The privacy page says the same.

## Deferred

- OAuth and public hosting, which claude.ai on the web and phones need. Until then it works with
  Claude Code on a computer that can reach the API.
- Restricting what Claude can reach, such as per-study access or leaving notes out.
- Letting Claude correct what it added.
