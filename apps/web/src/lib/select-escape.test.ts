import { fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keepEscapeInOpenSelect } from './select-escape';

/** jsdom has no `:open`, so the select says whether its list is open. */
function setUp({ open, supported = true }: { open: boolean; supported?: boolean }) {
  vi.stubGlobal('CSS', { supports: () => supported });
  document.body.innerHTML = '<form><select><option>One</option></select></form>';
  const select = document.querySelector('select')!;
  Object.defineProperty(select, 'matches', {
    value: (selector: string) => selector === ':open' && open,
  });
  const formSaw = vi.fn();
  document.querySelector('form')!.addEventListener('keydown', (event) => void formSaw(event.key));
  return { option: document.querySelector('option')!, formSaw, stop: keepEscapeInOpenSelect() };
}

let stop = () => {};
afterEach(() => {
  stop();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('keepEscapeInOpenSelect', () => {
  it('keeps Escape from the form around an open list, and leaves closing it to the browser', () => {
    const page = setUp({ open: true });
    stop = page.stop;
    // fireEvent returns false when the default was prevented.
    expect(fireEvent.keyDown(page.option, { key: 'Escape' })).toBe(true);
    expect(page.formSaw).not.toHaveBeenCalled();
    fireEvent.keyDown(page.option, { key: 'ArrowDown' });
    expect(page.formSaw).toHaveBeenCalledExactlyOnceWith('ArrowDown');
  });

  it('lets Escape through when the list is closed', () => {
    const page = setUp({ open: false });
    stop = page.stop;
    fireEvent.keyDown(page.option, { key: 'Escape' });
    expect(page.formSaw).toHaveBeenCalledExactlyOnceWith('Escape');
  });

  it('does nothing in a browser that draws its own list', () => {
    const page = setUp({ open: true, supported: false });
    stop = page.stop;
    fireEvent.keyDown(page.option, { key: 'Escape' });
    expect(page.formSaw).toHaveBeenCalledExactlyOnceWith('Escape');
  });
});
