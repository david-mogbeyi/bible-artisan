'use client';

import type { NodeSummary, StudyResponse } from '@bible-artisan/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useCallback, useState } from 'react';
import { useGraphViewStore } from '@/lib/graph-store';
import { invalidateNodeChange, notAboutNodes } from '@/lib/nodes';
import { invalidateLibrary, studyQueryKey } from '@/lib/studies';
import { useUndoEvents } from '@/lib/undo';
import { type DeleteOutcome, DeleteNodeDialog } from './delete-node-dialog';
import { deletedText } from './deleted-nodes';

export const ITEM_DELETION_COPY = {
  undo: 'Choose Undo to bring it back.',
  locked:
    'This study was archived or moved to the trash somewhere else, so the item was not deleted.',
} as const;

interface Asking {
  node: NodeSummary;
  /** The item's edit in the Items tab was unsaved when this was asked. */
  unsavedEdit: boolean;
  /** What asked, which takes focus back when nothing was deleted. */
  opener: HTMLElement | null;
}

/**
 * Deleting an item from outside its detail: the step panel's button, and the scene's Delete key and
 * quick actions. `ask` opens the confirmation; `dialog` and `message` (what was deleted, or why it
 * was not) are for the caller to show. Every item stays restorable, and Undo brings this one back.
 */
export function useItemDeletion({
  study,
  focusAfter,
}: {
  study: StudyResponse;
  /** Where focus goes when the item, and with it whatever asked, is gone. */
  focusAfter: () => void;
}): {
  ask: (node: NodeSummary, opener: HTMLElement | null) => void;
  dialog: ReactNode;
  message: ReactNode;
} {
  const queryClient = useQueryClient();
  const store = useGraphViewStore();
  const [asking, setAsking] = useState<Asking | null>(null);
  const [said, setSaid] = useState<{ text: string; alert: boolean } | null>(null);
  // Another change, or its undo, makes "Deleted …" old news.
  const forget = useCallback(() => setSaid(null), []);
  useUndoEvents('recorded', forget);
  useUndoEvents('settled', forget);

  function closed({ node, unsavedEdit, opener }: Asking, outcome: DeleteOutcome) {
    setAsking(null);
    if (outcome.kind === 'deleted') {
      const { selectedNodeIds, select } = store.getState();
      // 'list' also closes the item's detail when it holds an unsaved edit; an unsaved edit to any
      // other item stays open.
      if (selectedNodeIds.includes(node.id) || unsavedEdit) {
        select(
          selectedNodeIds.filter((id) => id !== node.id),
          unsavedEdit ? 'list' : 'canvas',
        );
      }
      void queryClient.invalidateQueries({
        queryKey: studyQueryKey(study.id),
        predicate: notAboutNodes([node.id]),
      });
      void invalidateLibrary(queryClient);
      const cleared = outcome.result.establishmentClearedNodeIds.length;
      setSaid({
        text: `${deletedText(node.type, node.label, cleared)} ${ITEM_DELETION_COPY.undo}`,
        alert: false,
      });
      return focusAfter();
    }
    if (opener?.isConnected) opener.focus();
    else focusAfter();
    if (outcome.kind === 'locked') {
      setSaid({ text: ITEM_DELETION_COPY.locked, alert: true });
      void queryClient.invalidateQueries({ queryKey: studyQueryKey(study.id), exact: true });
    } else if (outcome.kind === 'refused') {
      setSaid({ text: outcome.text, alert: true });
      if (outcome.changed) void invalidateNodeChange(queryClient, study.id, node.id);
    }
  }

  return {
    ask: (node, opener) => {
      setSaid(null);
      setAsking({ node, opener, unsavedEdit: store.getState().unsavedNodeId === node.id });
    },
    dialog: asking ? (
      <DeleteNodeDialog
        studyId={study.id}
        node={asking.node}
        mainQuestionNodeId={study.mainQuestion?.nodeId ?? null}
        unsavedEdit={asking.unsavedEdit}
        onClose={(outcome) => closed(asking, outcome)}
      />
    ) : null,
    message: said ? (
      <p role={said.alert ? 'alert' : 'status'} className="text-sm break-words">
        {said.text}
      </p>
    ) : null,
  };
}
