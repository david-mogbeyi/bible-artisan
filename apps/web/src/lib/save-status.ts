'use client';

import { useEffect, useId, useSyncExternalStore } from 'react';

/**
 * What the top bar says about saving, from the requests themselves: "Saving…" while a study write is
 * on its way, "Saved" only after the server confirmed the last one, "Not saved" when it failed, and
 * "Unsaved changes" while a form on the page holds work that has not been sent. It keeps counts and
 * flags only: no text, no ids.
 */
export type SaveStatus = 'idle' | 'saving' | 'saved' | 'failed' | 'unsaved';

let inFlight = 0;
let last: 'idle' | 'saved' | 'failed' = 'idle';
const unsaved = new Set<string>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

/** Writes to a study's content or layout. Where you are in it, visits and AI runs are not "saving". */
const SAVES = /^\/studies(?:\/(?!.*\/(?:view-state|activity|sessions|ai|exports)(?:\/|$)).*)?$/;

/** Called by `apiFetch` as a request starts; the returned function takes whether it succeeded. */
export function trackWrite(method: string | undefined, path: string): (ok: boolean) => void {
  if (!method || method === 'GET' || !SAVES.test(path.split('?')[0] ?? '')) return () => undefined;
  inFlight += 1;
  emit();
  return (ok) => {
    inFlight -= 1;
    last = ok ? 'saved' : 'failed';
    emit();
  };
}

function current(): SaveStatus {
  if (inFlight > 0) return 'saving';
  if (last === 'failed') return 'failed';
  return unsaved.size > 0 ? 'unsaved' : last;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSaveStatus(): SaveStatus {
  return useSyncExternalStore(subscribe, current, () => 'idle');
}

/** Says a form on the page holds unsent work, for as long as it does. */
export function useUnsavedWork(holds: boolean): void {
  const id = useId();
  useEffect(() => {
    if (!holds) return;
    unsaved.add(id);
    emit();
    return () => {
      unsaved.delete(id);
      emit();
    };
  }, [holds, id]);
}

/** For tests: forgets everything seen so far. */
export function resetSaveStatus(): void {
  inFlight = 0;
  last = 'idle';
  unsaved.clear();
  emit();
}
