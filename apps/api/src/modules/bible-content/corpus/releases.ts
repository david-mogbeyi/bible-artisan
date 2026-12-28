import { ASV_RELEASE } from './asv-release';
import type { CorpusRelease } from './corpus';
import { ENGWEBP_RELEASE } from './engwebp-release';

/** Every translation this build ships with. `pnpm corpus:import` imports them in this order. */
export const CORPUS_RELEASES: readonly CorpusRelease[] = [ENGWEBP_RELEASE, ASV_RELEASE];
