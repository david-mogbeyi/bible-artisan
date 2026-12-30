import type { ExportScripture, NoteDocument } from '@bible-artisan/contracts';
import type { LiveGraph } from '../graph/graph-read.service';
import type { PathEvent } from '../thread/thread-read.service';

/**
 * Everything a published copy is worked out from: one study's rows at one committed moment, read
 * through the modules that own them (`PublicationService.material`). Plain data, so the rules in
 * `publication-settings.ts` and `publication-builder.ts` are pure functions of it and the
 * author's choices. All of it is private; only the builder decides what leaves.
 */
export interface PublicationMaterial extends LiveGraph {
  studyTitle: string;
  /** The visible path events, oldest first. */
  events: PathEvent[];
  /** In a duplicated study, the nodes that were AI's in the original. */
  copiedFromAi: readonly string[];
  /** By reference id. */
  passages: ReadonlyMap<string, ExportScripture>;
  /** Live notes on live nodes, oldest first. */
  notes: { id: string; nodeId: string; content: NoteDocument }[];
}

export type MaterialNode = LiveGraph['nodes'][number];
export type MaterialEdge = LiveGraph['edges'][number];
export type MaterialVersion = LiveGraph['versions'][number];
export type MaterialEvent = PathEvent;
