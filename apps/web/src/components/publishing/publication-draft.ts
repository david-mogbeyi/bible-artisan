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
  /**
   * The lesson's order, with each step's "Why this matters". A step taken out of the lesson stays
   * here and is saved with its words, so they are there if it is put back: `lessonOf` is what is
   * in it.
   */
  lesson: { stepId: string; why: string }[];
  links: PublicationResponse['links'];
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
    lesson: [...response.lesson, ...response.setAside],
    links: response.links,
    includedNoteIds: response.notes.filter((note) => note.included).map((note) => note.id),
  };
}

export const isShared = (setting: StepSetting | null): boolean =>
  setting === 'lesson' || setting === 'journey';

/** The nodes readers would get: those with a shared step. */
export function sharedNodeIds(draft: PublicationDraft): Set<string> {
  return new Set(draft.steps.filter((s) => isShared(s.setting)).map((s) => s.nodeId));
}

export interface LessonStep {
  step: PublicationStep;
  /** Its number in the study, counted from 1. */
  number: number;
  why: string;
}

/** The steps in the lesson, in its order. */
export function lessonOf(draft: Pick<PublicationDraft, 'steps' | 'lesson'>): LessonStep[] {
  const inLesson = new Map(
    draft.steps.flatMap((step, index) =>
      step.setting === 'lesson' ? [[step.id, { step, number: index + 1 }] as const] : [],
    ),
  );
  return draft.lesson.flatMap(({ stepId, why }) => {
    const found = inLesson.get(stepId);
    return found ? [{ ...found, why }] : [];
  });
}

/** The lesson with one of its steps at `index` (or the nearest end), and every other in order. */
export function moveTo(draft: PublicationDraft, stepId: string, index: number): PublicationDraft {
  const inLesson = lessonOf(draft).map(({ step, why }) => ({ stepId: step.id, why }));
  const moved = inLesson.find((entry) => entry.stepId === stepId);
  if (!moved) return draft;
  const others = inLesson.filter((entry) => entry !== moved);
  const known = new Set(inLesson.map((entry) => entry.stepId));
  return {
    ...draft,
    lesson: [
      ...others.toSpliced(Math.max(index, 0), 0, moved),
      ...draft.lesson.filter((entry) => !known.has(entry.stepId)),
    ],
  };
}

export function setWhy(draft: PublicationDraft, stepId: string, why: string): PublicationDraft {
  return {
    ...draft,
    lesson: draft.lesson.map((entry) => (entry.stepId === stepId ? { ...entry, why } : entry)),
  };
}

/** A step new to the lesson goes before the first one that came after it in the study. */
function joinLesson(draft: PublicationDraft, stepId: string): PublicationDraft {
  const others = lessonOf(draft).filter(({ step }) => step.id !== stepId);
  const number = draft.steps.findIndex((step) => step.id === stepId) + 1;
  const before = others.findIndex((entry) => entry.number > number);
  const why = draft.lesson.find((entry) => entry.stepId === stepId)?.why ?? '';
  const lesson = [...draft.lesson.filter((entry) => entry.stepId !== stepId), { stepId, why }];
  return moveTo({ ...draft, lesson }, stepId, before === -1 ? others.length : before);
}

/**
 * Lesson steps linked to one that comes later in the lesson though it came first in the study: by
 * step id, that earlier step's number in the study. A warning only, since the author may mean it.
 */
export function outOfOrder(draft: PublicationDraft): ReadonlyMap<string, number> {
  const linked = new Map<string, Set<string>>();
  for (const { from, to } of draft.links) {
    linked.set(from, (linked.get(from) ?? new Set()).add(to));
    linked.set(to, (linked.get(to) ?? new Set()).add(from));
  }
  const lesson = lessonOf(draft);
  const met = new Set<string>();
  const found = new Map<string, number>();
  lesson.forEach(({ step, number }, index) => {
    met.add(step.nodeId);
    const others = linked.get(step.nodeId);
    if (!others) return;
    const earlier = lesson
      .slice(index + 1)
      .filter(
        (later) =>
          later.number < number && others.has(later.step.nodeId) && !met.has(later.step.nodeId),
      )
      .map((later) => later.number);
    if (earlier.length > 0) found.set(step.id, Math.min(...earlier));
  });
  return found;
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
  const now = { ...draft, steps };
  const joins = setting === 'lesson' && !lessonOf(draft).some(({ step }) => step.id === stepId);
  return joins ? joinLesson(now, stepId) : now;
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
  const lesson = lessonOf(draft).map(({ step, why }) => ({ stepId: step.id, why }));
  const inLesson = new Set(lesson.map((entry) => entry.stepId));
  return {
    expectedRevision,
    title: draft.title,
    authorName: draft.authorName,
    introduction: draft.introduction,
    closingWords: draft.closingWords,
    privateNodeIds: [...new Set(having('private').map((step) => step.nodeId))],
    journeyStepIds: having('journey').map((step) => step.id),
    lesson,
    // In the study's order, so taking a step in and out again is no change.
    setAside: draft.steps.flatMap(({ id }) =>
      draft.lesson.filter(
        ({ stepId, why }) => stepId === id && !inLesson.has(id) && why.trim() !== '',
      ),
    ),
    includedNoteIds: draft.includedNoteIds,
  };
}

/** Whether the author changed anything in `draft` since `saved`. */
export function isChanged(draft: PublicationDraft, saved: PublicationDraft): boolean {
  return JSON.stringify(toRequest(draft, 1)) !== JSON.stringify(toRequest(saved, 1));
}
