'use client';

import {
  type ConvertNodeResponse,
  type CreateNodeResponse,
  NODE_TYPE_NAMES,
  type NodeRestoreResponse,
  type StudyResponse,
} from '@bible-artisan/contracts';
import { ItemSummary } from './node-type-style';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ProblemAlert, type ProblemCopy } from '@/components/bible/problem-alert';
import {
  addProblemText,
  isLifecycleRefusal,
  NODE_ADD_COPY,
  outcomeText,
  scriptureRequest,
  useAddNode,
} from '@/lib/add-node';
import { invalidateGraph } from '@/lib/graph';
import { useGraphView, useGraphViewStore } from '@/lib/graph-store';
import { listNodes, nodesQueryKey, notAboutNodes } from '@/lib/nodes';
import { invalidateLibrary, studyQueryKey } from '@/lib/studies';
import { useUnsavedWork } from '@/lib/save-status';
import { useUndoEvents } from '@/lib/undo';
import { AddNodeForm } from './add-node-form';
import { convertedText, useNodeConverted } from './change-type';
import {
  DeletedNodes,
  deletedText,
  restoredText,
  SkippedRelationships,
  useNodeRestore,
} from './deleted-nodes';
import { NodeDetail } from './node-detail';

/** The status after a delete (BIB-31): what was deleted, with Restore. */
interface DeletedStatus {
  nodeId: string;
  revision: number;
  label: string;
  text: string;
}

export const NODES_COPY = {
  loading: 'Loading nodes…',
  empty: 'No nodes yet. Add a passage, question, observation, thought, conclusion or source.',
  readOnly: 'This study is read-only, so its nodes are too.',
  locked:
    'This study was archived or moved to the trash somewhere else, so nothing was saved. Reload to see it.',
  held: "Your edit to this node isn't saved, so it stays open. Save or cancel it to follow the graph selection.",
} as const;

/** "Duplicate", the text badge a deliberate duplicate Scripture node carries (never color alone). */

/** A passage the study already held, focused instead of added again. */
interface Revisit {
  /** The focused existing node: the status shows only while it is the selected one. */
  nodeId: string;
  referenceId: string;
  label: string;
  /** The study revision the focus moved to: a copy is requested from at least this one. */
  studyRevision: number;
}

const LOAD_COPY: ProblemCopy = {
  notFound: "This study's nodes aren't available.",
  refused: "Couldn't load the nodes.",
  unavailable: "Couldn't load the nodes.",
};

/**
 * The study's typed graph nodes (BIB-25) as a plain, keyboard-first list with one open node's
 * detail; the canvas (BIB-28) and the Graph section's List View (BIB-29) share its selection. Each
 * entry says its type, origin, and status or kind in words, never by color alone. An active
 * study can add nodes and edit observations, thoughts and sources; an archived or trashed one is
 * read-only. Node text appears only in the page, never in the URL or browser storage.
 *
 * BIB-26: adding a passage the study already holds selects its node and says so, with "Add a
 * separate copy" for a deliberate duplicate; duplicates carry a "Duplicate" text badge. The page's
 * `?node=<id>` (an opaque id only) selects that node once the list has it, else is ignored.
 *
 * BIB-28: a selection change on the canvas (another node, blank space, Escape) never discards an
 * open edit with unsaved changes: that node's detail stays open, saying so, until it is saved or
 * cancelled. BIB-29: the same holds for List View's Open and Show and for Back / Forward.
 */
export function NodesSection({
  study,
  onReload,
  initialNodeId = null,
  restoredNodeId = null,
  addRequest = 0,
}: {
  study: StudyResponse;
  onReload: () => Promise<unknown>;
  /** From the page URL's `?node=`: untrusted, selected only if it is one of the listed nodes. */
  initialNodeId?: string | null;
  /**
   * The selection saved in the study's view state (BIB-34), restored on a plain visit (no
   * `?node=`) once the list has it: selected quietly, without taking focus or moving the canvas.
   */
  restoredNodeId?: string | null;
  /** Goes up each time Add item is pressed elsewhere on the page: the form opens, or takes focus. */
  addRequest?: number;
}) {
  const queryClient = useQueryClient();
  const headingId = useId();
  // Shared with the canvas (BIB-28): the last selected node is the one whose detail is open.
  const graphView = useGraphViewStore();
  const selectedId = useGraphView((s) => s.selectedNodeIds.at(-1) ?? null);
  const selectionSource = useGraphView((s) => s.selectionSource);
  // Whether the open detail's heading takes focus when it loads (the user asked to see it).
  const focusDetail = useGraphView((s) => s.focusDetail);
  const [adding, setAdding] = useState(false);
  /** The study revision a write was refused at for the study's lifecycle (BIB-22), if any. */
  const [lockedAt, setLockedAt] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [revisit, setRevisit] = useState<Revisit | null>(null);
  const [answeredAdd, setAnsweredAdd] = useState(addRequest);
  if (addRequest !== answeredAdd) {
    setAnsweredAdd(addRequest);
    setAnnouncement('');
    setRevisit(null);
    setAdding(true);
  }
  const addForm = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // A form that was already open keeps what is in it; it only takes focus.
    if (addRequest > 0) addForm.current?.querySelector<HTMLElement>('input:checked')?.focus();
  }, [addRequest]);
  /** The open detail's edit holds unsaved changes (NodeDetail's `onUnsavedChange`). */
  const [detailUnsaved, setDetailUnsaved] = useState(false);
  const [deletedStatus, setDeletedStatus] = useState<DeletedStatus | null>(null);
  /** What a type change did, shown while the node it made stays open. */
  const [changed, setChanged] = useState<{ nodeId: string; text: string } | null>(null);
  const [skipped, setSkipped] = useState<NodeRestoreResponse['skippedEdges']>([]);
  const deletedStatusRef = useRef<HTMLDivElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const returnToAdd = useRef(false);
  const lockedAlert = useRef<HTMLDivElement>(null);
  const focusLockedAlert = useRef(false);
  // Read-only until the study is reloaded (a reload brings a newer revision).
  const locked = lockedAt === study.revision;
  const editable = study.lifecycle === 'active' && !locked;
  const lock = () => setLockedAt(study.revision);
  /**
   * A lifecycle refusal from a control that unmounts with it (the Add node form, "Add a separate
   * copy", the Connect dialog): the section-level alert says why and takes focus, so focus is never
   * dropped.
   */
  const lockAndAlert = () => {
    focusLockedAlert.current = true;
    lock();
  };

  useUnsavedWork(detailUnsaved);

  useEffect(() => {
    if (!locked || !focusLockedAlert.current) return;
    focusLockedAlert.current = false;
    lockedAlert.current?.focus();
  }, [locked]);

  const nodes = useQuery({
    queryKey: nodesQueryKey(study.id),
    queryFn: () => listNodes(study.id),
  });

  // The `?node=` node (else the saved selection) becomes the shared selection once the list has
  // it. The saved selection is restored once, and only when nothing was picked first. Every new
  // `?node=` wins, also after a restore or a pick: a same-page link (the Study Thread's "Show in
  // study") changes only the URL. Clearing the selection later never brings either back.
  const appliedNodeParam = useRef<string | null>(null);
  const restoreDone = useRef(false);
  useEffect(() => {
    if (!nodes.data) return;
    const listed = (id: string) => nodes.data.items.some((node) => node.id === id);
    if (initialNodeId) {
      if (initialNodeId === appliedNodeParam.current) return;
      // On page load, a node picked while the list was loading stays picked.
      const onLoad = appliedNodeParam.current === null && !restoreDone.current;
      appliedNodeParam.current = initialNodeId;
      restoreDone.current = true;
      if (onLoad && graphView.getState().selectedNodeIds.length > 0) return;
      // Its heading takes focus when it opens (the user came to see it).
      if (listed(initialNodeId)) {
        graphView.getState().select([initialNodeId], 'list', { focusDetail: true });
      }
      return;
    }
    if (restoreDone.current || !restoredNodeId) return;
    restoreDone.current = true;
    if (graphView.getState().selectedNodeIds.length > 0 || !listed(restoredNodeId)) return;
    // A restore, like a canvas pick: no focus move, and the restored viewport stays as saved.
    graphView.getState().select([restoredNodeId], 'canvas');
  }, [graphView, initialNodeId, nodes.data, restoredNodeId]);

  useEffect(() => {
    if (adding || !returnToAdd.current) return;
    returnToAdd.current = false;
    addButton.current?.focus();
  }, [adding]);

  const select = (nodeId: string, focus: boolean) => {
    graphView.getState().select([nodeId], 'list', { focusDetail: focus });
    // The revisit status is about the node it focused: another node drops it.
    setRevisit((current) => (current && current.nodeId !== nodeId ? null : current));
  };
  const onFocused = useCallback(() => graphView.getState().detailFocused(), [graphView]);

  function cancelAdd() {
    returnToAdd.current = true;
    setAdding(false);
  }

  function created(node: CreateNodeResponse, label: string | null) {
    // Every outcome moved the study's revision: keep the cached study current.
    queryClient.setQueryData<StudyResponse>(studyQueryKey(study.id), (old) =>
      old && node.studyRevision > old.revision ? { ...old, revision: node.studyRevision } : old,
    );
    void queryClient.invalidateQueries({ queryKey: nodesQueryKey(study.id) });
    void invalidateGraph(queryClient, study.id);
    void invalidateLibrary(queryClient);
    setAdding(false);
    select(node.id, true);
    const passage = label ?? 'This passage';
    if (node.outcome === 'focused_existing' && node.referenceId) {
      // Announced in the section's live region (a newly mounted one may go unread) and shown
      // below with "Add a separate copy".
      setAnnouncement(outcomeText(node, passage));
      setRevisit({
        nodeId: node.id,
        referenceId: node.referenceId,
        label: passage,
        studyRevision: node.studyRevision,
      });
      return;
    }
    setRevisit(null);
    setAnnouncement(
      node.type === 'scripture' && label
        ? outcomeText(node, label)
        : `${NODE_TYPE_NAMES[node.type]} added`,
    );
  }

  /** A copy was made (BIB-61, or a Scripture duplicate from node detail): select and announce it. */
  function copied(id: string, studyRevision: number, text: string) {
    queryClient.setQueryData<StudyResponse>(studyQueryKey(study.id), (old) =>
      old && studyRevision > old.revision ? { ...old, revision: studyRevision } : old,
    );
    void queryClient.invalidateQueries({ queryKey: nodesQueryKey(study.id) });
    void invalidateGraph(queryClient, study.id);
    void invalidateLibrary(queryClient);
    setRevisit(null);
    setDeletedStatus(null);
    select(id, true);
    setAnnouncement(text);
  }

  const refreshConverted = useNodeConverted(study.id);
  /** This node was changed into another type: open the new one and say what moved. */
  function converted(result: ConvertNodeResponse, label: string) {
    const text = convertedText(result, label, items);
    setRevisit(null);
    setDeletedStatus(null);
    select(result.id, true);
    setChanged({ nodeId: result.id, text });
    setAnnouncement(text);
    refreshConverted(result);
  }

  useEffect(() => {
    if (deletedStatus) deletedStatusRef.current?.focus();
  }, [deletedStatus]);

  // An undo or redo reverses the last action: its status ("Observation added", "Deleted …" with
  // Restore) would contradict the "Undid: …" that replaces it.
  useUndoEvents(
    'settled',
    useCallback(() => {
      setAnnouncement('');
      setDeletedStatus(null);
      setChanged(null);
    }, []),
  );

  const restore = useNodeRestore({
    studyId: study.id,
    onLocked: lockAndAlert,
    onRestored: (result, label) => {
      setDeletedStatus(null);
      setSkipped(result.skippedEdges);
      select(result.id, true);
      setAnnouncement(restoredText(result, label, labelOf));
    },
  });

  const items = nodes.data?.items ?? [];
  // The open detail follows the selection, except that a selection change in the Graph section
  // (the canvas, List View, Back / Forward) keeps a detail with an unsaved edit open (`held`) until
  // the edit is saved or cancelled.
  const [openId, setOpenId] = useState<string | null>(selectedId);
  const held =
    openId !== null && openId !== selectedId && detailUnsaved && selectionSource !== 'list';
  if (openId !== selectedId && !held) setOpenId(selectedId);
  const shownId = held ? openId : selectedId;
  // Deleting it elsewhere warns about this edit, and "Change to…" here and on the Step tab waits for
  // it: either would leave the edit without a node.
  const unsavedNodeId = detailUnsaved ? shownId : null;
  useEffect(() => {
    graphView.getState().setUnsavedNode(unsavedNodeId);
    return () => graphView.getState().setUnsavedNode(null);
  }, [graphView, unsavedNodeId]);
  const labelOf = (nodeId: string) => items.find((node) => node.id === nodeId)?.label ?? null;

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <h2 id={headingId} className="text-xl">
        {nodes.data ? `Nodes (${items.length.toLocaleString('en-US')})` : 'Nodes'}
      </h2>
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
      {locked ? (
        <div
          role="alert"
          ref={lockedAlert}
          tabIndex={-1}
          className="flex flex-wrap items-center gap-3"
        >
          <p>{NODES_COPY.locked}</p>
          <button type="button" onClick={() => void onReload()} className="link">
            Reload
          </button>
        </div>
      ) : !editable ? (
        <p className="text-muted">{NODES_COPY.readOnly}</p>
      ) : null}

      {editable && !adding ? (
        <div>
          <button
            type="button"
            ref={addButton}
            onClick={() => {
              setAnnouncement('');
              setRevisit(null);
              setAdding(true);
            }}
            className="btn btn-sm btn-primary"
          >
            <Plus aria-hidden="true" className="size-4" />
            Add node
          </button>
        </div>
      ) : null}
      {editable && adding ? (
        <div ref={addForm}>
          <AddNodeForm
            study={study}
            onCreated={created}
            onCancel={cancelAdd}
            onLocked={lockAndAlert}
            onReload={onReload}
          />
        </div>
      ) : null}
      {editable && revisit && revisit.nodeId === shownId ? (
        <RevisitStatus
          key={`revisit:${revisit.nodeId}`}
          study={study}
          revisit={revisit}
          onCreated={(node) => created(node, revisit.label)}
          onLocked={lockAndAlert}
          onReload={onReload}
        />
      ) : null}

      {nodes.isError ? (
        <ProblemAlert error={nodes.error} copy={LOAD_COPY} onRetry={() => void nodes.refetch()} />
      ) : !nodes.data ? (
        <p role="status" className="text-muted">
          {NODES_COPY.loading}
        </p>
      ) : items.length === 0 ? (
        <p className="text-muted">{NODES_COPY.empty}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((node) => {
            return (
              <li key={node.id}>
                <button
                  type="button"
                  aria-pressed={shownId === node.id}
                  onClick={() => select(node.id, false)}
                  className="btn flex w-full !justify-start !p-2 text-left !font-normal"
                >
                  <ItemSummary node={node} />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <DeletedNodes studyId={study.id} editable={editable} restore={restore} />

      {skipped.length > 0 ? (
        <SkippedRelationships
          key={skipped.map((edge) => edge.edgeId).join()}
          studyId={study.id}
          edges={skipped}
          editable={editable}
          nameOf={(id) => {
            const node = items.find((item) => item.id === id);
            return node ? `${NODE_TYPE_NAMES[node.type]}: ${node.label}` : null;
          }}
          onDismiss={() => setSkipped([])}
          onLocked={lockAndAlert}
        />
      ) : null}

      {deletedStatus ? (
        <div
          role="status"
          ref={deletedStatusRef}
          tabIndex={-1}
          className="flex flex-wrap items-center gap-3"
        >
          <p className="break-words">{deletedStatus.text}</p>
          {editable ? (
            <button
              type="button"
              aria-disabled={restore.pending ? true : undefined}
              onClick={() =>
                restore.restore(deletedStatus.nodeId, deletedStatus.revision, deletedStatus.label)
              }
              className="btn btn-sm"
            >
              Restore
            </button>
          ) : null}
        </div>
      ) : null}

      {held ? (
        <p role="status" className="text-sm">
          {NODES_COPY.held}
        </p>
      ) : null}
      {changed && changed.nodeId === shownId ? <p className="break-words">{changed.text}</p> : null}
      {shownId ? (
        <NodeDetail
          key={shownId}
          studyId={study.id}
          nodeId={shownId}
          editable={editable}
          // A node picked on the canvas opens without taking focus from the canvas, and a held
          // edit keeps focus where the user is.
          focusOnLoad={
            !held && focusDetail && (selectedId === null || selectionSource !== 'canvas')
          }
          onFocused={onFocused}
          onSaved={(text) => setAnnouncement(text ?? 'Saved')}
          onLocked={lockAndAlert}
          labelOf={labelOf}
          onShowNode={(nodeId) => select(nodeId, true)}
          nodes={items}
          studyRevision={study.revision}
          onUnsavedChange={setDetailUnsaved}
          mainQuestion={study.mainQuestion}
          startingReference={study.startingReference}
          onConverted={converted}
          onAnnounce={setAnnouncement}
          onCopied={copied}
          onReload={() => void onReload()}
          hideScriptureCopy={editable && revisit?.nodeId === shownId}
          onDeleted={(result, type, label) => {
            graphView.getState().select([], 'list');
            setRevisit(null);
            setAnnouncement('');
            setDeletedStatus({
              nodeId: result.id,
              revision: result.revision,
              label,
              text: deletedText(type, label, result.establishmentClearedNodeIds.length),
            });
            void queryClient.invalidateQueries({
              queryKey: studyQueryKey(study.id),
              predicate: notAboutNodes([result.id]),
            });
            void invalidateLibrary(queryClient);
          }}
        />
      ) : null}
    </section>
  );
}

/**
 * The passage was already in the study, so its node was selected (BIB-26). Says so and offers a
 * deliberate duplicate: the same Add with `explicit_duplicate` through `useAddNode`, a new request
 * on the study's current revision with its own Idempotency-Key, which Retry resends verbatim after
 * an unknown outcome. A lifecycle refusal hands over to the section's alert (`onLocked`).
 */
function RevisitStatus({
  study,
  revisit,
  onCreated,
  onLocked,
  onReload,
}: {
  study: StudyResponse;
  revisit: Revisit;
  onCreated: (created: CreateNodeResponse) => void;
  onLocked: () => void;
  onReload: () => Promise<unknown>;
}) {
  const add = useAddNode(study.id);
  const [problem, setProblem] = useState<{ text: string; retry: boolean } | null>(null);

  async function addCopy(retry = false) {
    const request = retry
      ? add.retry()
      : add.send(
          scriptureRequest(
            revisit.referenceId,
            Math.max(study.revision, revisit.studyRevision),
            'explicit_duplicate',
          ),
          null,
        );
    if (!request) return;
    setProblem(null);
    const result = await request;
    if (result.ok) {
      onCreated(result.node);
      return;
    }
    const { problem: reason } = result;
    if (isLifecycleRefusal(reason)) {
      onLocked();
      return;
    }
    if (reason.kind === 'conflict') void onReload();
    setProblem({
      text: addProblemText(reason, NODE_ADD_COPY.separateCopy),
      retry: reason.kind === 'unknown',
    });
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <p>{NODE_ADD_COPY.focused(revisit.label)}</p>
        <button
          type="button"
          aria-disabled={add.pending ? true : undefined}
          onClick={() => void addCopy()}
          className="btn btn-sm"
        >
          {NODE_ADD_COPY.separateCopy}
        </button>
      </div>
      {problem ? (
        <div role="alert" className="flex flex-wrap items-center gap-3">
          <p>{problem.text}</p>
          {problem.retry ? (
            <button type="button" onClick={() => void addCopy(true)} className="link">
              Retry
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
