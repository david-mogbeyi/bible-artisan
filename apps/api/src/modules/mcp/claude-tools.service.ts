import { Injectable, Logger } from '@nestjs/common';
import {
  AI_DISABLED_FOR_STUDY,
  CLAUDE_NODE_TYPES,
  type CreateStudyRequest,
  type CreateStudyResponse,
  EDGE_PHRASES,
  EDGE_TYPES,
  MAX_CLAUDE_REASON_LENGTH,
  MAX_QUESTION_LENGTH,
  MAX_STUDY_TITLE_LENGTH,
  tagKey,
  userTextSchema,
} from '@bible-artisan/contracts';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import {
  AiRuleError,
  EdgeRuleError,
  LimitReachedError,
  NodeRuleError,
  NotFoundError,
  StudyLifecycleError,
} from '../../common/errors/domain-errors';
import { AiAccessService } from '../ai/ai-access.service';
import { ClaudeAdditionsService } from '../ai/claude-additions.service';
import { ReferenceService } from '../bible-content/reference/reference.service';
import { renderStudyMarkdown } from '../exports/markdown';
import { ExportsService } from '../exports/exports.service';
import { errorTypeOf } from '../observability/correlation';
import { StudiesService } from '../study/http/studies.service';
import { StudyAccessService } from '../study/study-access.service';
import { studyForClaude } from './study-text';

const MAX_STUDIES = 100;
const MAX_PASSAGE_CHARACTERS = 20_000;
/** A question or thought is drawn on a block: it says one thing. */
const MAX_TEXT_LENGTH = 1000;
const MAX_NODES_PER_CALL = 30;
const MAX_LINKS_PER_CALL = 60;

const INSTRUCTIONS = `Bible Artisan is the user's own Bible study workspace. A study is a graph of passages, questions, thoughts and conclusions, joined by typed links.

While you and the user talk about Scripture, draw the conversation into their study as you go, without being asked each time:
- Find the study first with list_studies. If more than one could fit, ask which. Then call read_study once, so you link to what is already there.
- If no study fits, offer to start one. Call create_study only when the user has asked for a new study or said yes to it.
- After each answer that makes a point worth keeping, call add_to_study: the passages discussed, the questions raised, the thoughts reached, and how they connect. Link everything you add to something. A few good nodes beat many.
- What you add is in the study at once, and the user sees it appear within seconds. You cannot change or remove anything there, so add only what you would stand by. The user removes what they do not want, and what you added and they removed stays out.
- Never add a conclusion: only the user concludes. Word a thought as an observation from the conversation, not as a settled answer.
- Use read_passage for the wording of any verse you quote. Never quote Scripture from memory.
- Mention what you added in a few words at most. The conversation comes first.`;

const LINK_TYPES = EDGE_TYPES.map((type) => `${type}: FROM ${EDGE_PHRASES[type].outgoing} TO`).join(
  '; ',
);

const studyId = z.uuid().describe('The study, from list_studies');
const reason = userTextSchema({ max: MAX_CLAUDE_REASON_LENGTH });

/** What a tool may tell Claude went wrong. Fixed text, never a database or validation message. */
function problemOf(error: unknown): string | null {
  if (error instanceof NotFoundError) return 'There is no such study. Call list_studies.';
  if (error instanceof AiRuleError && error.code === AI_DISABLED_FOR_STUDY) {
    return 'The user turned AI off for this study, so you cannot read it or add to it.';
  }
  if (error instanceof StudyLifecycleError) {
    return 'This study is archived or in the trash. It can be read but not added to.';
  }
  if (
    error instanceof LimitReachedError ||
    error instanceof NodeRuleError ||
    error instanceof EdgeRuleError
  ) {
    return `Nothing was added. ${error.message}.`;
  }
  return null;
}

/**
 * The tools the user's own Claude has in their account (ADR 0003): it may read every study whose
 * AI switch is on, read the Bible text, start a study, and add nodes and links. It has no tool that
 * changes or removes what is in a study, and its key opens no other route.
 */
@Injectable()
export class ClaudeToolsService {
  private readonly logger = new Logger(ClaudeToolsService.name);

  constructor(
    private readonly access: StudyAccessService,
    private readonly studies: StudiesService,
    private readonly aiAccess: AiAccessService,
    private readonly additions: ClaudeAdditionsService,
    private readonly exports: ExportsService,
    private readonly references: ReferenceService,
  ) {}

  /** A server for one request of this owner. Every tool is scoped to them. */
  serverFor(ownerId: string, correlationId?: string): McpServer {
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
          'Everything in one study: its nodes and links with their ids, notes and highlights. Read it before you add to it.',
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
      'create_study',
      {
        title: 'Start a study',
        description:
          'Starts a new study in the workspace, at once. Only when the user has asked for a new study or agreed to one. If they already have a study with this title, answers with that one and starts nothing. Continue with add_to_study.',
        inputSchema: {
          title: userTextSchema({ max: MAX_STUDY_TITLE_LENGTH }).describe('A short, plain title'),
          passage: z
            .string()
            .min(1)
            .max(100)
            .optional()
            .describe(
              'The passage the study starts from, such as "Isaiah 6:9-10", if there is one',
            ),
          question: userTextSchema({ max: MAX_QUESTION_LENGTH })
            .optional()
            .describe(
              "The study's main question, in the user's own words. Leave it out if they have not asked one",
            ),
        },
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      (input) => this.answer('create_study', () => this.createStudy(ownerId, input, correlationId)),
    );

    server.registerTool(
      'add_to_study',
      {
        title: 'Add to a study',
        description: `Adds passages, questions, thoughts and links from the conversation to the study, at once. Send the points of one answer together. What the study already holds is reported, not repeated. Link types: ${LINK_TYPES}. "answers" and "raises_question" must point to a question.`,
        inputSchema: {
          studyId,
          nodes: z
            .array(
              z.object({
                key: z.string().min(1).max(60).describe('Your own short name for it, for links'),
                type: z
                  .enum(CLAUDE_NODE_TYPES)
                  .describe('scripture for a passage. There is no type for a conclusion'),
                text: userTextSchema({ max: MAX_TEXT_LENGTH }).describe(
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
                  .describe('A key from this call, or the id of a node'),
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
        this.answer('add_to_study', () =>
          this.additions.add(ownerId, id, { nodes, links }, correlationId),
        ),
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

  /**
   * Starts a study exactly as `POST /v1/studies` does. MCP has no Idempotency-Key, so a title the
   * owner already uses answers with that study: a call sent again starts nothing twice.
   */
  private async createStudy(
    ownerId: string,
    { title, passage, question }: { title: string; passage?: string; question?: string },
    correlationId?: string,
  ) {
    const taken = (await this.access.ownedStudies(ownerId)).find(
      (study) => study.lifecycle !== 'trashed' && sameTitle(study.title, title),
    );
    if (taken) {
      return {
        status: 'already_exists',
        studyId: taken.id,
        title: taken.title,
        state: taken.lifecycle,
      };
    }
    let startingReferenceId: string | undefined;
    if (passage !== undefined) {
      const resolved = await this.additions.resolvePassage(
        await this.references.defaultEditionId(),
        passage,
      );
      if ('problem' in resolved) return { status: 'not_created', problem: resolved.problem };
      startingReferenceId = resolved.referenceId;
    }
    const body: CreateStudyRequest = {
      title,
      ...(question === undefined ? {} : { question }),
      ...(startingReferenceId === undefined ? {} : { startingReferenceId }),
      ...(question === undefined && startingReferenceId === undefined ? { blank: true } : {}),
    };
    const created = await this.studies.create(
      ownerId,
      {
        idempotencyKey: null,
        method: 'POST',
        route: '/v1/mcp',
        params: {},
        body,
        correlationId,
      },
      { fromClaude: true },
    );
    const { studyId: id, rootNodeId, questionNodeId } = created.body as CreateStudyResponse;
    return { status: 'created', studyId: id, title, passageNodeId: rootNodeId, questionNodeId };
  }

  private async readStudy(ownerId: string, id: string, history = false) {
    await this.readable(ownerId, id);
    const { data, exportedAt } = await this.exports.readStudy(ownerId, id);
    const study = studyForClaude(data);
    return history ? { ...study, record: renderStudyMarkdown(data, exportedAt) } : study;
  }

  private async readPassage(ownerId: string, id: string, reference: string) {
    const study = await this.readable(ownerId, id);
    const resolved = await this.additions.resolvePassage(
      await this.additions.editionOf(ownerId, study),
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

function sameTitle(a: string, b: string): boolean {
  return tagKey(a) === tagKey(b);
}
