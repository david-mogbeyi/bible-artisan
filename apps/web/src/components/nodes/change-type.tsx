'use client';

import {
  type ConvertNodeRequest,
  type ConvertNodeResponse,
  type ConvertTarget,
  convertTargetSchema,
  EDGE_LIMIT_EXCEEDED,
  type GraphResponse,
  MAX_NODE_TEXT_LENGTH,
  MAX_QUESTION_LENGTH,
  NODE_LIMIT_EXCEEDED,
  NODE_TYPE_NAMES,
  type NodeResponse,
  type NodeSummary,
  OBSERVATION_KIND_NAMES,
  OBSERVATION_KINDS,
  type ObservationKind,
  requiresQuestionTarget,
  STUDY_NODE_TYPES,
  type StudyNodeType,
  type StudyResponse,
} from '@bible-artisan/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { deletionImpact } from '@/lib/deletion-impact';
import { edgeSentence, thisNode } from '@/lib/edges';
import { fetchGraph, graphQueryKey, invalidateGraph } from '@/lib/graph';
import { useGraphView } from '@/lib/graph-store';
import {
  convertNode,
  endSentence,
  listItem,
  nodeOptionText,
  nodesQueryKey,
  notAboutNodes,
} from '@/lib/nodes';
import { useUnsavedWork } from '@/lib/save-status';
import { pictureSrc } from '@/lib/scene';
import { invalidateLibrary, studyQueryKey } from '@/lib/studies';
import { nodeConvertRevisions, useUndoRecorder } from '@/lib/undo';
import {
  EMPTY_SOURCE,
  type FieldErrors,
  fieldErrorsOf,
  SourceFields,
  sourceInputOf,
  TextAreaField,
} from './node-fields';
import { PassageField, usePassageField } from './passage-field';
import {
  codeOf,
  isLifecycle,
  type Problem,
  ProblemLine,
  statusOf,
  useFrozenRequest,
} from './relationship-controls';

/** Fixed copy for "Change to…": types and counts, and node names the user already sees. */
export const CHANGE_TYPE_COPY = {
  open: 'Change to…',
  unsaved: 'Save or cancel your edit to this node first (Nodes tab), then change its type.',
  unresolved: 'Resolve the passage first.',
  tooLong: (type: StudyNodeType) =>
    `${withArticle(type, true)} holds at most ${MAX_QUESTION_LENGTH.toLocaleString('en-US')} characters. Shorten it here; the full text stays with the original.`,
  conflict: 'This node changed somewhere else, so nothing was changed. Reload it to start again.',
  gone: 'This node is no longer in the study.',
  // The caps refuse only a kept original: replacing it adds nothing.
  nodeLimit: 'This study holds the most nodes it can (2,000), so the original can’t be kept too.',
  edgeLimit:
    'This study holds the most relationships it can, so the original can’t be kept and linked.',
  unknown: "Couldn't confirm the change. Retry won't make it twice.",
  failed: "Couldn't change the node.",
} as const;

/** Text up to this long is worth trying as a passage ("Romans 8:28"). */
const MAX_PASSAGE_GUESS = 100;

const lower = (type: StudyNodeType) => NODE_TYPE_NAMES[type].toLowerCase();

/** A node of this type in a sentence: a Scripture node is "a passage". */
const noun = (type: StudyNodeType) => (type === 'scripture' ? 'passage' : lower(type));

/** "a thought", "an observation"; "A thought" to start a sentence. */
function withArticle(type: StudyNodeType, capital = false): string {
  const article = type === 'observation' ? 'an' : 'a';
  return `${capital ? article.charAt(0).toUpperCase() + article.slice(1) : article} ${noun(type)}`;
}

const count = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/** The node's own words, which another type can carry over (a passage or citation has none). */
const wordsOf = (node: NodeResponse): string | null =>
  node.type === 'scripture' || node.type === 'source' ? null : node.text;

/** What a type change did, in words, naming every relationship that did not move. */
export function convertedText(
  result: ConvertNodeResponse,
  label: string,
  nodes: readonly NodeSummary[],
): string {
  const { original } = result;
  const from = `${NODE_TYPE_NAMES[original.type]}: ${listItem(label)}`;
  if (!original.deleted) {
    return `Added ${withArticle(result.type)} derived from ${from}. The ${noun(original.type)} stays as it was.`;
  }
  const parts = [`Changed ${from} to ${withArticle(result.type)}.`];
  const moved = [
    result.movedEdgeCount > 0 ? count(result.movedEdgeCount, 'relationship') : null,
    result.movedNoteCount > 0 ? count(result.movedNoteCount, 'note') : null,
  ].filter(Boolean);
  if (moved.length > 0) parts.push(`${moved.join(' and ')} moved with it.`);
  if (result.droppedEdges.length > 0) {
    const names = result.droppedEdges.map((edge) => {
      const other = nodes.find((node) => node.id === edge.otherNodeId);
      return listItem(
        edgeSentence(
          other ? nodeOptionText(other) : 'another node',
          edge.type,
          thisNode(original.type),
        ),
      );
    });
    const they = names.length === 1 ? 'it' : 'they';
    parts.push(
      `${count(names.length, 'relationship')} didn't move, because ${they} must point to a question: ${endSentence(names.join('; '))}`,
    );
  }
  if (result.mainQuestionCleared) parts.push('The study has no main question now.');
  if (result.establishmentClearedNodeIds.length > 0) {
    parts.push(
      `'Established by me' was cleared on ${count(result.establishmentClearedNodeIds.length, 'conclusion')} left without evidence.`,
    );
  }
  parts.push(`The ${noun(original.type)} is in Deleted nodes.`);
  return parts.join(' ');
}

/**
 * Refreshes a study after a type change. Call it once the selection has left the original: a
 * replaced original's own queries are left alone, since they could only 404.
 */
export function useNodeConverted(studyId: string): (result: ConvertNodeResponse) => void {
  const queryClient = useQueryClient();
  return (result) => {
    queryClient.setQueryData<StudyResponse>(studyQueryKey(studyId), (old) =>
      old && result.studyRevision > old.revision ? { ...old, revision: result.studyRevision } : old,
    );
    void queryClient.invalidateQueries({
      queryKey: studyQueryKey(studyId),
      predicate: notAboutNodes(result.original.deleted ? [result.original.id] : []),
    });
    void invalidateLibrary(queryClient);
  };
}

interface ChangeTypeProps {
  study: Pick<StudyResponse, 'id' | 'mainQuestion' | 'startingReference'>;
  node: NodeResponse;
  label: string;
  onConverted: (result: ConvertNodeResponse, label: string) => void;
  onLocked: () => void;
  refetch: () => Promise<{ data: NodeResponse | undefined }>;
}

/**
 * "Change to…": a type never changes in place (PRD section 12), so this makes a new node of the
 * chosen type from this one, in one request. Unless the user keeps the original too, the new node
 * takes its place: relationships and notes move over and the original goes to Deleted nodes.
 */
export function ChangeTypeButton(props: ChangeTypeProps) {
  const { study, node, onConverted, onLocked, refetch } = props;
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  /**
   * What the open form starts from (null: closed): the node as it was then. A later version of it is
   * a 409, never overwritten, until Reload starts the form again from that version.
   */
  const [draft, setDraft] = useState<{ start: number; node: NodeResponse } | null>(null);
  const record = useUndoRecorder();
  const queryClient = useQueryClient();
  const unsaved = useGraphView((s) => s.unsavedNodeId === node.id);
  const [refused, setRefused] = useState(false);
  /** The node turned out to be gone. The lists catch up on closing, which can unmount this. */
  const gone = useRef(false);
  const request = useFrozenRequest((body: ConvertNodeRequest, key: string) =>
    convertNode(study.id, node.id, body, key),
  );

  const start = (from: NodeResponse) =>
    setDraft((current) => ({ start: (current?.start ?? 0) + 1, node: from }));

  function close() {
    if (request.pending) return;
    dialogRef.current?.close();
    setDraft(null);
    openerRef.current?.focus();
    if (!gone.current) return;
    gone.current = false;
    void queryClient.invalidateQueries({ queryKey: nodesQueryKey(study.id) });
    void invalidateGraph(queryClient, study.id);
  }

  return (
    <>
      <button
        ref={openerRef}
        type="button"
        aria-haspopup="dialog"
        onClick={() => {
          setRefused(unsaved);
          if (unsaved) return;
          start(node);
          dialogRef.current?.showModal();
        }}
        className="btn btn-sm"
      >
        {CHANGE_TYPE_COPY.open}
      </button>
      {refused && unsaved ? <ProblemLine problem={{ text: CHANGE_TYPE_COPY.unsaved }} /> : null}
      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          close();
        }}
        onCancel={(event) => {
          event.preventDefault();
          close();
        }}
        className="m-auto max-h-[calc(100dvh-2rem)] w-[min(36rem,calc(100vw-2rem))] overflow-y-auto rounded-card border border-line bg-surface p-6 shadow-popover text-ink backdrop:bg-binding/50"
      >
        <h2 id={titleId} className="text-xl">
          Change this {noun(node.type)} to…
        </h2>
        {draft ? (
          <ChangeTypeForm
            key={draft.start}
            {...props}
            node={draft.node}
            request={request}
            onCancel={close}
            onGone={() => {
              gone.current = true;
            }}
            onDone={(result) => {
              dialogRef.current?.close();
              setDraft(null);
              record(
                {
                  label: `Change ${lower(node.type)} to ${lower(result.type)}`,
                  action: result.original.deleted
                    ? { op: 'restoreInPlace', nodeId: node.id, replacedId: result.id }
                    : { op: 'deleteNode', nodeId: result.id },
                },
                nodeConvertRevisions(result),
              );
              onConverted(result, props.label);
            }}
            onLocked={() => {
              dialogRef.current?.close();
              setDraft(null);
              onLocked();
            }}
            onReload={() => void refetch().then(({ data }) => start(data ?? node))}
          />
        ) : null}
      </dialog>
    </>
  );
}

function ChangeTypeForm({
  study,
  node,
  label,
  request,
  onCancel,
  onGone,
  onDone,
  onLocked,
  onReload,
}: ChangeTypeProps & {
  request: ReturnType<typeof useFrozenRequest<ConvertNodeRequest, ConvertNodeResponse>>;
  onCancel: () => void;
  onGone: () => void;
  onDone: (result: ConvertNodeResponse) => void;
  onReload: () => void;
}) {
  const id = useId();
  const words = wordsOf(node);
  const [type, setType] = useState<StudyNodeType | null>(null);
  const [text, setText] = useState(words ?? '');
  const [observationKind, setObservationKind] = useState<ObservationKind | null>(null);
  const [source, setSource] = useState(EMPTY_SOURCE);
  /** What the user chose, or null while the suggestion for the chosen type stands. */
  const [keepChoice, setKeepChoice] = useState<boolean | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const firstType = useRef<HTMLInputElement>(null);
  const field = usePassageField(study.startingReference?.editionId ?? null, type === 'scripture');
  const { passage } = field;
  const graph = useQuery({
    queryKey: graphQueryKey(study.id),
    queryFn: () => fetchGraph(study.id),
  });
  const types = STUDY_NODE_TYPES.filter((option) => option !== node.type);
  const { kind: _kind, ...sourceTexts } = source;
  useUnsavedWork(
    text !== (words ?? '') ||
      ![words?.trim() ?? '', ''].includes(field.text.trim()) ||
      Object.values(sourceTexts).some((t) => t.trim() !== ''),
  );

  useEffect(() => {
    firstType.current?.focus();
  }, []);

  const hasText = type !== null && type !== 'scripture' && type !== 'source';
  const isStatement = type === 'question' || type === 'conclusion';
  const wholeTextIsPassage =
    words !== null && passage.state === 'resolved' && field.text.trim() === words.trim();
  // Replacing is suggested only when the new node carries the original's words.
  const carriesWords = words !== null && (hasText || (type === 'scripture' && wholeTextIsPassage));
  const keepOriginal = keepChoice ?? !carriesWords;

  function choose(next: StudyNodeType) {
    setType(next);
    setErrors({});
    setProblem(null);
    const passageGuess = words !== null && words.trim().length <= MAX_PASSAGE_GUESS;
    if (next === 'scripture' && passageGuess && field.text === '') void field.suggest(words);
  }

  /** The new node this draft makes, or null with the field errors shown. */
  function targetOf(): ConvertTarget | null {
    if (type === null) return null;
    let to: ConvertTarget;
    switch (type) {
      case 'scripture':
        if (passage.state !== 'resolved') {
          setErrors({ referenceId: CHANGE_TYPE_COPY.unresolved });
          return null;
        }
        to = { type, referenceId: passage.reference.id };
        break;
      case 'observation':
        if (observationKind === null) {
          setErrors({ observationKind: 'Choose a kind.' });
          return null;
        }
        to = { type, text, observationKind };
        break;
      case 'source':
        to = { type, source: sourceInputOf(source) };
        break;
      default:
        to = { type, text };
    }
    const parsed = convertTargetSchema.safeParse(to);
    if (!parsed.success) {
      setErrors(fieldErrorsOf(parsed.error.issues));
      return null;
    }
    setErrors({});
    return to;
  }

  async function run(retry = false) {
    let attempt: ReturnType<typeof request.send>;
    if (retry) attempt = request.retry();
    else {
      const to = targetOf();
      if (!to) return;
      attempt = request.send({ expectedRevision: node.revision, keepOriginal, to });
    }
    if (!attempt) return;
    setProblem(null);
    const result = await attempt;
    if (result.ok) {
      onDone(result.value);
      return;
    }
    const { error } = result;
    if (result.unknown) setProblem({ text: CHANGE_TYPE_COPY.unknown, retry: true });
    else if (isLifecycle(error)) onLocked();
    else if (statusOf(error) === 409) setProblem({ text: CHANGE_TYPE_COPY.conflict, reload: true });
    else if (statusOf(error) === 404) {
      setProblem({ text: CHANGE_TYPE_COPY.gone });
      onGone();
    } else if (codeOf(error) === NODE_LIMIT_EXCEEDED) {
      setProblem({ text: CHANGE_TYPE_COPY.nodeLimit });
    } else if (codeOf(error) === EDGE_LIMIT_EXCEEDED) {
      setProblem({ text: CHANGE_TYPE_COPY.edgeLimit });
    } else setProblem({ text: CHANGE_TYPE_COPY.failed });
  }

  const copyOf =
    type === 'scripture' && passage.state === 'resolved'
      ? graph.data?.nodes.find(
          (other) =>
            other.type === 'scripture' &&
            other.referenceId === passage.reference.id &&
            (keepOriginal || other.id !== node.id),
        )
      : undefined;
  const blocked = type === null || (type === 'scripture' && passage.state !== 'resolved');

  return (
    <form
      noValidate
      className="mt-2 flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!blocked && !request.pending) void run();
      }}
    >
      <p className="break-words">{nodeOptionText({ ...node, label })}</p>
      <fieldset className="flex flex-col gap-2">
        <legend className="font-medium">New type</legend>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-2">
          {types.map((option, index) => (
            <label key={option} className="pick">
              <input
                ref={index === 0 ? firstType : undefined}
                type="radio"
                name={`${id}-type`}
                value={option}
                checked={type === option}
                onChange={() => choose(option)}
              />
              {/* eslint-disable-next-line @next/next/no-img-element -- a small local picture */}
              <img src={pictureSrc(option)} alt="" width={28} height={28} className="-my-1" />
              {NODE_TYPE_NAMES[option]}
            </label>
          ))}
        </div>
      </fieldset>

      {type === 'scripture' ? (
        <>
          <PassageField field={field} error={errors.referenceId} />
          {copyOf ? (
            <p className="text-sm">
              {copyOf.label} is already in this study. This adds a separate copy of it.
            </p>
          ) : null}
        </>
      ) : null}
      {type === 'observation' ? (
        <fieldset
          className="flex flex-col gap-2"
          aria-describedby={errors.observationKind ? `${id}-kind-error` : undefined}
        >
          <legend className="font-medium">Kind</legend>
          <div className="flex flex-wrap gap-4">
            {OBSERVATION_KINDS.map((kind) => (
              <label key={kind} className="flex items-center gap-2">
                <input
                  type="radio"
                  name={`${id}-kind`}
                  value={kind}
                  checked={observationKind === kind}
                  onChange={() => setObservationKind(kind)}
                />
                {OBSERVATION_KIND_NAMES[kind]}
              </label>
            ))}
          </div>
          {errors.observationKind ? (
            <p id={`${id}-kind-error`} role="alert" className="text-accent">
              {errors.observationKind}
            </p>
          ) : null}
        </fieldset>
      ) : null}
      {hasText ? (
        <TextAreaField
          label={isStatement ? 'Statement' : 'Text'}
          value={text}
          onChange={setText}
          max={isStatement ? MAX_QUESTION_LENGTH : MAX_NODE_TEXT_LENGTH}
          error={errors.text}
        />
      ) : null}
      {isStatement && (words?.trim().length ?? 0) > MAX_QUESTION_LENGTH ? (
        <p className="text-sm">{CHANGE_TYPE_COPY.tooLong(type)}</p>
      ) : null}
      {type === 'source' ? (
        <SourceFields value={source} onChange={setSource} errors={errors} />
      ) : null}

      {type !== null ? (
        <div className="well flex flex-col gap-2 text-sm">
          <label className="flex items-center gap-2 font-medium">
            <input
              type="checkbox"
              checked={keepOriginal}
              onChange={(event) => setKeepChoice(event.target.checked)}
            />
            Keep the {noun(node.type)} too
          </label>
          <Consequences
            node={node}
            to={type}
            keepOriginal={keepOriginal}
            graph={graph.data ?? null}
            mainQuestionNodeId={study.mainQuestion?.nodeId ?? null}
          />
        </div>
      ) : null}

      {problem ? (
        <ProblemLine problem={problem} onRetry={() => void run(true)} onReload={onReload} />
      ) : null}
      <div className="flex flex-wrap justify-end gap-3">
        <button
          type="button"
          aria-disabled={request.pending ? true : undefined}
          onClick={onCancel}
          className="btn btn-sm"
        >
          Cancel
        </button>
        <button
          type="submit"
          aria-disabled={request.pending || blocked ? true : undefined}
          className="btn btn-primary btn-sm"
        >
          {request.pending ? 'Changing…' : type ? `Change to ${lower(type)}` : 'Change'}
        </button>
      </div>
    </form>
  );
}

/** What the change will do to the rest of the study, from the cached graph, before it is sent. */
function Consequences({
  node,
  to,
  keepOriginal,
  graph,
  mainQuestionNodeId,
}: {
  node: NodeResponse;
  to: StudyNodeType;
  keepOriginal: boolean;
  graph: GraphResponse | null;
  mainQuestionNodeId: string | null;
}) {
  const from = noun(node.type);
  const made = noun(to);
  const starts =
    to === 'question' ? ' starts Open' : to === 'conclusion' ? ' starts Tentative' : null;
  if (keepOriginal) {
    return (
      <p>
        The {from} stays as it is, with its relationships and notes. The new {made}
        {starts ? `${starts} and` : ''} is linked to it as “Derived from”.
      </p>
    );
  }
  const impact = graph ? deletionImpact(graph, node.id, mainQuestionNodeId) : null;
  const staying =
    to === 'question'
      ? []
      : (graph?.edges ?? []).filter(
          (edge) => edge.targetNodeId === node.id && requiresQuestionTarget(edge.type),
        );
  const established =
    (node.type === 'observation' || node.type === 'conclusion') && node.establishedAt !== null;
  return (
    <>
      <p>
        The new {made} takes its place
        {starts ? ` and${starts}` : ''}. Relationships and notes move to it. The {from} goes to
        Deleted nodes, where you can restore it.
      </p>
      {staying.length > 0 ? (
        <>
          <p>
            {staying.length === 1 ? "This relationship won't" : "These relationships won't"} move,
            because {staying.length === 1 ? 'it' : 'they'} must point to a question:
          </p>
          <ul className="list-disc pl-6">
            {staying.map((edge) => {
              const other = graph?.nodes.find((n) => n.id === edge.sourceNodeId);
              return (
                <li key={edge.id} className="break-words">
                  {edgeSentence(
                    other ? nodeOptionText(other) : 'Another node',
                    edge.type,
                    thisNode(node.type),
                  )}
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
      {established ? <p>It won&apos;t be marked &apos;Established by me&apos;.</p> : null}
      {impact?.isMainQuestion ? (
        <p>
          This is the study&apos;s main question. The study will have none until you choose one in
          study details.
        </p>
      ) : null}
      {impact?.isBranchRoot ? (
        <p>
          It starts a branch. The new {made} joins the branch, which is marked &apos;root
          deleted&apos;.
        </p>
      ) : null}
      {(impact?.duplicateCount ?? 0) > 0 ? (
        <p>Its oldest duplicate copy becomes the original.</p>
      ) : null}
    </>
  );
}
