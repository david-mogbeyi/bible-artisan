import { Injectable, Logger } from '@nestjs/common';
import {
  AI_DISABLED_FOR_STUDY,
  DRAFT_NODE_TYPES,
  EDGE_PHRASES,
  EDGE_TYPES,
  MAX_DRAFT_REASON_LENGTH,
  userTextSchema,
} from '@bible-artisan/contracts';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { AiRuleError, NotFoundError, StudyLifecycleError } from '../../common/errors/domain-errors';
import { AiAccessService } from '../ai/ai-access.service';
import { ChatDraftsService } from '../ai/chat-drafts.service';
import { ReferenceService } from '../bible-content/reference/reference.service';
import { renderStudyMarkdown } from '../exports/markdown';
import { ExportsService } from '../exports/exports.service';
import { errorTypeOf } from '../observability/correlation';
import { StudyAccessService } from '../study/study-access.service';
import { studyForClaude } from './study-text';

const MAX_STUDIES = 100;
const MAX_PASSAGE_CHARACTERS = 20_000;
/** A drafted question or thought is drawn on a block: it says one thing. */
const MAX_DRAFT_TEXT_LENGTH = 1000;
const MAX_NODES_PER_CALL = 30;
const MAX_LINKS_PER_CALL = 60;

const INSTRUCTIONS = `Bible Artisan is the user's own Bible study workspace. A study is a graph of passages, questions, thoughts and conclusions, joined by typed links.

While you and the user talk about Scripture, draw the conversation into their study as you go, without being asked each time:
- Find the study first with list_studies. If more than one could fit, ask which. Then call read_study once, so you link to what is already there.
- After each answer that makes a point worth keeping, call draft: the passages discussed, the questions raised, the thoughts reached, and how they connect. Link everything you draft to something. A few good nodes beat many.
- What you draft is a suggestion. It appears dashed in the study within seconds, and the user adds or dismisses it there. You cannot add it yourself, and never say it is in the study.
- Never draft a conclusion: only the user concludes. Word a thought as an observation from the conversation, not as a settled answer.
- Use read_passage for the wording of any verse you quote. Never quote Scripture from memory.
- Mention drafts in a few words at most. The conversation comes first.`;

const LINK_TYPES = EDGE_TYPES.map((type) => `${type}: FROM ${EDGE_PHRASES[type].outgoing} TO`).join(
  '; ',
);

const studyId = z.uuid().describe('The study, from list_studies');
const reason = userTextSchema({ max: MAX_DRAFT_REASON_LENGTH });

/** What a tool may tell Claude went wrong. Fixed text, never a database or validation message. */
function problemOf(error: unknown): string | null {
  if (error instanceof NotFoundError) return 'There is no such study. Call list_studies.';
  if (error instanceof AiRuleError && error.code === AI_DISABLED_FOR_STUDY) {
    return 'The user turned AI off for this study, so you cannot read it or draft in it.';
  }
  if (error instanceof StudyLifecycleError) {
    return 'This study is archived or in the trash. It can be read but not drafted in.';
  }
  return null;
}

/**
 * The tools the user's own Claude has in their account (ADR 0003): it may read every study whose
 * AI switch is on, read the Bible text, and draft. It has no tool that changes a study, and its
 * key opens no other route.
 */
@Injectable()
export class ClaudeToolsService {
  private readonly logger = new Logger(ClaudeToolsService.name);

  constructor(
    private readonly access: StudyAccessService,
    private readonly aiAccess: AiAccessService,
    private readonly drafts: ChatDraftsService,
    private readonly exports: ExportsService,
    private readonly references: ReferenceService,
  ) {}

  /** A server for one request of this owner. Every tool is scoped to them. */
  serverFor(ownerId: string): McpServer {
    const server = new McpServer(
      { name: 'bible-artisan', title: 'Bible Artisan', version: '1.0.0' },
      { instructions: INSTRUCTIONS },
    );

    server.registerTool(
      'list_studies',
      {
        title: 'List studies',
        description: "The user's studies, the most recently worked on first.",
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      () => this.answer('list_studies', () => this.listStudies(ownerId)),
    );

    server.registerTool(
      'read_study',
      {
        title: 'Read a study',
        description:
          'Everything in one study: its nodes and links with their ids, notes, highlights and open drafts. Read it before you draft.',
        inputSchema: {
          studyId,
          history: z
            .boolean()
            .optional()
            .describe(
              'Also the full record: every step taken, earlier versions of conclusions, the text of each passage. Long; ask for it only when you need it',
            ),
        },
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      (input) =>
        this.answer('read_study', () => this.readStudy(ownerId, input.studyId, input.history)),
    );

    server.registerTool(
      'read_passage',
      {
        title: 'Read a passage',
        description:
          'The exact text of a passage, from the Bible translation the study uses. Quote Scripture only from here.',
        inputSchema: {
          studyId,
          reference: z.string().min(1).max(100).describe('For example "Isaiah 6:9-10"'),
        },
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      (input) =>
        this.answer('read_passage', () =>
          this.readPassage(ownerId, input.studyId, input.reference),
        ),
    );

    server.registerTool(
      'draft',
      {
        title: 'Draft in a study',
        description: `Draws passages, questions, thoughts and links from the conversation in the study, as drafts the user adds or dismisses. Send the points of one answer together. What the study or its drafts already hold is reported, not repeated. Link types: ${LINK_TYPES}. "answers" and "raises_question" must point to a question.`,
        inputSchema: {
          studyId,
          nodes: z
            .array(
              z.object({
                key: z.string().min(1).max(60).describe('Your own short name for it, for links'),
                type: z
                  .enum(DRAFT_NODE_TYPES)
                  .describe('scripture for a passage. There is no type for a conclusion'),
                text: userTextSchema({ max: MAX_DRAFT_TEXT_LENGTH }).describe(
                  'For scripture, only the reference, such as "Isaiah 6:9-10". Otherwise the question or thought in one or two sentences',
                ),
                reason: reason.describe('Why it belongs in the study, in a sentence'),
              }),
            )
            .max(MAX_NODES_PER_CALL)
            .default([]),
          links: z
            .array(
              z.object({
                from: z
                  .string()
                  .min(1)
                  .max(60)
                  .describe('A key from this call, or the id of a node or an open draft'),
                to: z.string().min(1).max(60).describe('The same'),
                type: z.enum(EDGE_TYPES),
                reason: reason.describe(
                  'How they connect, in a sentence. It becomes the note on the link',
                ),
              }),
            )
            .max(MAX_LINKS_PER_CALL)
            .default([]),
        },
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      ({ studyId: id, nodes, links }) =>
        this.answer('draft', () => this.drafts.record(ownerId, id, { nodes, links })),
    );

    server.registerTool(
      'withdraw_drafts',
      {
        title: 'Take back drafts',
        description:
          'Removes drafts you got wrong, with the links that name them, if the user has not decided on them yet.',
        inputSchema: { studyId, draftIds: z.array(z.uuid()).min(1).max(MAX_LINKS_PER_CALL) },
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      ({ studyId: id, draftIds }) =>
        this.answer('withdraw_drafts', async () => ({
          withdrawn: await this.drafts.withdraw(ownerId, id, draftIds),
        })),
    );

    return server;
  }

  private async listStudies(ownerId: string) {
    const studies = (await this.access.ownedStudies(ownerId))
      .filter((study) => study.lifecycle !== 'trashed')
      .sort((a, b) => b.lastActivityAt.getTime() - a.lastActivityAt.getTime())
      .slice(0, MAX_STUDIES);
    return {
      studies: await Promise.all(
        studies.map(async (study) => {
          const { aiEnabled } = await this.aiAccess.studySwitch(ownerId, study.id);
          return {
            id: study.id,
            title: study.title,
            state: study.lifecycle,
            lastWorkedOn: study.lastActivityAt.toISOString(),
            ...(aiEnabled ? {} : { ai: 'turned off by the user: not readable' }),
          };
        }),
      ),
    };
  }

  private async readStudy(ownerId: string, id: string, history = false) {
    await this.readable(ownerId, id);
    const { data, exportedAt } = await this.exports.readStudy(ownerId, id);
    const study = studyForClaude(data, await this.drafts.openDrafts(ownerId, data.study.id));
    return history ? { ...study, record: renderStudyMarkdown(data, exportedAt) } : study;
  }

  private async readPassage(ownerId: string, id: string, reference: string) {
    const study = await this.readable(ownerId, id);
    const resolved = await this.drafts.resolvePassage(
      await this.drafts.editionOf(ownerId, study),
      reference,
    );
    if ('problem' in resolved) return resolved;
    const [passage, { edition }] = await Promise.all([
      this.references.passageText(resolved.referenceId, MAX_PASSAGE_CHARACTERS),
      this.references.storedReference(resolved.referenceId),
    ]);
    return {
      reference: resolved.label,
      translation: edition.attribution.name,
      text: passage?.text ?? null,
      ...(passage?.truncated ? { cutShort: 'Ask for fewer verses to read the rest.' } : {}),
    };
  }

  /** The owner's study, if its AI switch is on. */
  private async readable(ownerId: string, id: string) {
    const study = await this.access.requireOwnedStudy(ownerId, id);
    if (!(await this.aiAccess.studySwitch(ownerId, study.id)).aiEnabled) {
      throw new AiRuleError(AI_DISABLED_FOR_STUDY);
    }
    return study;
  }

  /** Runs a tool. What went wrong reaches Claude as fixed text, and the log as a type name only. */
  private async answer(tool: string, run: () => Promise<object>): Promise<CallToolResult> {
    try {
      return { content: [{ type: 'text', text: JSON.stringify(await run()) }] };
    } catch (error) {
      const problem = problemOf(error);
      if (problem === null) {
        this.logger.error('claude_tool_failed', { tool, errorType: errorTypeOf(error) });
      }
      return {
        isError: true,
        content: [{ type: 'text', text: problem ?? 'That did not work. Try again in a moment.' }],
      };
    }
  }
}
