'use client';

import {
  type CreateNodeResponse,
  type DuplicateNodeResponse,
  NODE_LIMIT_EXCEEDED,
  NODE_TYPE_NAMES,
  NODE_UNCHANGED,
  type NodeDeleteResponse,
  type NodeResponse,
  type StudyNodeType,
  type UpdateNodeRequest,
} from '@bible-artisan/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import {
  addProblemText,
  isLifecycleRefusal,
  NODE_ADD_COPY,
  outcomeText,
  scriptureRequest,
  useAddNode,
} from '@/lib/add-node';
import { invalidateGraph } from '@/lib/graph';
import {
  duplicateNode,
  ESTABLISHED_TEXT,
  invalidateNodeChange,
  nodesQueryKey,
  updateNode,
} from '@/lib/nodes';
import { invalidateLibrary, studyQueryKey } from '@/lib/studies';
import { nodeCommandLabel, nodeKey, useUndoRecorder } from '@/lib/undo';
import { type DeleteOutcome, DeleteNodeDialog } from './delete-node-dialog';
import {
  codeOf,
  isLifecycle,
  type Problem,
  ProblemLine,
  statusOf,
  useFrozenRequest,
} from './relationship-controls';

/** Fixed copy for node detail's marker and duplicate actions (BIB-62, BIB-61). */
export const NODE_ACTION_COPY = {
  establishedHelp: 'You marked this as established in this study. It is not a universal claim.',
  mark: 'Mark as established by me',
  unmark: "Remove 'Established by me'",
  marked: 'Marked as established by me.',
  unmarked: "'Established by me' removed.",
  markConflict: 'This item changed somewhere else. Reload to see it.',
  markUnknown: "Couldn't confirm the change was saved. Retry won't save it twice.",
  markFailed: "Couldn't save the change.",
  editClears: "Saving changes clears 'Established by me'. You can mark it again after saving.",
  savedCleared: "Saved. 'Established by me' was cleared.",
  duplicateGone: 'This item is no longer in the study.',
} as const;

/** "Duplicated Conclusion. The copy has no relationships. It starts Tentative, …" */
export function duplicatedText(type: StudyNodeType, sourceEstablished: boolean): string {
  const extra =
    type === 'question'
      ? ' It starts Open.'
      : type === 'conclusion'
        ? " It starts Tentative, without 'Established by me'."
        : type === 'observation' && sourceEstablished
          ? " It isn't marked 'Established by me'."
          : '';
  return `Duplicated ${NODE_TYPE_NAMES[type]}. The copy has no relationships.${extra}`;
}

/** The "Established by me" marker as text, with what it means (PRD section 8). */
export function EstablishedMarker() {
  return (
    <p>
      <span className="chip">{ESTABLISHED_TEXT}</span>{' '}
      <span className="text-sm">{NODE_ACTION_COPY.establishedHelp}</span>
    </p>
  );
}

const buttonClass = 'btn btn-sm';

/**
 * An observation's "Mark as established by me" / "Remove 'Established by me'" (BIB-62): one PATCH
 * with `establishment` alone, its Idempotency-Key resent verbatim by Retry. Focus stays on the
 * button, which then shows its other label.
 */
export function ObservationMarkerButton({
  studyId,
  node,
  onAnnounce,
  onLocked,
  refetch,
}: {
  studyId: string;
  node: Extract<NodeResponse, { type: 'observation' }>;
  onAnnounce: (text: string) => void;
  onLocked: () => void;
  refetch: () => Promise<unknown>;
}) {
  const queryClient = useQueryClient();
  const established = node.establishedAt !== null;
  const [problem, setProblem] = useState<Problem | null>(null);
  const request = useFrozenRequest((body: UpdateNodeRequest, key: string) =>
    updateNode(studyId, node.id, body, key),
  );

  async function run(retry = false) {
    const attempt = retry
      ? request.retry()
      : request.send({
          expectedRevision: node.revision,
          establishment: established ? 'clear' : 'set',
        });
    if (!attempt) return;
    setProblem(null);
    const result = await attempt;
    if (result.ok || codeOf(result.error) === NODE_UNCHANGED) {
      await Promise.all([
        invalidateNodeChange(queryClient, studyId, node.id),
        invalidateLibrary(queryClient),
      ]);
      if (result.ok) onAnnounce(established ? NODE_ACTION_COPY.unmarked : NODE_ACTION_COPY.marked);
      return;
    }
    if (result.unknown) setProblem({ text: NODE_ACTION_COPY.markUnknown, retry: true });
    else if (isLifecycle(result.error)) onLocked();
    else if (statusOf(result.error) === 409) {
      setProblem({ text: NODE_ACTION_COPY.markConflict, reload: true });
    } else setProblem({ text: NODE_ACTION_COPY.markFailed });
  }

  return (
    <>
      <button
        type="button"
        aria-disabled={request.pending ? true : undefined}
        onClick={() => {
          if (!request.pending) void run();
        }}
        className={buttonClass}
      >
        {request.pending
          ? 'Saving…'
          : established
            ? NODE_ACTION_COPY.unmark
            : NODE_ACTION_COPY.mark}
      </button>
      {problem ? (
        <ProblemLine
          problem={problem}
          onRetry={() => void run(true)}
          onReload={() => {
            setProblem(null);
            void refetch();
          }}
        />
      ) : null}
    </>
  );
}

/**
 * "Duplicate <Type>" (BIB-61): a new node with this one's saved content and nothing else, on the
 * study's current revision with its own Idempotency-Key (Retry resends it verbatim after an
 * unknown outcome). The section selects the copy and announces it.
 */
export function DuplicateButton({
  studyId,
  node,
  studyRevision,
  established,
  onCopied,
  onLocked,
}: {
  studyId: string;
  node: NodeResponse;
  studyRevision: number;
  /** The source is "Established by me" (the copy never is). */
  established: boolean;
  onCopied: (id: string, studyRevision: number, announcement: string) => void;
  onLocked: () => void;
}) {
  const queryClient = useQueryClient();
  const [problem, setProblem] = useState<Problem | null>(null);
  const record = useUndoRecorder();
  const request = useFrozenRequest((body: { expectedRevision: number }, key: string) =>
    duplicateNode(studyId, node.id, body, key),
  );

  async function run(retry = false) {
    const attempt = retry ? request.retry() : request.send({ expectedRevision: studyRevision });
    if (!attempt) return;
    setProblem(null);
    const result = await attempt;
    if (result.ok) {
      const copy: DuplicateNodeResponse = result.value;
      record(
        {
          label: nodeCommandLabel('Duplicate', node.type),
          action: { op: 'deleteNode', nodeId: copy.id },
        },
        { [nodeKey(copy.id)]: copy.revision },
      );
      onCopied(copy.id, copy.studyRevision, duplicatedText(node.type, established));
      return;
    }
    const { error } = result;
    if (result.unknown) setProblem({ text: NODE_ADD_COPY.unknown, retry: true });
    else if (isLifecycle(error)) onLocked();
    else if (statusOf(error) === 409) {
      setProblem({ text: NODE_ADD_COPY.conflict('Duplicate') });
      void queryClient.invalidateQueries({ queryKey: studyQueryKey(studyId), exact: true });
    } else if (statusOf(error) === 404) {
      setProblem({ text: NODE_ACTION_COPY.duplicateGone });
      void queryClient.invalidateQueries({ queryKey: nodesQueryKey(studyId) });
      void invalidateGraph(queryClient, studyId);
    } else if (codeOf(error) === NODE_LIMIT_EXCEEDED) setProblem({ text: NODE_ADD_COPY.limit });
    else setProblem({ text: NODE_ADD_COPY.failed });
  }

  return (
    <>
      <button
        type="button"
        aria-disabled={request.pending ? true : undefined}
        onClick={() => {
          if (!request.pending) void run();
        }}
        className={buttonClass}
      >
        {request.pending ? (
          'Duplicating…'
        ) : (
          <>
            Duplicate <span className="sr-only">{NODE_TYPE_NAMES[node.type]}</span>
          </>
        )}
      </button>
      {problem ? <ProblemLine problem={problem} onRetry={() => void run(true)} /> : null}
    </>
  );
}

/**
 * A Scripture node's "Add a separate copy" (BIB-26's labeled duplicate, reachable from node detail
 * by BIB-61): the same Add with `explicit_duplicate` through `useAddNode`.
 */
export function ScriptureCopyButton({
  studyId,
  referenceId,
  label,
  studyRevision,
  onCopied,
  onLocked,
  onReload,
}: {
  studyId: string;
  referenceId: string;
  label: string;
  studyRevision: number;
  onCopied: (id: string, studyRevision: number, announcement: string) => void;
  onLocked: () => void;
  onReload: () => void;
}) {
  const add = useAddNode(studyId);
  const [problem, setProblem] = useState<Problem | null>(null);

  async function run(retry = false) {
    const request = retry
      ? add.retry()
      : add.send(scriptureRequest(referenceId, studyRevision, 'explicit_duplicate'), null);
    if (!request) return;
    setProblem(null);
    const result = await request;
    if (result.ok) {
      const node: CreateNodeResponse = result.node;
      onCopied(node.id, node.studyRevision, outcomeText(node, label));
      return;
    }
    if (isLifecycleRefusal(result.problem)) {
      onLocked();
      return;
    }
    if (result.problem.kind === 'conflict') onReload();
    setProblem({
      text: addProblemText(result.problem, NODE_ADD_COPY.separateCopy),
      retry: result.problem.kind === 'unknown',
    });
  }

  return (
    <>
      <button
        type="button"
        aria-disabled={add.pending ? true : undefined}
        onClick={() => {
          if (!add.pending) void run();
        }}
        className={buttonClass}
      >
        {NODE_ADD_COPY.separateCopy}
      </button>
      {problem ? <ProblemLine problem={problem} onRetry={() => void run(true)} /> : null}
    </>
  );
}

/**
 * "Delete item…" (BIB-31) in node detail: the dialog that says what it affects, then what went wrong
 * beside the button, if anything did.
 */
export function DeleteNodeButton({
  studyId,
  node,
  label,
  mainQuestionNodeId,
  onDeleted,
  onLocked,
  refetch,
}: {
  studyId: string;
  node: NodeResponse;
  label: string;
  mainQuestionNodeId: string | null;
  onDeleted: (result: NodeDeleteResponse, type: StudyNodeType, label: string) => void;
  onLocked: () => void;
  refetch: () => Promise<unknown>;
}) {
  const openerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  function closed(outcome: DeleteOutcome) {
    setOpen(false);
    if (outcome.kind === 'deleted') return onDeleted(outcome.result, node.type, label);
    if (outcome.kind === 'locked') return onLocked();
    openerRef.current?.focus();
    if (outcome.kind === 'refused') setProblem({ text: outcome.text });
    if (outcome.kind === 'refused' && outcome.changed) void refetch();
  }

  return (
    <>
      <button
        ref={openerRef}
        type="button"
        aria-haspopup="dialog"
        onClick={() => {
          setProblem(null);
          setOpen(true);
        }}
        className={buttonClass}
      >
        Delete item…
      </button>
      {problem ? <ProblemLine problem={problem} /> : null}
      {open ? (
        <DeleteNodeDialog
          studyId={studyId}
          node={{ id: node.id, type: node.type, revision: node.revision, label }}
          mainQuestionNodeId={mainQuestionNodeId}
          onClose={closed}
        />
      ) : null}
    </>
  );
}
