import type {
  PublicationNote,
  PublicationResponse,
  PublicationStep,
  SavePublicationRequest,
  StepSetting,
} from '@bible-artisan/contracts';

/**
 * The author's choices while they are being made: pure functions over what the server sent, so the
 * screen only draws them. Nothing here is public until it is saved, previewed and published.
 */
export interface PublicationDraft {
  title: string;
  authorName: string;
  introduction: string;
  closingWords: string;
  /** Every step of the study in order, each with its setting. */
  steps: PublicationStep[];
  /** The lesson's order, with each step's "Why this matters". */
  lesson: { stepId: string; why: string }[];
  includedNoteIds: string[];
}

/** `suggestedName` fills the name only until the author first saves, when what they saved is it. */
export function draftFrom(
  response: PublicationResponse,
  suggestedName: string | null,
): PublicationDraft {
  return {
    title: response.title,
    authorName: response.saved ? response.authorName : (suggestedName ?? ''),
    introduction: response.introduction,
    closingWords: response.closingWords,
    steps: response.steps,
    lesson: response.lesson,
    includedNoteIds: response.notes.filter((note) => note.included).map((note) => note.id),
  };
}

export const isShared = (setting: StepSetting | null): boolean =>
  setting === 'lesson' || setting === 'journey';

/** The nodes readers would get: those with a shared step. */
export function sharedNodeIds(draft: PublicationDraft): Set<string> {
  return new Set(draft.steps.filter((s) => isShared(s.setting)).map((s) => s.nodeId));
}

/**
 * Gives one step its setting. Private is about the node, so it covers every step the node has, and
 * so does taking it back: the others are then shared in the journey.
 */
export function setStep(
  draft: PublicationDraft,
  stepId: string,
  setting: StepSetting,
): PublicationDraft {
  const nodeId = draft.steps.find((step) => step.id === stepId)?.nodeId;
  const steps = draft.steps.map((step) => {
    if (step.id === stepId) return { ...step, setting };
    if (step.nodeId !== nodeId) return step;
    if (setting === 'private') return { ...step, setting };
    return step.setting === 'private' ? { ...step, setting: 'journey' as const } : step;
  });
  return { ...draft, steps };
}

/** Steps added since the study was first published: they stay out until the author chooses. */
export const newSteps = (draft: PublicationDraft): PublicationStep[] =>
  draft.steps.filter((step) => step.setting === null);

export function shareAllNew(draft: PublicationDraft): PublicationDraft {
  return {
    ...draft,
    steps: draft.steps.map((step) =>
      step.setting === null ? { ...step, setting: 'journey' } : step,
    ),
  };
}

export function setNote(
  draft: PublicationDraft,
  noteId: string,
  included: boolean,
): PublicationDraft {
  const others = draft.includedNoteIds.filter((id) => id !== noteId);
  return { ...draft, includedNoteIds: included ? [...others, noteId] : others };
}

/** The nodes a note names that readers won't get, by what they are called; null for a deleted one. */
export function unsharedMentions(
  draft: PublicationDraft,
  note: Pick<PublicationNote, 'mentionedNodeIds'>,
): (string | null)[] {
  const shared = sharedNodeIds(draft);
  return note.mentionedNodeIds
    .filter((id) => !shared.has(id))
    .map((id) => draft.steps.findLast((step) => step.nodeId === id)?.label ?? null);
}

export function toRequest(
  draft: PublicationDraft,
  expectedRevision: number,
): SavePublicationRequest {
  const having = (setting: StepSetting) => draft.steps.filter((step) => step.setting === setting);
  const inLesson = new Set(having('lesson').map((step) => step.id));
  return {
    expectedRevision,
    title: draft.title,
    authorName: draft.authorName,
    introduction: draft.introduction,
    closingWords: draft.closingWords,
    privateNodeIds: [...new Set(having('private').map((step) => step.nodeId))],
    journeyStepIds: having('journey').map((step) => step.id),
    lesson: draft.lesson.filter((step) => inLesson.has(step.stepId)),
    includedNoteIds: draft.includedNoteIds,
  };
}

/** Whether the author changed anything in `draft` since `saved`. */
export function isChanged(draft: PublicationDraft, saved: PublicationDraft): boolean {
  return JSON.stringify(toRequest(draft, 1)) !== JSON.stringify(toRequest(saved, 1));
}
