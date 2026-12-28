import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { clearLocalAccountData } from '@/lib/exports';
import { chooseTheme, storedTheme, THEME_STORAGE_KEY } from '@/lib/theme';
import { AppearanceSettings } from './appearance-settings';

const chosen = () =>
  screen
    .getAllByRole<HTMLInputElement>('radio')
    .filter((radio) => radio.checked)
    .map((radio) => radio.value);

describe('AppearanceSettings', () => {
  beforeEach(() => window.localStorage.clear());

  it('starts light and keeps what is chosen', () => {
    render(<AppearanceSettings />);
    expect(chosen()).toStrictEqual(['light']);
    screen.getByRole('group', {
      name: 'Colors',
      description: 'Only in this browser. Your other devices keep their own.',
    });

    fireEvent.click(screen.getByRole('radio', { name: 'Dark' }));
    expect(chosen()).toStrictEqual(['dark']);
    expect(storedTheme()).toBe('dark');

    fireEvent.click(screen.getByRole('radio', { name: 'Same as this device' }));
    expect(storedTheme()).toBe('system');
  });

  it('shows a choice made elsewhere', () => {
    render(<AppearanceSettings />);
    act(() => chooseTheme('dark'));
    expect(chosen()).toStrictEqual(['dark']);
  });

  it('is kept when signing out clears this browser, and leaves nothing when it was never changed', async () => {
    window.localStorage.setItem('something', 'private');
    await clearLocalAccountData();
    expect(window.localStorage).toHaveLength(0);

    chooseTheme('dark');
    window.localStorage.setItem('something', 'private');
    await clearLocalAccountData();
    expect({ ...window.localStorage }).toStrictEqual({ [THEME_STORAGE_KEY]: 'dark' });
  });
});
