import { useSyncExternalStore } from 'react';

/** Kept in this browser, not in the account, as the theme is: screens differ. */
const STORAGE_KEY = 'bible-artisan.sidebar';
const COLLAPSED = 'collapsed';
/** This tab changed it; the browser tells only the other tabs. */
const CHANGED = 'bible-artisan:sidebar';

export function sidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === COLLAPSED;
  } catch {
    return false;
  }
}

export function collapseSidebar(collapsed: boolean): void {
  try {
    if (collapsed) window.localStorage.setItem(STORAGE_KEY, COLLAPSED);
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage blocked: there is nowhere to keep it, so the sidebar stays as it is.
  }
  window.dispatchEvent(new Event(CHANGED));
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(CHANGED, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(CHANGED, onChange);
    window.removeEventListener('storage', onChange);
  };
}

/** Whether the wide sidebar was collapsed to only the places. */
export function useSidebarCollapsed(): boolean {
  return useSyncExternalStore(subscribe, sidebarCollapsed, () => false);
}
