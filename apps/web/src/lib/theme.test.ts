import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  chooseTheme,
  followTheme,
  storedTheme,
  subscribeTheme,
  THEME_SCRIPT,
  THEME_STORAGE_KEY,
} from './theme';

/** The device's own setting, and a way to change it. */
function device(dark: boolean) {
  const query = Object.assign(new EventTarget(), { matches: dark });
  vi.stubGlobal('matchMedia', () => query);
  return (now: boolean) => {
    query.matches = now;
    query.dispatchEvent(new Event('change'));
  };
}
const shown = () => document.documentElement.dataset.theme;
/** As the browser runs it in <head>. */
const runScript = () => window.eval(THEME_SCRIPT) as unknown;

let stop = () => {};
beforeEach(() => {
  window.localStorage.clear();
  delete document.documentElement.dataset.theme;
});
afterEach(() => {
  stop();
  stop = () => {};
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('theme', () => {
  it.each([
    [null, false, 'light'],
    [null, true, 'light'],
    ['light', true, 'light'],
    ['dark', false, 'dark'],
    ['system', true, 'dark'],
    ['system', false, 'light'],
    ['purple', true, 'light'],
  ])(
    'shows %s on a device whose dark setting is %s as %s, before and after React',
    (kept, dark, expected) => {
      device(dark);
      if (kept) window.localStorage.setItem(THEME_STORAGE_KEY, kept);
      runScript();
      expect(shown()).toBe(expected);
      delete document.documentElement.dataset.theme;
      stop = followTheme();
      expect(shown()).toBe(expected);
    },
  );

  it('changes the page at once, and keeps the choice', () => {
    device(false);
    stop = followTheme();
    chooseTheme('dark');
    expect([shown(), storedTheme()]).toStrictEqual(['dark', 'dark']);
  });

  it('follows the device only when asked to', () => {
    const change = device(false);
    stop = followTheme();
    change(true);
    expect(shown()).toBe('light');
    chooseTheme('system');
    expect(shown()).toBe('dark');
    change(false);
    expect(shown()).toBe('light');
  });

  it('follows a choice made in another tab', () => {
    device(false);
    stop = followTheme();
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    window.dispatchEvent(new StorageEvent('storage', { key: THEME_STORAGE_KEY }));
    expect(shown()).toBe('dark');
  });

  it('stops when told to', () => {
    const change = device(false);
    const heard = vi.fn();
    subscribeTheme(heard)();
    followTheme()();
    chooseTheme('system');
    change(true);
    expect(heard).not.toHaveBeenCalled();
    expect(shown()).toBe('light');
  });

  it('stays light when the browser keeps nothing', () => {
    device(true);
    for (const method of ['getItem', 'setItem'] as const) {
      vi.spyOn(Storage.prototype, method).mockImplementation(() => {
        throw new Error('blocked');
      });
    }
    runScript();
    expect(shown()).toBe('light');
    stop = followTheme();
    chooseTheme('dark');
    expect([shown(), storedTheme()]).toStrictEqual(['light', 'light']);
  });
});
