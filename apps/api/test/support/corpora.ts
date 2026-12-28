import type { Database } from '../../src/database/database';
import {
  importCorpus,
  readCorpusArtifact,
} from '../../src/modules/bible-content/corpus/corpus-importer';
import { CORPUS_RELEASES } from '../../src/modules/bible-content/corpus/releases';

/**
 * Imports every translation the app ships with; one that is already there is left as it is. A spec
 * that empties the Bible tables of the shared test database must call this when it is done.
 */
export async function importCorpora(db: Database): Promise<void> {
  for (const release of CORPUS_RELEASES) {
    await importCorpus(db, readCorpusArtifact(release), release);
  }
}
