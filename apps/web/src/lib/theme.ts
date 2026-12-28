/** `system` follows the device. */
export const THEMES = ['light', 'dark', 'system'] as const;
export type Theme = (typeof THEMES)[number];

/** Kept in this browser, not in the account: a phone at night and a desk by day differ. */
export const THEME_STORAGE_KEY = 'bible-artisan.theme';
const DARK_QUERY = '(prefers-color-scheme: dark)';
/** This tab changed it; the browser tells only the other tabs. */
const CHANGED = 'bible-artisan:theme';

/**
 * Run in <head>, before anything is drawn, so a dark page never flashes white. It decides as
 * `applyTheme` does, and `globals.css` has the colors under `data-theme`.
 */
export const THEME_SCRIPT = `(function(){var t='light';try{t=localStorage.getItem('${THEME_STORAGE_KEY}')}catch(e){}document.documentElement.dataset.theme=t==='dark'||(t==='system'&&matchMedia('${DARK_QUERY}').matches)?'dark':'light'})()`;

export function storedTheme(): Theme {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return THEMES.find((theme) => theme === stored) ?? 'light';
  } catch {
    return 'light';
  }
}

function applyTheme(): void {
  const theme = storedTheme();
  const dark =
    theme === 'dark' || (theme === 'system' && window.matchMedia?.(DARK_QUERY).matches === true);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

export function chooseTheme(theme: Theme): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Storage blocked: there is nowhere to keep it, so the page stays as it is.
  }
  window.dispatchEvent(new Event(CHANGED));
}

/** Calls back when the choice changes, here or in another tab. For `useSyncExternalStore`. */
export function subscribeTheme(onChange: () => void): () => void {
  window.addEventListener(CHANGED, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(CHANGED, onChange);
    window.removeEventListener('storage', onChange);
  };
}

/** Keeps the page in the chosen theme while it is open, also when the device changes its own. */
export function followTheme(): () => void {
  const device = window.matchMedia?.(DARK_QUERY);
  const unsubscribe = subscribeTheme(applyTheme);
  device?.addEventListener('change', applyTheme);
  applyTheme();
  return () => {
    unsubscribe();
    device?.removeEventListener('change', applyTheme);
  };
}
