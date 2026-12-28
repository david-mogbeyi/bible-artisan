import { beforeAll, describe, expect, it } from 'vitest';
import { BookIndex, resolveParsedReference } from '../reference/book-index';
import { parseReference } from '../reference/parse-reference';
import { ASV_RELEASE } from './asv-release';
import {
  type ParsedCorpus,
  parseArtifact,
  readArtifact,
  sha256Hex,
  validateCorpus,
} from './corpus';
import { readCorpusArtifact } from './corpus-importer';
import { CORPUS_RELEASES } from './releases';
import { usfmBookCode } from './usfm';

/* The real artifact. As in the WEB's tests, no Scripture text is typed here. */
let corpus: ParsedCorpus;
let members: Map<string, Buffer>;
/** Raw USFM by book code, front matter left out. */
const sources = new Map<string, string>();

beforeAll(() => {
  const archive = readCorpusArtifact(ASV_RELEASE);
  members = readArtifact(archive, ASV_RELEASE);
  for (const [name, data] of members) {
    if (!name.endsWith('.usfm')) continue;
    const source = data.toString('utf8');
    const code = usfmBookCode(source);
    if (!ASV_RELEASE.ignoredBooks.includes(code)) sources.set(code, source);
  }
  corpus = parseArtifact(archive, ASV_RELEASE);
});

const verseText = (book: string, chapter: number, verse: number): string | undefined =>
  corpus.verses.find((v) => v.bookCode === book && v.chapter === chapter && v.verse === verse)
    ?.text;

describe('the pinned American Standard Version', () => {
  it('matches the committed artifact, and parses to the counts and checksums of the release', () => {
    expect(sha256Hex(readCorpusArtifact(ASV_RELEASE))).toBe(ASV_RELEASE.artifactSha256);
    expect(() => validateCorpus(corpus, ASV_RELEASE)).not.toThrow();
    expect([corpus.books.length, corpus.verses.length, corpus.superscriptions.length]).toEqual([
      66, 31102, 138,
    ]);
  });

  it('keeps every heading line of the source, and only them, as superscriptions', () => {
    const lines = [...sources].flatMap(([code, source]) =>
      Array.from(source.matchAll(/^\\(d|qc) /gm), (match) => `${code} ${match[1]}`),
    );
    const count = (line: string): number => lines.filter((l) => l === line).length;
    // Habakkuk's is the closing line of its last verse.
    expect([count('PSA d'), count('PSA qc'), count('HAB d'), lines.length]).toStrictEqual([
      116, 22, 1, 139,
    ]);
    const stanzas = corpus.superscriptions.filter((d) => d.chapter === 119);
    expect(stanzas.map((d) => d.beforeVerse)).toStrictEqual(
      Array.from({ length: 22 }, (_, i) => i * 8 + 1),
    );
  });

  it("ends Habakkuk's last verse with its closing line", () => {
    const line = /^\\d (.*)$/m.exec(sources.get('HAB') ?? '')?.[1] ?? '';
    const words = [...line.matchAll(/\\w ([^|]*)\|/g)].map((m) => m[1] ?? '');
    expect(words.length).toBeGreaterThan(3);
    expect(verseText('HAB', 3, 19)?.endsWith(`${words.at(-1)}.`)).toBe(true);
    for (const word of words) expect(verseText('HAB', 3, 19)).toContain(word);
  });

  it('keeps the words the translators supplied', () => {
    const [, supplied] = /\\v 11 .*?\\add ([^\\]*)\\add\*/s.exec(sources.get('GEN') ?? '') ?? [];
    expect(supplied).toMatch(/^[a-z]+$/);
    expect(verseText('GEN', 1, 11)?.split(' ')).toContain(supplied);
    expect(corpus.verses.some((v) => v.text.includes('\\'))).toBe(false);
  });

  it("quotes the publisher's notice verbatim from the artifact", () => {
    const html = members.get('copr.htm')?.toString('utf8') ?? '';
    const notice = html.replace(/<[^>]*>/g, ' ').replace(/[ \t\r\n]+/g, ' ');
    expect(notice).toContain(String(ASV_RELEASE.rightsRecord.notice));
    expect(notice).toContain('25 Dec 2026'); // the generation date used as sourceRelease
  });

  it('is imported after the World English Bible', () => {
    expect(CORPUS_RELEASES.map((r) => r.code)).toStrictEqual(['engwebp', 'engasv']);
  });
});

describe('references in the American Standard Version', () => {
  const resolve = (input: string) => {
    const counts = new Map<string, number[]>();
    for (const { bookCode, chapter } of corpus.verses) {
      const list = counts.get(bookCode) ?? [];
      list[chapter - 1] = (list[chapter - 1] ?? 0) + 1;
      counts.set(bookCode, list);
    }
    const books = corpus.books.map((b) => ({
      ...b,
      versesPerChapter: counts.get(b.code) ?? [],
    }));
    const found = resolveParsedReference(new BookIndex(books), parseReference(input));
    return found.outcome === 'resolved' ? found.label : found.outcome;
  };

  it("finds a book by this edition's own abbreviation", () => {
    const typed = ['Is. 40:1', 'Am 3', 'Ps. 23', '1 S. 3:4', '2 K 5', 'Dt. 6:4', 'Lk. 2', 'S S 1'];
    expect(typed.map(resolve)).toStrictEqual([
      'Isaiah 40:1',
      'Amos 3',
      'Psalms 23',
      '1 Samuel 3:4',
      '2 Kings 5',
      'Deuteronomy 6:4',
      'Luke 2',
      'Song of Solomon 1',
    ]);
  });

  it('leaves "is" and "am" on their own to be searched for as words', () => {
    expect(['is', 'am', 'Am.'].map(resolve)).toStrictEqual([
      'not_reference',
      'not_reference',
      'not_reference',
    ]);
  });
});
