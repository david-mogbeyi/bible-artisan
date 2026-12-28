'use client';

import type { NodeSummary, StudyResponse } from '@bible-artisan/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useCallback, useState } from 'react';
import { useGraphViewStore } from '@/lib/graph-store';
import { studyQueryKey } from '@/lib/studies';
import { useUndoEvents } from '@/lib/undo';
import { AddFromDialog, type AddFromOutcome } from './add-from-dialog';

export const ADD_FROM_LOCKED =
  'This study was archived or moved to the trash somewhere else, so nothing was added.';

interface Adding {
  from: NodeSummary;
  /** What asked, which takes focus back when nothing was added. */
  opener: HTMLElement | null;
}

/**
 * "Add from here…", wherever an item is shown: the step panel, and the scene's quick actions,
 * the Add button beside the selected item, and a connection dropped on empty ground. `open` opens the dialog; `dialog` and `message`
 * (what was added, or why nothing was) are for the caller to show. The new item becomes the
 * selected one.
 */
export function useAddFrom({
  study,
  focusAfter,
}: {
  study: StudyResponse;
  /** Where focus goes once the new item is the selected one. */
  focusAfter: () => void;
}): {
  open: (from: NodeSummary, opener: HTMLElement | null) => void;
  dialog: ReactNode;
  message: ReactNode;
} {
  const queryClient = useQueryClient();
  const store = useGraphViewStore();
  const [adding, setAdding] = useState<Adding | null>(null);
  const [said, setSaid] = useState<{ text: string; alert: boolean } | null>(null);
  // Another change, or its undo, makes "Thought added …" old news.
  const forget = useCallback(() => setSaid(null), []);
  useUndoEvents('recorded', forget);
  useUndoEvents('settled', forget);

  function closed({ opener }: Adding, outcome: AddFromOutcome) {
    setAdding(null);
    if (outcome.kind === 'added') {
      setSaid({ text: outcome.text, alert: false });
      store.getState().select([outcome.nodeId], 'graph');
      return focusAfter();
    }
    if (opener?.isConnected) opener.focus();
    else focusAfter();
    if (outcome.kind === 'locked') {
      setSaid({ text: ADD_FROM_LOCKED, alert: true });
      void queryClient.invalidateQueries({ queryKey: studyQueryKey(study.id), exact: true });
    }
  }

  return {
    open: useCallback((from, opener) => {
      setSaid(null);
      setAdding({ from, opener });
    }, []),
    dialog: adding ? (
      <AddFromDialog
        study={study}
        from={adding.from}
        onClose={(outcome) => closed(adding, outcome)}
      />
    ) : null,
    message: said ? (
      <p role={said.alert ? 'alert' : 'status'} className="text-sm break-words">
        {said.text}
      </p>
    ) : null,
  };
}
