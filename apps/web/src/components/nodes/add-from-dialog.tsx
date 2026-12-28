'use client';

import {
  type CreateEdgeRequest,
  type CreateNodeResponse,
  type EdgeType,
  isSymmetricEdgeType,
  NODE_TYPE_NAMES,
  type NodeSummary,
  requiresQuestionTarget,
  type StudyNodeType,
  type StudyResponse,
} from '@bible-artisan/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { outcomeText, useAddNode } from '@/lib/add-node';
import { createEdge, edgeSentence, invalidateEdgeChange } from '@/lib/edges';
import { invalidateGraph } from '@/lib/graph';
import { listItem, nodeOptionText, nodesQueryKey } from '@/lib/nodes';
import { invalidateLibrary, studyQueryKey } from '@/lib/studies';
import { edgeKey, useUndoRecorder } from '@/lib/undo';
import { AddNodeForm } from './add-node-form';
import { EDGE_RULE_COPY, TypeSelect, useFrozenRequest } from './relationship-controls';

/** A name at a sentence's end: a question keeps its own mark. */
const sentenceEnd = (name: string) => (/[?!…]$/.test(name) ? name : `${name}.`);

export const ADD_FROM_COPY = {
  title: 'Add from here',
  submit: 'Add and link',
  linking: 'Adding it to your study…',
  notLinked: (what: string) =>
    `${what} is in your study, but the link couldn't be confirmed. Trying again won't add it twice.`,
  tryLink: 'Try the link again',
  close: 'Leave it unlinked',
  linked: (what: string, from: string) => `${what} added and linked to ${sentenceEnd(from)}`,
  existing: (label: string, from: string) =>
    `${label} is already in this study. It is now linked to ${sentenceEnd(from)}`,
  unlinked: (what: string) => `${what} is in your study, but not linked. Use Connect to link them.`,
} as const;

/** A relationship between the item started from and the new one. */
export interface Link {
  type: EdgeType;
  /** From the item started from to the new one; false is the other way round. */
  outgoing: boolean;
}

/**
 * The relationship suggested for each kind of item: the plain way it follows from the other, and a
 * claim about neither (PRD section 12's neutral edges) unless the type itself is one. It is shown
 * as a sentence and can be changed before anything is added.
 */
export function suggestedLink(from: StudyNodeType, added: StudyNodeType): Link {
  if (added === 'question') return { type: 'raises_question', outgoing: true };
  if (added === 'conclusion') {
    return { type: from === 'question' ? 'answers' : 'inference_from', outgoing: false };
  }
  const refers = (type: StudyNodeType) => type === 'scripture' || type === 'source';
  if (refers(added) && !refers(from)) return { type: 'references', outgoing: true };
  if (refers(from) && !refers(added)) return { type: 'references', outgoing: false };
  return { type: 'related_to', outgoing: true };
}

/** Whether the relationship points to a question when its type has to. */
export function linkAllowed(link: Link, from: StudyNodeType, added: StudyNodeType): boolean {
  return !requiresQuestionTarget(link.type) || (link.outgoing ? added : from) === 'question';
}

export type AddFromOutcome =
  { kind: 'added'; nodeId: string; text: string } | { kind: 'cancelled' } | { kind: 'locked' };

/**
 * "Add from here…": the Add form with one more question, how the new item is linked to the one it
 * starts from. Adding is two requests, the item and then the relationship. If only the second
 * fails the item is kept, and the dialog stays to try the link again.
 *
 * Mounted while open. It never closes over a pending request.
 */
export function AddFromDialog({
  study,
  from,
  onClose,
}: {
  study: StudyResponse;
  from: NodeSummary;
  onClose: (outcome: AddFromOutcome) => void;
}) {
  const queryClient = useQueryClient();
  const titleId = useId();
  const previewId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  /** The relationship chosen for each type, kept while another type is looked at. */
  const [links, setLinks] = useState<Partial<Record<StudyNodeType, Link>>>({});
  const [linkError, setLinkError] = useState<string>();
  const [added, setAdded] = useState<{
    node: CreateNodeResponse;
    label: string | null;
    link: Link;
  } | null>(null);
  const [linkFailed, setLinkFailed] = useState<{ unknown: boolean } | null>(null);
  const [finishing, setFinishing] = useState(false);
  const record = useUndoRecorder();
  const add = useAddNode<string | null>(study.id);
  const edge = useFrozenRequest((body: CreateEdgeRequest, key: string) =>
    createEdge(study.id, body, key),
  );
  const busy = add.pending || edge.pending || finishing;
  const fromName = listItem(nodeOptionText(from));

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    // Opening focuses the first type; the chosen one is where the arrow keys start.
    dialog?.querySelector<HTMLInputElement>('input[type="radio"]:checked')?.focus();
  }, []);

  // The form, and whatever had focus in it, is gone once the item is added.
  const isAdded = added !== null;
  useEffect(() => {
    if (isAdded) stage.current?.focus();
  }, [isAdded]);

  const closing = useRef(false);
  function close(outcome: AddFromOutcome) {
    if (closing.current) return;
    closing.current = true;
    // Closed first, so the page outside is no longer inert when the caller moves focus there.
    dialogRef.current?.close();
    onClose(outcome);
  }

  /** What leaving means now: nothing was added, or an item that is still unlinked was. */
  const left = (): AddFromOutcome =>
    added
      ? {
          kind: 'added',
          nodeId: added.node.id,
          text: ADD_FROM_COPY.unlinked(nameOfAdded(added.node, added.label)),
        }
      : { kind: 'cancelled' };

  function cancel() {
    if (!busy) close(left());
  }

  /** The browser can close a dialog itself: it comes back while a request is pending. */
  function closedNatively() {
    if (closing.current) return;
    const dialog = dialogRef.current;
    if (!busy) close(left());
    else if (dialog?.isConnected && !dialog.open) dialog.showModal();
  }

  function onKeyDown(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    // Escape belongs to the dialog: the graph around it would otherwise clear its selection.
    event.stopPropagation();
    cancel();
  }

  const adopt = (revision: number) =>
    queryClient.setQueryData<StudyResponse>(studyQueryKey(study.id), (old) =>
      old && revision > old.revision ? { ...old, revision } : old,
    );

  async function created(node: CreateNodeResponse, label: string | null, link: Link) {
    adopt(node.studyRevision);
    setAdded({ node, label, link });
    if (node.id === from.id) {
      // The passage typed is the item started from: there is nothing to link.
      close({ kind: 'added', nodeId: node.id, text: outcomeText(node, label ?? from.label) });
      return;
    }
    await settleLink(
      edge.send(edgeRequest(node, link, node.studyRevision)),
      node,
      nameOfAdded(node, label),
    );
  }

  function edgeRequest(node: { id: string }, link: Link, expectedRevision: number) {
    const [sourceNodeId, targetNodeId] = link.outgoing ? [from.id, node.id] : [node.id, from.id];
    return { sourceNodeId, targetNodeId, type: link.type, expectedRevision };
  }

  async function settleLink(
    sent: ReturnType<typeof edge.send>,
    node: CreateNodeResponse,
    name: string,
  ) {
    if (!sent) return;
    setLinkFailed(null);
    setFinishing(true);
    const result = await sent;
    if (result.ok) {
      const made = result.value;
      adopt(made.studyRevision);
      // Undoing a new item takes its relationship with it. A passage that was already here stays,
      // so its new relationship is what is undone.
      if (node.outcome === 'focused_existing' && made.outcome === 'created') {
        record(
          { label: 'Connect nodes', action: { op: 'removeEdge', edgeId: made.id } },
          { [edgeKey(made.id)]: made.revision },
        );
      }
      await invalidateEdgeChange(queryClient, study.id, made);
    }
    // Read before closing, so the new item is there to be shown.
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: nodesQueryKey(study.id) }),
      queryClient.invalidateQueries({ queryKey: studyQueryKey(study.id), exact: true }),
      ...(result.ok
        ? []
        : [invalidateGraph(queryClient, study.id), invalidateLibrary(queryClient)]),
    ]);
    setFinishing(false);
    if (!result.ok) {
      setLinkFailed({ unknown: result.unknown });
      return;
    }
    close({
      kind: 'added',
      nodeId: node.id,
      text:
        node.outcome === 'focused_existing'
          ? ADD_FROM_COPY.existing(name, fromName)
          : ADD_FROM_COPY.linked(name, fromName),
    });
  }

  function tryLink() {
    if (!added || busy) return;
    const { node, label, link } = added;
    // An unknown outcome is asked about again word for word; a refusal is a new request.
    const sent = linkFailed?.unknown
      ? edge.retry()
      : edge.send(edgeRequest(node, link, Math.max(study.revision, node.studyRevision)));
    void settleLink(sent, node, nameOfAdded(node, label));
  }

  const linkOf = (type: StudyNodeType) => links[type] ?? suggestedLink(from.type, type);
  function chooseLink(type: StudyNodeType, link: Link) {
    setLinks((old) => ({ ...old, [type]: link }));
    setLinkError(undefined);
  }

  function linkFields(type: StudyNodeType) {
    const link = linkOf(type);
    const fresh = `the new ${NODE_TYPE_NAMES[type].toLowerCase()}`;
    const twoWay = isSymmetricEdgeType(link.type);
    return (
      <div className="well flex flex-col gap-2">
        <TypeSelect
          value={link.type}
          error={linkError}
          onChange={(value) => {
            if (!value) return;
            const same = { type: value, outgoing: link.outgoing };
            const turned = { type: value, outgoing: !link.outgoing };
            // Turned round by itself when only that way points to a question.
            const turn =
              !linkAllowed(same, from.type, type) && linkAllowed(turned, from.type, type);
            chooseLink(type, turn ? turned : same);
          }}
        />
        <p id={previewId} aria-live="polite" className="break-words">
          {link.outgoing
            ? edgeSentence(fromName, link.type, fresh)
            : edgeSentence(fresh, link.type, fromName)}
        </p>
        {twoWay ? null : (
          <button
            type="button"
            aria-describedby={previewId}
            onClick={() => chooseLink(type, { ...link, outgoing: !link.outgoing })}
            className="btn btn-sm self-start"
          >
            Swap direction
          </button>
        )}
      </div>
    );
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onKeyDown={onKeyDown}
      onCancel={(event) => {
        event.preventDefault();
        cancel();
      }}
      onClose={closedNatively}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[min(36rem,calc(100vw-2rem))] overflow-y-auto rounded-card border border-line bg-surface p-6 text-ink shadow-popover backdrop:bg-binding/50"
    >
      <h2 id={titleId} className="text-xl">
        {ADD_FROM_COPY.title}
      </h2>
      <p className="mt-1 mb-4 break-words text-muted">{fromName}</p>
      {added ? (
        <div ref={stage} tabIndex={-1} className="flex flex-col gap-3 outline-none">
          {linkFailed && !busy ? (
            <>
              <p role="alert">{ADD_FROM_COPY.notLinked(nameOfAdded(added.node, added.label))}</p>
              <div className="flex flex-wrap gap-3">
                <button type="button" onClick={tryLink} className="btn btn-primary btn-sm">
                  {ADD_FROM_COPY.tryLink}
                </button>
                <button type="button" onClick={cancel} className="btn btn-sm">
                  {ADD_FROM_COPY.close}
                </button>
              </div>
            </>
          ) : (
            <p role="status">{ADD_FROM_COPY.linking}</p>
          )}
        </div>
      ) : (
        <AddNodeForm
          study={study}
          request={add}
          framed={false}
          heading="What do you want to add?"
          submitLabel={ADD_FROM_COPY.submit}
          mayAdd={(type) => {
            if (linkAllowed(linkOf(type), from.type, type)) return true;
            setLinkError(EDGE_RULE_COPY.targetNotQuestion);
            return false;
          }}
          onCreated={(node, label) => void created(node, label, linkOf(node.type))}
          onCancel={cancel}
          onLocked={() => close({ kind: 'locked' })}
          onReload={() =>
            queryClient.invalidateQueries({ queryKey: studyQueryKey(study.id), exact: true })
          }
        >
          {linkFields}
        </AddNodeForm>
      )}
    </dialog>
  );
}

/** "Romans 2:15", or for anything but a passage its type: "Thought". */
function nameOfAdded(node: CreateNodeResponse, label: string | null): string {
  return label ?? NODE_TYPE_NAMES[node.type];
}
