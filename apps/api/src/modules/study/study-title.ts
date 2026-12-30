import { MAX_STUDY_TITLE_LENGTH, UNTITLED_STUDY_TITLE } from '@bible-artisan/contracts';

export interface StudyTitleSources {
  /** The title the user typed (already trimmed and length-checked by the contract). */
  title?: string | undefined;
  /** The starting reference's display label, e.g. `Romans 9:1`. */
  referenceLabel?: string | undefined;
  /** The question the user typed (already trimmed). */
  question?: string | undefined;
}

/**
 * The title a new study starts with (PRD section 10: derived deterministically from the starting
 * reference until the user edits it): the typed title, else the reference label, else the
 * question cut to the title limit, else `Untitled study` for a blank study.
 */
export function deriveStudyTitle({ title, referenceLabel, question }: StudyTitleSources): string {
  if (title !== undefined) return title;
  if (referenceLabel !== undefined) return referenceLabel;
  if (question !== undefined) return truncateTitle(question, MAX_STUDY_TITLE_LENGTH);
  return UNTITLED_STUDY_TITLE;
}

const COPY_SUFFIX = ' (copy)';

/** A duplicate's title: the original's with "(copy)" after it, cut to fit the title limit. */
export function copyStudyTitle(title: string): string {
  return truncateTitle(title, MAX_STUDY_TITLE_LENGTH - COPY_SUFFIX.length) + COPY_SUFFIX;
}

/**
 * Cuts text to a limit as the contract measures it (UTF-16 length), never inside a
 * surrogate pair, and drops whitespace left at the cut.
 */
function truncateTitle(text: string, limit: number): string {
  if (text.length <= limit) return text;
  let cut = '';
  for (const codePoint of text) {
    if (cut.length + codePoint.length > limit) break;
    cut += codePoint;
  }
  return cut.trimEnd();
}
