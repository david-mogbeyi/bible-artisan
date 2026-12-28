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
/** What a saver that queues and retries by itself says (the scene's layout), by hook id. */
const reported = new Map<string, 'saving' | 'saved' | 'failed'>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

/**
 * Writes to a study's content. Where you are in it, visits and AI runs are not "saving"; the layout's
 * saver says for itself where it is (`useReportedSave`), as it also knows what it has not sent yet.
 */
const SAVES =
  /^\/studies(?:\/(?!.*\/(?:positions|view-state|activity|sessions|ai|exports)(?:\/|$)).*)?$/;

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
  const says = [...reported.values()];
  if (inFlight > 0 || says.includes('saving')) return 'saving';
  if (last === 'failed' || says.includes('failed')) return 'failed';
  if (unsaved.size > 0) return 'unsaved';
  return says.includes('saved') ? 'saved' : last;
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

/** Reports a saver's own state for as long as it is on the page; a failure stays until it is over. */
export function useReportedSave(state: 'idle' | 'saving' | 'saved' | 'failed'): void {
  const id = useId();
  useEffect(() => {
    if (state === 'idle') return;
    reported.set(id, state);
    emit();
    return () => {
      reported.delete(id);
      emit();
    };
  }, [id, state]);
}

/** Says a form on the page holds unsent work, for as long as it does; leaving then asks first. */
export function useUnsavedWork(holds: boolean): void {
  const id = useId();
  useEffect(() => {
    if (!holds) return;
    unsaved.add(id);
    emit();
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      unsaved.delete(id);
      emit();
    };
  }, [holds, id]);
}

/** Whether leaving now could lose work: unsent, on its way, or refused and still held by its saver. */
export function hasUnsavedWork(): boolean {
  const says = [...reported.values()];
  return inFlight > 0 || unsaved.size > 0 || says.includes('saving') || says.includes('failed');
}

/** For tests: forgets everything seen so far. */
export function resetSaveStatus(): void {
  inFlight = 0;
  last = 'idle';
  unsaved.clear();
  reported.clear();
  emit();
}
