'use client';

import { useId, useSyncExternalStore } from 'react';
import { chooseTheme, storedTheme, subscribeTheme, type Theme, THEMES } from '@/lib/theme';

const LABELS: Record<Theme, string> = {
  light: 'Light',
  dark: 'Dark',
  system: 'Same as this device',
};

/** Light or dark. It changes at once and is kept in this browser, so there is nothing to save. */
export function AppearanceSettings() {
  const id = useId();
  const chosen = useSyncExternalStore(subscribeTheme, storedTheme, (): Theme => 'light');
  return (
    <section aria-labelledby={`${id}-heading`} className="card flex flex-col gap-3 p-5">
      <h2 id={`${id}-heading`} className="text-xl">
        Appearance
      </h2>
      <fieldset aria-describedby={`${id}-help`} className="flex flex-col gap-2">
        <legend className="sr-only">Colors</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {THEMES.map((theme) => (
            <label key={theme} className="flex items-center gap-2">
              <input
                type="radio"
                name={`${id}-theme`}
                value={theme}
                checked={chosen === theme}
                onChange={() => chooseTheme(theme)}
              />
              {LABELS[theme]}
            </label>
          ))}
        </div>
        <p id={`${id}-help`} className="text-sm text-muted">
          Only in this browser. Your other devices keep their own.
        </p>
      </fieldset>
    </section>
  );
}
