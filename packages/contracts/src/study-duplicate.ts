import { z } from 'zod';
import { eventSequenceSchema } from './mutation';

/**
 * `POST /v1/studies/:studyId/duplicate`: a new active study with everything live in an active or
 * archived one. Nothing to choose, and the original does not change, so there is no
 * `expectedRevision`; the body is an empty object, and strict.
 */
export const duplicateStudyRequestSchema = z.strictObject({});

export type DuplicateStudyRequest = z.infer<typeof duplicateStudyRequestSchema>;

/** 201: the copy. */
export const duplicateStudyResponseSchema = z.object({
  studyId: z.uuid(),
  title: z.string(),
  revision: z.number().int().positive(),
  contentRevision: z.number().int().positive(),
  lastEventSequence: eventSequenceSchema,
});

export type DuplicateStudyResponse = z.infer<typeof duplicateStudyResponseSchema>;
