import type { BibleBookSummary } from '@bible-artisan/contracts';

/** The first book of the New Testament (USFM code): books come in canon order. */
const NEW_TESTAMENT_START = 'MAT';

/** A book select's options, under their testament. A select using them takes `select-books`. */
export function BookOptions({ books }: { books: BibleBookSummary[] }) {
  const start = books.findIndex((book) => book.code === NEW_TESTAMENT_START);
  const split = start === -1 ? books.length : start;
  return (
    <>
      <Testament name="Old Testament" books={books.slice(0, split)} />
      <Testament name="New Testament" books={books.slice(split)} />
    </>
  );
}

function Testament({ name, books }: { name: string; books: BibleBookSummary[] }) {
  if (books.length === 0) return null;
  return (
    <optgroup label={name}>
      {books.map((book) => (
        <option key={book.code} value={book.code}>
          {book.name}
        </option>
      ))}
    </optgroup>
  );
}
