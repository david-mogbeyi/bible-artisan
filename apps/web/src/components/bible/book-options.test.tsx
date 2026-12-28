import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BookOptions } from './book-options';

const book = (code: string, name: string) => ({ code, name, chapterCount: 1 });
const names = (group: string) =>
  within(screen.getByRole('group', { name: group }))
    .getAllByRole('option')
    .map((option) => option.textContent);

describe('BookOptions', () => {
  it('puts each book under its testament, in canon order', () => {
    render(
      <select aria-label="Book">
        <BookOptions
          books={[
            book('GEN', 'Genesis'),
            book('MAL', 'Malachi'),
            book('MAT', 'Matthew'),
            book('REV', 'Revelation'),
          ]}
        />
      </select>,
    );
    expect(names('Old Testament')).toEqual(['Genesis', 'Malachi']);
    expect(names('New Testament')).toEqual(['Matthew', 'Revelation']);
  });

  it('shows no empty testament', () => {
    render(
      <select aria-label="Book">
        <BookOptions books={[book('GEN', 'Genesis')]} />
      </select>,
    );
    expect(screen.getAllByRole('group')).toHaveLength(1);
    expect(names('Old Testament')).toEqual(['Genesis']);
  });
});
