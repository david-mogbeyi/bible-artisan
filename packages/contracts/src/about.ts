import { z } from 'zod';
import { bibleEditionAttributionSchema } from './bible';

/** Other companies' services that a server can be set up to use. */
export const OUTSIDE_SERVICES = ['stytch', 'resend', 'google', 'anthropic'] as const;

export type OutsideService = (typeof OUTSIDE_SERVICES)[number];

/** `GET /about`: what the About and privacy page has to know about this server. */
export const aboutResponseSchema = z.object({
  /** Where to write for help; null when the server names no address. */
  supportEmail: z.email().nullable(),
  /** The outside services this server is set up to use, and no others. */
  services: z.array(z.enum(OUTSIDE_SERVICES)),
  /** Every translation offered, with its credit line. */
  translations: z.array(bibleEditionAttributionSchema),
});

export type AboutResponse = z.infer<typeof aboutResponseSchema>;
