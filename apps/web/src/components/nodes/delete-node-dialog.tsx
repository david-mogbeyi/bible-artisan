'use client';

import {
  NODE_TYPE_NAMES,
  type NodeDeleteResponse,
  type NodeStateRequest,
  type NodeSummary,
} from '@bible-artisan/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { deletionImpact } from '@/lib/deletion-impact';
import { fetchGraph, graphQueryKey, invalidateGraph } from '@/lib/graph';
import { deleteNode, nodesQueryKey } from '@/lib/nodes';
import { nodeCommandLabel, nodeDeleteRevisions, useUndoRecorder } from '@/lib/undo';
import {
  isLifecycle,
  type Problem,
  ProblemLine,
  statusOf,
  useFrozenRequest,
} from './relationship-controls';

/** Fixed copy for a deletion that didn't go through. */
export const DELETE_COPY = {
  unsaved: 'You have unsaved changes to it in the Nodes tab. They will be lost.',
  conflict: 'This node changed somewhere else. Review it, then delete again.',
  gone: 'This node was already deleted.',
  unknown: "Couldn't confirm the node was deleted. Retry won't delete it twice.",
  failed: "Couldn't delete the node.",
} as const;

/** How the dialog ended. Everything but `deleted` left the item where it was. */
export type DeleteOutcome =
  | { kind: 'deleted'; result: NodeDeleteResponse }
  | { kind: 'cancelled' }
  /** The study was archived or moved to the trash meanwhile. */
  | { kind: 'locked' }
  /** `changed`: somewhere else, so what is shown of the item is out of date. */
  | { kind: 'refused'; text: string; changed: boolean };

const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;

/**
 * Asks before deleting an item (BIB-31): a native modal dialog that says, before anything is sent,
 * what the deletion affects (computed from the cached graph snapshot), then one DELETE with the
 * item's revision and an Idempotency-Key. Shown for as long as it is mounted. Focus starts on
 * Cancel; Escape and Cancel are ignored while the request is pending.
 */
export function DeleteNodeDialog({
  studyId,
  node,
  mainQuestionNodeId,
  unsavedEdit = false,
  onClose,
}: {
  studyId: string;
  node: Pick<NodeSummary, 'id' | 'type' | 'revision' | 'label'>;
  mainQuestionNodeId: string | null;
  /** The Items tab holds an edit to this item that isn't saved. */
  unsavedEdit?: boolean;
  /** The dialog is closed by now: the caller unmounts it and says where focus goes. */
  onClose: (outcome: DeleteOutcome) => void;
}) {
  const queryClient = useQueryClient();
  const titleId = useId();
  const textId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const graph = useQuery({
    queryKey: graphQueryKey(studyId),
    queryFn: () => fetchGraph(studyId),
  });
  const record = useUndoRecorder();
  const request = useFrozenRequest((body: NodeStateRequest, key: string) =>
    deleteNode(studyId, node.id, body, key),
  );

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    cancelRef.current?.focus();
  }, []);

  /** Set once the dialog closes itself, so the `close` event its own `close()` fires is ignored. */
  const closing = useRef(false);

  function close(outcome: DeleteOutcome) {
    closing.current = true;
    dialogRef.current?.close();
    onClose(outcome);
  }

  function cancel() {
    if (!request.pending) close({ kind: 'cancelled' });
  }

  /** Browsers let a second Escape close a dialog whatever the page says. */
  function closedByBrowser() {
    if (closing.current) return;
    const dialog = dialogRef.current;
    if (request.pending) {
      // The answer still has somewhere to be shown.
      if (dialog?.isConnected && !dialog.open) dialog.showModal();
    } else close({ kind: 'cancelled' });
  }

  async function run(retry = false) {
    const attempt = retry ? request.retry() : request.send({ expectedRevision: node.revision });
    if (!attempt) return;
    setProblem(null);
    const outcome = await attempt;
    if (outcome.ok) {
      record(
        {
          label: nodeCommandLabel('Delete', node.type),
          action: { op: 'restoreNode', nodeId: node.id },
        },
        nodeDeleteRevisions(outcome.value),
      );
      return close({ kind: 'deleted', result: outcome.value });
    }
    const { error } = outcome;
    if (outcome.unknown) return setProblem({ text: DELETE_COPY.unknown, retry: true });
    if (isLifecycle(error)) return close({ kind: 'locked' });
    if (statusOf(error) === 409) {
      return close({ kind: 'refused', text: DELETE_COPY.conflict, changed: true });
    }
    if (statusOf(error) === 404) {
      void queryClient.invalidateQueries({ queryKey: nodesQueryKey(studyId) });
      void invalidateGraph(queryClient, studyId);
      return close({ kind: 'refused', text: DELETE_COPY.gone, changed: false });
    }
    close({ kind: 'refused', text: DELETE_COPY.failed, changed: false });
  }

  const impact = graph.data ? deletionImpact(graph.data, node.id, mainQuestionNodeId) : null;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={textId}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        // Not also the scene's Escape, which clears the selection.
        event.stopPropagation();
        cancel();
      }}
      onCancel={(event) => {
        event.preventDefault();
        cancel();
      }}
      onClose={closedByBrowser}
      className="m-auto max-w-md rounded-card border border-line bg-surface p-6 shadow-popover text-ink backdrop:bg-binding/50"
    >
      <h2 id={titleId} className="text-xl">
        Delete this node?
      </h2>
      <div id={textId} className="mt-2 flex flex-col gap-2">
        <p className="break-words">
          {NODE_TYPE_NAMES[node.type]}: {node.label}
        </p>
        {!impact ? (
          <p>
            {graph.isError
              ? "Couldn't check what else this affects. The node and its relationships will still be restorable."
              : 'Checking what this affects…'}
          </p>
        ) : null}
        {impact ? <ImpactText impact={impact} /> : null}
        {unsavedEdit ? <p>{DELETE_COPY.unsaved}</p> : null}
        <p>
          Notes attached to it stay, under Orphaned notes. You can restore it from Deleted nodes.
        </p>
      </div>
      {problem ? (
        <div className="mt-2">
          <ProblemLine problem={problem} onRetry={() => void run(true)} />
        </div>
      ) : null}
      <div className="mt-4 flex flex-wrap justify-end gap-3">
        <button
          ref={cancelRef}
          type="button"
          aria-disabled={request.pending ? true : undefined}
          onClick={cancel}
          className="btn btn-sm"
        >
          Cancel
        </button>
        <button
          type="button"
          aria-disabled={request.pending ? true : undefined}
          onClick={() => {
            if (!request.pending) void run();
          }}
          className="btn btn-primary btn-sm"
        >
          {request.pending ? 'Deleting…' : 'Delete'}
        </button>
      </div>
    </dialog>
  );
}

function ImpactText({ impact }: { impact: ReturnType<typeof deletionImpact> }) {
  const conclusions = impact.affectedConclusions;
  return (
    <>
      <p>
        {impact.edgeCount === 0
          ? 'It has no relationships.'
          : `Its ${plural(impact.edgeCount, 'relationship is', 'relationships are')} removed with it.`}
      </p>
      {conclusions.length > 0 ? (
        <>
          <p>{plural(conclusions.length, 'conclusion uses', 'conclusions use')} it as evidence:</p>
          <ul className="list-disc pl-6">
            {conclusions.map((c) => (
              <li key={c.node.id} className="break-words">
                Conclusion: {c.node.label}
                {c.leftWithoutEvidence ? ' — it will have no remaining evidence' : ''}
                {c.losesEstablished ? " and will lose 'Established by me'" : ''}
              </li>
            ))}
          </ul>
          <p>Your conclusions keep their status. Nothing is decided for you.</p>
        </>
      ) : null}
      {impact.isMainQuestion ? (
        <p>
          This is the study&apos;s main question. The study will have no main question until you
          choose one in study details.
        </p>
      ) : null}
      {impact.duplicateCount > 0 ? <p>Its oldest duplicate copy becomes the original.</p> : null}
      {impact.isBranchRoot ? (
        <p>
          It starts a branch. The branch stays, marked &apos;root deleted&apos;, until you restore
          it.
        </p>
      ) : null}
    </>
  );
}
