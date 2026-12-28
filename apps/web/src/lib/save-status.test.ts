import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  resetSaveStatus,
  trackWrite,
  useReportedSave,
  useSaveStatus,
  useUnsavedWork,
} from './save-status';

afterEach(() => act(() => resetSaveStatus()));

describe('save status', () => {
  it('says Saved only once every write in flight has been confirmed', () => {
    const { result } = renderHook(() => useSaveStatus());
    expect(result.current).toBe('idle');
    let first!: (ok: boolean) => void;
    let second!: (ok: boolean) => void;
    act(() => {
      first = trackWrite('PATCH', '/studies/s');
      second = trackWrite('POST', '/studies/s/nodes');
    });
    expect(result.current).toBe('saving');
    act(() => first(true));
    expect(result.current).toBe('saving');
    act(() => second(true));
    expect(result.current).toBe('saved');
  });

  it('says a failed write was not saved, until a later one is', () => {
    const { result } = renderHook(() => useSaveStatus());
    act(() => trackWrite('PATCH', '/studies/s')(false));
    expect(result.current).toBe('failed');
    act(() => trackWrite('PATCH', '/studies/s')(true));
    expect(result.current).toBe('saved');
  });

  it.each([
    ['GET', '/studies/s/graph'],
    [undefined, '/studies/s'],
    ['PATCH', '/studies/s/positions'],
    ['PATCH', '/studies/s/view-state'],
    ['POST', '/studies/s/activity'],
    ['POST', '/studies/s/ai/summary'],
    ['POST', '/studies/s/exports'],
    ['POST', '/auth/otp'],
  ])('does not count %s %s as saving', (method, path) => {
    const { result } = renderHook(() => useSaveStatus());
    act(() => void trackWrite(method, path));
    expect(result.current).toBe('idle');
  });

  it('keeps saying the layout is not saved when something else is', () => {
    const { result } = renderHook(() => useSaveStatus());
    const layout = renderHook(({ state }) => useReportedSave(state), {
      initialProps: { state: 'saving' as 'saving' | 'saved' | 'failed' },
    });
    expect(result.current).toBe('saving');
    layout.rerender({ state: 'failed' });
    act(() => trackWrite('POST', '/studies/s/nodes')(true));
    expect(result.current).toBe('failed');
    layout.rerender({ state: 'saved' });
    expect(result.current).toBe('saved');
  });

  it('says there are unsaved changes for as long as a form holds them', () => {
    const { result } = renderHook(() => useSaveStatus());
    const form = renderHook(({ holds }) => useUnsavedWork(holds), {
      initialProps: { holds: true },
    });
    expect(result.current).toBe('unsaved');
    form.rerender({ holds: false });
    expect(result.current).toBe('idle');
    form.rerender({ holds: true });
    form.unmount();
    expect(result.current).toBe('idle');
  });
});
