import { EDGE_TYPE_NAMES, NODE_STATUS_NAMES } from '@bible-artisan/contracts';

/**
 * Deterministic, human-readable thread copy (BIB-32; PRD section 13). Built only from what the
 * event recorded and the current labels of the things it names: it never states a motive that
 * was not recorded ("Opened Romans 8:16 from search", not "to check …").
 */

export interface DisplayRef {
  label: string | null;
  deleted: boolean;
  /** How to name it without a label, e.g. "a thought". */
  noun?: string;
}

export interface DisplayInput {
  type: string;
  payload: Record<string, unknown>;
  target: DisplayRef | null;
  origin: DisplayRef | null;
  /** The branch's root label, when the event names a branch. */
  branch: DisplayRef | null;
}

function name(ref: DisplayRef | null, fallback: string): string {
  if (!ref || ref.label === null) {
    const noun = ref?.noun ?? fallback;
    return ref?.deleted ? `${noun} (deleted)` : noun;
  }
  const quoted = `“${ref.label}”`;
  return ref.deleted ? `${quoted} (deleted)` : quoted;
}

function passage(payloadLabel: unknown, ref: DisplayRef | null): string {
  if (typeof payloadLabel === 'string' && payloadLabel.length > 0) return payloadLabel;
  return ref?.label ?? 'a passage';
}

const ORIGIN_COPY: Record<string, string> = {
  search: 'from search',
  reader: 'from the reader',
  study: 'from the study page',
  direct: 'directly',
};

function visitText({ payload, origin, branch }: DisplayInput): string {
  const opened = passage(payload.referenceLabel, null);
  const kind = typeof payload.originKind === 'string' ? payload.originKind : null;
  const investigating = branch?.label ? ` while investigating “${branch.label}”` : '';
  if (kind === 'node' || (kind === 'reader' && typeof payload.originReferenceLabel === 'string')) {
    const from =
      kind === 'node' ? name(origin, 'a node') : (payload.originReferenceLabel as string);
    return `From ${from}, followed ${opened}${investigating}`;
  }
  if (kind === 'event') return `Reopened ${opened} from an earlier thread event${investigating}`;
  const how = kind !== null && ORIGIN_COPY[kind] ? ` ${ORIGIN_COPY[kind]}` : '';
  return `Opened ${opened}${how}${investigating}`;
}

const SIMPLE: Record<string, (input: DisplayInput) => string> = {
  study_created: (i) =>
    typeof i.payload.copiedFromStudyId === 'string'
      ? 'Started this study as a copy of another'
      : i.payload.fromClaude === true
        ? 'Started this study from a chat with Claude'
        : 'Started this study',
  study_renamed: () => 'Renamed the study',
  study_description_changed: (i) =>
    i.payload.cleared === true ? 'Cleared the description' : 'Changed the description',
  study_pinned: () => 'Pinned the study',
  study_unpinned: () => 'Unpinned the study',
  study_tags_changed: () => 'Changed the tags',
  study_archived: () => 'Archived the study',
  study_unarchived: () => 'Unarchived the study',
  study_trashed: () => 'Moved the study to the trash',
  study_restored: () => 'Restored the study from the trash',
  study_published: (i) =>
    i.payload.update === true ? 'Updated the published study' : 'Published this study',
  study_unpublished: () => 'Unpublished this study',
  main_question_changed: (i) => `Made ${name(i.target, 'a question')} the main question`,
  question_created: (i) => `Asked ${name(i.target, 'a question')}`,
  question_status_changed: (i) => {
    const status = typeof i.payload.status === 'string' ? ` to ${i.payload.status}` : '';
    return `Changed the status of ${name(i.target, 'a question')}${status}`;
  },
  scripture_added_to_graph: (i) =>
    `Added ${passage(i.payload.referenceLabel, i.target)} to the study`,
  scripture_revisited: (i) => `Returned to ${passage(i.payload.referenceLabel, i.target)}`,
  scripture_opened: visitText,
  observation_created: (i) => `Recorded ${name(i.target, 'an observation')}`,
  observation_updated: (i) =>
    i.payload.previousEstablished === true
      ? `Edited ${name(i.target, 'an observation')} (“Established by me” cleared)`
      : `Edited ${name(i.target, 'an observation')}`,
  observation_established: (i) => `Marked ${name(i.target, 'an observation')} “Established by me”`,
  node_deleted: (i) => `Deleted ${name(i.target, 'a node')}`,
  node_restored: (i) => `Restored ${name(i.target, 'a node')}`,
  thought_created: (i) => `Wrote ${name(i.target, 'a thought')}`,
  thought_updated: (i) => `Edited ${name(i.target, 'a thought')}`,
  source_created: (i) => `Added the source ${name(i.target, 'a source')}`,
  source_updated: (i) => `Edited the source ${name(i.target, 'a source')}`,
  conclusion_created: (i) => `Drafted the conclusion ${name(i.target, 'a conclusion')}`,
  conclusion_updated: (i) => {
    const conclusion = name(i.target, 'a conclusion');
    const status = i.payload.status;
    // Only a new statement is a revision; a status-only change says what it was marked.
    if (i.payload.statementChanged !== false || typeof status !== 'string') {
      return `Revised the conclusion ${conclusion}`;
    }
    const named = (NODE_STATUS_NAMES as Record<string, string | undefined>)[status] ?? status;
    const cleared =
      i.payload.previousEstablished === true && i.payload.established === false
        ? ' (“Established by me” cleared)'
        : '';
    return `Marked the conclusion ${conclusion} ${named}${cleared}`;
  },
  conclusion_challenged: (i) => `Challenged the conclusion ${name(i.target, 'a conclusion')}`,
  conclusion_established: (i) => `Established the conclusion ${name(i.target, 'a conclusion')}`,
  conclusion_abandoned: (i) => `Abandoned the conclusion ${name(i.target, 'a conclusion')}`,
  conclusion_establishment_cleared: (i) =>
    `Cleared “Established by me” on ${name(i.target, 'a conclusion')}`,
  node_connected: (i) => {
    const type = i.payload.edgeType;
    const named =
      typeof type === 'string'
        ? ` (${((EDGE_TYPE_NAMES as Record<string, string | undefined>)[type] ?? type).toLowerCase()})`
        : '';
    return `Connected ${name(i.origin, 'a node')} to ${name(i.target, 'a node')}${named}`;
  },
  edge_updated: () => 'Changed a relationship',
  ai_suggestion_accepted: (i) => {
    switch (i.payload.capability) {
      case 'tensions':
        return `Accepted an AI-suggested tension from ${name(i.origin, 'a node')} to ${name(i.target, 'a node')}`;
      case 'questions':
        return `Added the AI-suggested question ${name(i.target, 'a question')}`;
      case 'passages':
        return `Added the AI-suggested passage ${name(i.target, 'a passage')}`;
      case 'chat_nodes':
        return `Added ${name(i.target, 'a node')} from a chat with Claude`;
      case 'chat_links':
        return `Linked ${name(i.origin, 'a node')} to ${name(i.target, 'a node')} from a chat with Claude`;
      default:
        return `Accepted an AI-suggested relationship from ${name(i.origin, 'a node')} to ${name(i.target, 'a node')}`;
    }
  },
  ai_suggestion_rejected: (i) => {
    switch (i.payload.capability) {
      case 'tensions':
        return `Dismissed an AI-suggested tension between ${name(i.origin, 'a node')} and ${name(i.target, 'a node')}`;
      case 'questions':
        return 'Dismissed an AI-suggested question';
      case 'passages':
        return 'Dismissed an AI-suggested passage';
      case 'chat_nodes':
      case 'chat_links':
        return 'Dismissed a draft by Claude';
      default:
        return `Dismissed an AI-suggested relationship between ${name(i.origin, 'a node')} and ${name(i.target, 'a node')}`;
    }
  },
  edge_removed: (i) =>
    `Removed the relationship from ${name(i.origin, 'a node')} to ${name(i.target, 'a node')}`,
  edge_restored: (i) =>
    `Restored the relationship from ${name(i.origin, 'a node')} to ${name(i.target, 'a node')}`,
  branch_created: (i) => `Started a branch at ${name(i.target, 'a node')}`,
  branch_members_changed: () => 'Changed which nodes are in a branch',
  note_created: () => 'Wrote a note',
  note_autosaved: () => 'Saved a note',
  note_trashed: () => 'Moved a note to the trash',
  note_restored: () => 'Restored a note',
  highlight_created: () => 'Highlighted a passage',
  highlight_updated: () => 'Changed a highlight',
  highlight_deleted: () => 'Removed a highlight',
  node_position_saved: () => 'Moved nodes in the scene',
  node_picture_saved: () => 'Changed a picture',
  phrase_selected: (i) => `Selected text in ${passage(i.payload.referenceLabel, null)}`,
  search_performed: () => 'Searched the Bible',
  session_started: () => 'Started a study session',
  session_ended: (i) =>
    i.payload.reason === 'inactivity'
      ? 'Study session ended after 30 minutes without activity'
      : 'Ended the study session',
  view_state_saved: () => 'Saved the workspace view',
};

/** What a new node is called after "into": the created events a type change can be recorded as. */
const CONVERTED: Record<string, (input: DisplayInput) => string> = {
  scripture_added_to_graph: (i) => passage(i.payload.referenceLabel, i.target),
  question_created: (i) => `the question ${name(i.target, 'a question')}`,
  observation_created: (i) => `the observation ${name(i.target, 'an observation')}`,
  thought_created: (i) => `the thought ${name(i.target, 'a thought')}`,
  conclusion_created: (i) => `the conclusion ${name(i.target, 'a conclusion')}`,
  source_created: (i) => `the source ${name(i.target, 'a source')}`,
};

const TYPE_NOUNS: Record<string, string> = {
  scripture: 'a passage',
  question: 'a question',
  observation: 'an observation',
  thought: 'a thought',
  conclusion: 'a conclusion',
  source: 'a source',
};

/** "Changed a thought into the conclusion “…”", or null when the event records no type change. */
function conversionText(input: DisplayInput): string | null {
  const { convertedFromType: from, originalKept } = input.payload;
  const into = CONVERTED[input.type];
  if (!into || typeof from !== 'string') return null;
  const noun = TYPE_NOUNS[from] ?? 'a node';
  return originalKept === true
    ? `Made ${into(input)} from ${noun}`
    : `Changed ${noun} into ${into(input)}`;
}

export function displayText(input: DisplayInput): string {
  const conversion = conversionText(input);
  if (conversion !== null) return conversion;
  const describe = SIMPLE[input.type];
  if (describe) return describe(input);
  const words = input.type.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
