'use client';

import {
  type Annotation,
  type BiblePassageResponse,
  type ConvertNodeResponse,
  type EdgeType,
  type GraphResponse,
  MAX_QUESTION_LENGTH,
  NODE_PREVIEW_LENGTH,
  NODE_ORIGIN_NAMES,
  NODE_PICTURES,
  NODE_STATUS_NAMES,
  type NodePicture,
  type NodeResponse,
  type NodeSummary,
  type StudyResponse,
} from '@bible-artisan/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, BookOpen, Check, HelpCircle, Pencil, Plus } from 'lucide-react';
import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { Attribution, usePassage } from '@/components/bible/bible-reader';
import { type CodePointRange, codePointRuns } from '@/components/bible/code-point-runs';
import {
  HIGHLIGHT_CLASS,
  highlightName,
  highlightRanges,
  useChapterHighlights,
} from '@/components/bible/study-highlights';
import { ChangeTypeButton, convertedText, useNodeConverted } from '@/components/nodes/change-type';
import { ProblemLine } from '@/components/nodes/relationship-controls';
import { useAddFrom } from '@/components/nodes/use-add-from';
import { useItemDeletion } from '@/components/nodes/use-item-deletion';
import { addProblemText, useAddNode } from '@/lib/add-node';
import { createEdge, edgeSentence, invalidateEdgeChange } from '@/lib/edges';
import { fetchGraph, graphQueryKey, invalidateGraph } from '@/lib/graph';
import { useGraphView, useGraphViewStore } from '@/lib/graph-store';
import {
  fetchNode,
  fetchNodeVersions,
  formatNodeTime,
  listItem,
  nodeOptionText,
  nodeQueryKey,
  nodesQueryKey,
  nodeStateText,
  nodeVersionsQueryKey,
} from '@/lib/nodes';
import { listNotes, notesQueryKey } from '@/lib/notes';
import { useUnsavedWork } from '@/lib/save-status';
import { NODE_PICTURE_NAMES, pictureSrc } from '@/lib/scene';
import { pairKey, type StudyStep } from '@/lib/steps';
import { invalidateLibrary, studyQueryKey } from '@/lib/studies';
import { changeNodePicture } from '@/lib/view-revision';
import { stepName, useCurrentStep, useGoToStep } from './study-path';

export const STEP_COPY = {
  loading: 'Loading the steps…',
  stepsFailed: "Couldn't load this study's steps.",
  empty: 'This study has no steps yet.',
  emptyHint:
    'Read a passage and add it, or write down your first question. Each one becomes a step.',
  askLabel: 'What do you want to ask next?',
  asked: 'Question added.',
  notLinked:
    'The question was added, but it could not be linked to this step. You can connect them from the scene.',
  pictureFailed: "The picture wasn't changed. Try again.",
  loadFailed: "Couldn't load this node.",
} as const;

/** A passage longer than this many verses is cut short here; the reader has all of it. */
const MAX_VERSES = 6;

/**
 * The side panel's first tab: the current step explained. What it is, the item in full (a passage's
 * text with the user's highlights, their notes on it, a conclusion's earlier version), what changed
 * at that step, and Back / Next. Then a way to ask the next question, and the study's questions.
 * Everything here is what was recorded; nothing is inferred.
 */
export function StepPanel({
  study,
  steps,
  onOpenItem,
  onRead,
  onOpenNote,
  onUnsavedChange,
}: {
  study: StudyResponse;
  steps: readonly StudyStep[];
  /** Opens the item's full detail, where it is edited. */
  onOpenItem: (nodeId: string) => void;
  /** Reads a passage in its chapter. */
  onRead: (referenceId: string) => void;
  onOpenNote: (noteId: string) => void;
  /** Whether a question is written but not added. */
  onUnsavedChange?: ((unsaved: boolean) => void) | undefined;
}) {
  const store = useGraphViewStore();
  const index = useCurrentStep(steps);
  const step = steps[index];
  const replaying = useGraphView((s) => s.replay !== null);
  const graph = useQuery({
    queryKey: graphQueryKey(study.id),
    queryFn: () => fetchGraph(study.id),
  });
  const editable = study.lifecycle === 'active';
  const panel = useRef<HTMLElement>(null);
  const deletion = useItemDeletion({ study, focusAfter: () => panel.current?.focus() });
  const addFrom = useAddFrom({ study, focusAfter: () => panel.current?.focus() });
  const refreshConverted = useNodeConverted(study.id);
  /** What "Change to…" did, shown while the node it made is the current one. */
  const [changed, setChanged] = useState<{ nodeId: string; text: string } | null>(null);
  const changedText = changed && changed.nodeId === step?.nodeId ? changed.text : null;
  const go = useGoToStep(steps);

  return (
    <div className="flex flex-col gap-3.5">
      <section
        ref={panel}
        tabIndex={-1}
        aria-label="Current step"
        className="step-card card flex flex-col gap-3.5 p-4 outline-none"
      >
        <p role="status" className="sr-only">
          {step
            ? `${changedText ? `${changedText} ` : ''}Step ${index + 1} of ${steps.length}: ${stepName(step)}, ${step.node.label}`
            : ''}
        </p>
        {deletion.message}
        {addFrom.message}
        {changedText ? <p className="text-sm break-words">{changedText}</p> : null}
        {step ? (
          <>
            <StepContent
              // A new step starts fresh: no picture chooser or message left from the last one.
              key={step.nodeId}
              study={study}
              graph={graph.data ?? null}
              step={step}
              latest={steps.findLastIndex((other) => other.nodeId === step.nodeId) === index}
              position={`Step ${index + 1} of ${steps.length}`}
              editable={editable}
              onRead={onRead}
              onOpenItem={onOpenItem}
              onOpenNote={onOpenNote}
              // Not while the study is being replayed: its steps are only being looked at.
              onAddFrom={
                editable && !replaying ? (opener) => addFrom.open(step.node, opener) : null
              }
              onDelete={editable && !replaying ? (opener) => deletion.ask(step.node, opener) : null}
              onConverted={(result, label) => {
                setChanged({
                  nodeId: result.id,
                  text: convertedText(result, label, graph.data?.nodes ?? []),
                });
                panel.current?.focus();
                store.getState().select([result.id], 'graph');
                refreshConverted(result);
              }}
            />
            <div className="flex gap-2.5">
              <button
                type="button"
                aria-label="Back to the previous step"
                disabled={index <= 0}
                onClick={() => go(index - 1)}
                className="btn"
              >
                <ArrowLeft aria-hidden="true" className="size-4" />
                Back
              </button>
              <button
                type="button"
                aria-label="Next step"
                disabled={index >= steps.length - 1}
                onClick={() => go(index + 1)}
                className="btn btn-primary flex-1"
              >
                Next
                <ArrowRight aria-hidden="true" className="size-4" />
              </button>
            </div>
          </>
        ) : graph.data?.nodes.length !== 0 ? (
          <p role="status">{graph.isError ? STEP_COPY.stepsFailed : STEP_COPY.loading}</p>
        ) : (
          <>
            <h2 className="text-xl">{STEP_COPY.empty}</h2>
            <p>{STEP_COPY.emptyHint}</p>
          </>
        )}
        {editable ? (
          // Out of the way during a replay, but still there: it may hold a half-written question.
          <div hidden={replaying}>
            <AskQuestion
              study={study}
              from={step?.node ?? null}
              onAsked={() => panel.current?.focus()}
              onUnsavedChange={onUnsavedChange}
            />
          </div>
        ) : null}
      </section>
      {deletion.dialog}
      {addFrom.dialog}
      <Questions
        nodes={graph.data?.nodes ?? []}
        currentId={step?.nodeId ?? null}
        onChoose={(nodeId) => store.getState().select([nodeId], 'graph')}
      />
    </div>
  );
}

function StepContent({
  study,
  graph,
  step,
  latest,
  position,
  editable,
  onRead,
  onOpenItem,
  onOpenNote,
  onAddFrom,
  onDelete,
  onConverted,
}: {
  study: StudyResponse;
  graph: GraphResponse | null;
  step: StudyStep;
  /** The item's latest step: an earlier one doesn't say why it changed later. */
  latest: boolean;
  position: string;
  editable: boolean;
  onRead: (referenceId: string) => void;
  onOpenItem: (nodeId: string) => void;
  onOpenNote: (noteId: string) => void;
  /** Adds an item linked to this one; null when nothing can be changed here. */
  onAddFrom: ((opener: HTMLElement) => void) | null;
  /** Asks before deleting the item; null when it can't be deleted here. */
  onDelete: ((opener: HTMLElement) => void) | null;
  onConverted: (result: ConvertNodeResponse, label: string) => void;
}) {
  const queryClient = useQueryClient();
  const { node } = step;
  const detail = useQuery({
    queryKey: nodeQueryKey(study.id, node.id),
    queryFn: () => fetchNode(study.id, node.id),
  });
  const data = detail.data ?? null;
  // The card below holds all of a long text, so its cut-off start isn't shown above it as well.
  // Until the text arrives, a label at the length limit is taken as cut, so it doesn't flash by.
  const shownInFull = data
    ? ownText(data) !== null && ownText(data) !== node.label.trim()
    : !detail.isError &&
      node.type !== 'scripture' &&
      node.type !== 'source' &&
      Array.from(node.label).length >= NODE_PREVIEW_LENGTH;
  const state = nodeStateText(node);
  const referenceId = data?.type === 'scripture' ? (data.reference?.id ?? null) : null;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-muted">
        <span>{position}</span>
        <span className="tag" style={{ background: `var(--color-node-${node.type}-soft)` }}>
          {stepName(step)}
        </span>
      </div>
      <div className="flex flex-col gap-1.5">
        <h2 className={shownInFull ? 'sr-only' : 'text-xl break-words'}>{node.label}</h2>
        <p className="text-[13px] text-muted">
          {[
            state,
            node.origin === 'ai' ? NODE_ORIGIN_NAMES.ai : null,
            formatNodeTime(step.occurredAt),
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </div>
      {detail.isError ? (
        <p role="alert" className="flex flex-wrap items-center gap-2 text-sm">
          {STEP_COPY.loadFailed}
          <button type="button" onClick={() => void detail.refetch()} className="link">
            Retry
          </button>
        </p>
      ) : null}
      {data?.type === 'scripture' && data.reference ? (
        <PassageCard study={study} referenceId={data.reference.id} />
      ) : null}
      {data ? <Words node={data} inFull={shownInFull} /> : null}
      {data?.type === 'conclusion' ? (
        <ConclusionWords
          studyId={study.id}
          nodeId={node.id}
          text={data.text}
          inFull={shownInFull}
          latest={latest}
        />
      ) : null}
      <StepNotes studyId={study.id} node={node} onOpenNote={onOpenNote} />
      <WhatChanged step={step} graph={graph} />
      <div className="flex flex-wrap gap-2">
        {referenceId ? (
          <button type="button" onClick={() => onRead(referenceId)} className="btn btn-sm">
            <BookOpen aria-hidden="true" className="size-4" />
            Read the chapter
          </button>
        ) : null}
        <button type="button" onClick={() => onOpenItem(node.id)} className="btn btn-sm">
          {editable ? <Pencil aria-hidden="true" className="size-4" /> : null}
          {editable ? 'Open and edit' : 'Open'}
          <span className="sr-only"> {node.label}</span>
        </button>
        {onAddFrom ? (
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={(event) => onAddFrom(event.currentTarget)}
            className="btn btn-sm"
          >
            <Plus aria-hidden="true" className="size-3.5" />
            Add from here…
            <span className="sr-only"> {node.label}</span>
          </button>
        ) : null}
        {editable && data ? (
          <ChangeTypeButton
            study={study}
            node={data}
            label={node.label}
            onConverted={onConverted}
            // Archived or trashed somewhere else: the refreshed study turns this panel read-only.
            onLocked={() =>
              void queryClient.invalidateQueries({ queryKey: studyQueryKey(study.id), exact: true })
            }
            refetch={() => detail.refetch()}
          />
        ) : null}
        {onDelete ? (
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={(event) => onDelete(event.currentTarget)}
            className="btn btn-sm"
          >
            Delete…
            <span className="sr-only"> {node.label}</span>
          </button>
        ) : null}
      </div>
      {node.type === 'scripture' && editable && graph ? (
        <PictureChooser studyId={study.id} node={node} graph={graph} />
      ) : null}
    </>
  );
}

/** The text a node's label is the start of; null for a passage or source, which has its own name. */
function ownText(node: NodeResponse): string | null {
  return node.type === 'scripture' || node.type === 'source' ? null : node.text.trim();
}

/** An observation's, thought's, question's or source's own words, when its heading isn't all of them. */
function Words({ node, inFull }: { node: NodeResponse; inFull: boolean }) {
  if (node.type === 'scripture') {
    return node.reference ? null : <p>This passage&apos;s translation is no longer available.</p>;
  }
  if (node.type === 'conclusion') return null;
  if (node.type === 'source') {
    const { excerpt } = node.source;
    return excerpt ? (
      <blockquote className="note-card m-0 break-words whitespace-pre-wrap">{excerpt}</blockquote>
    ) : null;
  }
  return inFull ? <p className="note-card break-words whitespace-pre-wrap">{node.text}</p> : null;
}

/** A conclusion in full, over the version it replaced (kept, so you can see what changed). */
function ConclusionWords({
  studyId,
  nodeId,
  text,
  inFull,
  latest,
}: {
  studyId: string;
  nodeId: string;
  text: string;
  /** The label is only the start of it, so it is shown here and not as the heading. */
  inFull: boolean;
  latest: boolean;
}) {
  const versions = useQuery({
    queryKey: nodeVersionsQueryKey(studyId, nodeId),
    queryFn: () => fetchNodeVersions(studyId, nodeId),
  });
  const items = versions.data?.items ?? [];
  // Newest first: the latest earlier version that says something else.
  const earlier = latest
    ? items.find((version) => version.statement.trim() !== text.trim())
    : undefined;
  const reason = latest ? (items[0]?.changeReason ?? null) : null;
  if (!inFull && !reason && !earlier) return null;
  return (
    <div className="note-card flex flex-col gap-2">
      {inFull ? <p className="break-words whitespace-pre-wrap">{text}</p> : null}
      {reason ? (
        <div>
          <p className="text-[13px] font-bold">Why it changed</p>
          <p className="break-words whitespace-pre-wrap">{reason}</p>
        </div>
      ) : null}
      {earlier ? (
        <p className="border-line-strong text-[13px] break-words whitespace-pre-wrap text-muted not-first:border-t not-first:border-dashed not-first:pt-2">
          Earlier: {earlier.statement}
        </p>
      ) : null}
    </div>
  );
}

/** The passage's own verses, verbatim, with the user's highlights marked and its attribution. */
function PassageCard({ study, referenceId }: { study: StudyResponse; referenceId: string }) {
  const passage = usePassage(referenceId);
  const shown = passage.data && !passage.isPlaceholderData ? passage.data : null;
  const highlights = useChapterHighlights(study, shown);
  if (passage.isError) {
    return (
      <p role="alert" className="flex flex-wrap items-center gap-2 text-sm">
        Couldn&apos;t load the passage.
        <button type="button" onClick={() => void passage.refetch()} className="link">
          Retry
        </button>
      </p>
    );
  }
  if (!shown) {
    return (
      <p role="status" className="verse-card text-muted">
        Loading the passage…
      </p>
    );
  }
  const verses = passageVerses(shown);
  const ranges: ReadonlyMap<number, CodePointRange<Annotation>[]> = highlights.data
    ? highlightRanges(shown, highlights.data.items)
    : new Map();
  const names = [
    ...new Set(
      verses.shown.flatMap(({ verse }) =>
        (ranges.get(verse) ?? []).map((range) => highlightName(range.key)),
      ),
    ),
  ];
  return (
    <figure className="m-0 flex flex-col gap-1.5">
      <blockquote className="verse-card m-0">
        {verses.shown.map(({ verse, text }) => (
          <span key={verse}>
            {verses.total > 1 ? (
              <sup className="mr-1 font-sans text-[11px] text-muted">
                <span className="sr-only">Verse </span>
                {verse}
              </sup>
            ) : null}
            {codePointRuns(text, ranges.get(verse) ?? []).map((run, i) => {
              const top = run.keys.at(-1);
              return top ? (
                <mark key={i} className={`text-ink ${HIGHLIGHT_CLASS[top.colorToken]}`}>
                  {run.text}
                </mark>
              ) : (
                <span key={i}>{run.text}</span>
              );
            })}{' '}
          </span>
        ))}
        {verses.total > verses.shown.length ? (
          <span className="block font-sans text-[13px] text-muted">
            {verses.total - verses.shown.length} more verses in the reader.
          </span>
        ) : null}
      </blockquote>
      <figcaption className="flex flex-col gap-0.5 text-[13px]">
        <span className="font-semibold">{shown.reference.label}</span>
        {names.length > 0 ? <span className="text-muted">{names.join('; ')}</span> : null}
        <Attribution edition={shown.edition} />
      </figcaption>
    </figure>
  );
}

/** The verses the reference covers in its first chapter, at most `MAX_VERSES` of them. */
function passageVerses(passage: BiblePassageResponse) {
  const { reference: r } = passage;
  const first = r.startChapter === passage.chapter ? r.startVerse : 1;
  const last = r.endChapter === passage.chapter ? r.endVerse : Infinity;
  const covered = passage.verses.filter(({ verse }) => verse >= first && verse <= last);
  return { shown: covered.slice(0, MAX_VERSES), total: covered.length };
}

/** The user's notes on this item (or on the same passage), each opening in the Notes tab. */
function StepNotes({
  studyId,
  node,
  onOpenNote,
}: {
  studyId: string;
  node: NodeSummary;
  onOpenNote: (noteId: string) => void;
}) {
  const notes = useQuery({
    queryKey: notesQueryKey(studyId, 'active'),
    queryFn: () => listNotes(studyId, 'active'),
  });
  const mine = (notes.data?.items ?? []).filter(({ target }) =>
    target?.kind === 'node'
      ? target.nodeId === node.id
      : target?.kind === 'scripture' &&
        target.reference !== null &&
        target.reference.id === node.referenceId,
  );
  if (mine.length === 0) return null;
  return (
    <ul className="flex flex-col gap-2">
      {mine.map((note) => (
        <li key={note.id} className="note-card">
          <p className="text-[13px] font-bold">Your note</p>
          <p className="line-clamp-6 break-words whitespace-pre-wrap">
            {note.preview || 'An empty note'}
          </p>
          <button
            type="button"
            onClick={() => onOpenNote(note.id)}
            className="link mt-1 text-[13px]"
          >
            Open this note
          </button>
        </li>
      ))}
    </ul>
  );
}

const CHANGES: ReadonlySet<EdgeType> = new Set(['contradicts']);

/** What this step added to the study, and the relationships made before the next one. */
function WhatChanged({ step, graph }: { step: StudyStep; graph: GraphResponse | null }) {
  const byId = new Map((graph?.nodes ?? []).map((node) => [node.id, node]));
  const pairs = new Set(step.links.map((link) => pairKey(link.nodeIds)));
  // The relationships as they stand now, in words. One since removed is no longer a change.
  const links = (graph?.edges ?? [])
    .filter((edge) => pairs.has(pairKey([edge.sourceNodeId, edge.targetNodeId])))
    .flatMap((edge) => {
      const source = byId.get(edge.sourceNodeId);
      const target = byId.get(edge.targetNodeId);
      if (!source || !target) return [];
      return [
        {
          id: edge.id,
          against: CHANGES.has(edge.type),
          text: edgeSentence(nodeOptionText(source), edge.type, nodeOptionText(target)),
        },
      ];
    });
  return (
    <div className="text-[13px]">
      <h3 className="!font-bold !tracking-normal text-muted">What changed</h3>
      <ul className="mt-1 flex flex-col gap-1.5">
        <Change sign={step.change ? '~' : '+'}>{step.text}</Change>
        {links.map((link) => (
          <Change key={link.id} sign={link.against ? '~' : '+'}>
            {link.text}
          </Change>
        ))}
      </ul>
    </div>
  );
}

function Change({ sign, children }: { sign: '+' | '~'; children: string }) {
  return (
    <li className="flex items-baseline gap-2.5">
      <span
        aria-hidden="true"
        className={`w-5 shrink-0 rounded text-center leading-5 font-extrabold ${
          sign === '+' ? 'bg-accent-soft text-accent-hover' : 'bg-node-scripture-soft text-warning'
        }`}
      >
        {sign}
      </span>
      <span className="min-w-0 break-words">{children}</span>
    </li>
  );
}

/** Another picture for a passage's block. Presentation only: the study's content does not change. */
function PictureChooser({
  studyId,
  node,
  graph,
}: {
  studyId: string;
  node: NodeSummary;
  graph: GraphResponse;
}) {
  const queryClient = useQueryClient();
  const chosen = graph.pictures.find((entry) => entry.nodeId === node.id)?.picture ?? null;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; alert: boolean } | null>(null);

  async function choose(picture: NodePicture | null) {
    if (busy || picture === chosen) return;
    setBusy(true);
    setMessage(null);
    try {
      await changeNodePicture(queryClient, studyId, node.id, picture);
      setMessage({ text: 'Picture changed.', alert: false });
    } catch {
      setMessage({ text: STEP_COPY.pictureFailed, alert: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="text-[13px]">
      <summary className="cursor-pointer font-semibold">Change the picture</summary>
      <div role="group" aria-label="Picture" className="mt-2 grid grid-cols-5 gap-1.5">
        {[null, ...NODE_PICTURES].map((picture) => {
          const name = picture ? NODE_PICTURE_NAMES[picture] : 'Open book';
          return (
            <button
              key={picture ?? 'book'}
              type="button"
              aria-pressed={picture === chosen}
              aria-label={name}
              title={name}
              aria-disabled={busy}
              onClick={() => void choose(picture)}
              className="grid aspect-square place-items-center rounded-control border border-line-strong bg-raise hover:bg-raise-hover aria-pressed:border-2 aria-pressed:border-accent aria-pressed:bg-(--color-current)"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- a small local picture */}
              <img
                src={pictureSrc('scripture', picture)}
                alt=""
                width={48}
                height={48}
                loading="lazy"
              />
            </button>
          );
        })}
      </div>
      <p role={message?.alert ? 'alert' : 'status'} className="mt-1">
        {message?.text ?? ''}
      </p>
    </details>
  );
}

/**
 * Asks the next question from where you are: a Question item, then a "raises the question"
 * relationship from the current step's item. If only the link fails, the question is kept and the
 * panel says so.
 */
function AskQuestion({
  study,
  from,
  onAsked,
  onUnsavedChange,
}: {
  study: StudyResponse;
  from: NodeSummary | null;
  /** The question is added and this form is about to go: the panel takes focus. */
  onAsked: () => void;
  onUnsavedChange?: ((unsaved: boolean) => void) | undefined;
}) {
  const store = useGraphViewStore();
  const queryClient = useQueryClient();
  const inputId = useId();
  // Following a link to another study and back must not lose a half-written question. It is kept in
  // this page's memory only, with the study's other data, so signing out drops it too.
  const draftKey = ['question-draft', study.id];
  const [text, setTextState] = useState(() => queryClient.getQueryData<string>(draftKey) ?? '');
  const [open, setOpen] = useState(text !== '');
  const setText = (next: string) => {
    setTextState(next);
    queryClient.setQueryDefaults(['question-draft'], { gcTime: Infinity });
    queryClient.setQueryData(draftKey, next);
  };
  const [problem, setProblem] = useState<{ text: string; retry?: boolean } | null>(null);
  const [linking, setLinking] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  /** Opened with a kept draft, the form takes no focus by itself. */
  const wasOpen = useRef(open);
  const add = useAddNode(study.id);
  const busy = add.pending || linking;
  // A half-written question survives moving to another step; it is linked to the step it is sent from.
  const unsaved = open && text.trim() !== '';
  useUnsavedWork(unsaved);
  useEffect(() => {
    onUnsavedChange?.(unsaved);
    return () => onUnsavedChange?.(false);
  }, [onUnsavedChange, unsaved]);

  useEffect(() => {
    if (open === wasOpen.current) return;
    if (open) input.current?.focus();
    else opener.current?.focus();
    wasOpen.current = open;
  }, [open]);

  async function settle(result: Awaited<ReturnType<typeof add.send>>) {
    if (!result) return;
    if (!result.ok) {
      setProblem({
        text: addProblemText(result.problem, 'Add question'),
        retry: result.problem.kind === 'unknown',
      });
      void queryClient.invalidateQueries({ queryKey: studyQueryKey(study.id), exact: true });
      return;
    }
    const { node } = result;
    let revision = node.studyRevision;
    let linked = true;
    if (from) {
      setLinking(true);
      try {
        const edge = await createEdge(
          study.id,
          {
            sourceNodeId: from.id,
            targetNodeId: node.id,
            type: 'raises_question',
            expectedRevision: revision,
          },
          crypto.randomUUID(),
        );
        revision = edge.studyRevision;
        await invalidateEdgeChange(queryClient, study.id, edge);
      } catch {
        linked = false;
      } finally {
        setLinking(false);
      }
    }
    queryClient.setQueryData<StudyResponse>(studyQueryKey(study.id), (old) =>
      old && revision > old.revision ? { ...old, revision } : old,
    );
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: nodesQueryKey(study.id) }),
      invalidateGraph(queryClient, study.id),
      invalidateLibrary(queryClient),
    ]);
    if (!linked) {
      setText('');
      setProblem({ text: STEP_COPY.notLinked });
      return;
    }
    // The new question is the next step: the panel, the path and the scene all move to it.
    setText('');
    wasOpen.current = false;
    setOpen(false);
    onAsked();
    store.getState().select([node.id], 'graph');
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const value = text.trim();
    if (value === '' || busy) return;
    setProblem(null);
    const sent = add.send(
      { type: 'question', text: value, expectedRevision: study.revision },
      null,
    );
    void sent?.then(settle);
  }

  if (!open) {
    return (
      <button
        type="button"
        ref={opener}
        onClick={() => {
          // Text kept from a Cancel is a draft again.
          setText(text);
          setOpen(true);
        }}
        className="btn self-start"
      >
        <HelpCircle aria-hidden="true" className="size-4" />
        Ask a new question
      </button>
    );
  }
  return (
    <form onSubmit={submit} className="well flex flex-col gap-2">
      <label htmlFor={inputId} className="font-bold">
        {STEP_COPY.askLabel}
      </label>
      <textarea
        id={inputId}
        ref={input}
        rows={2}
        value={text}
        maxLength={MAX_QUESTION_LENGTH}
        onChange={(event) => setText(event.target.value)}
        className="w-full"
      />
      {from ? (
        <p className="text-[13px] text-muted">It will be linked to {listItem(from.label)}.</p>
      ) : null}
      {problem ? (
        <ProblemLine
          problem={problem}
          onRetry={() => {
            setProblem(null);
            void add.retry()?.then(settle);
          }}
          onReload={() => undefined}
        />
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          aria-disabled={busy || text.trim() === ''}
          className="btn btn-sm btn-primary"
        >
          {busy ? 'Adding…' : 'Add question'}
        </button>
        <button
          type="button"
          onClick={() => {
            // Still here if it is opened again on this visit, but not carried to the next one.
            queryClient.setQueryData(draftKey, '');
            setOpen(false);
          }}
          className="btn btn-sm"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

/** Every question of the study with its status in words; choosing one goes to it. */
function Questions({
  nodes,
  currentId,
  onChoose,
}: {
  nodes: readonly NodeSummary[];
  currentId: string | null;
  onChoose: (nodeId: string) => void;
}) {
  const headingId = useId();
  const questions = nodes.filter((node) => node.type === 'question');
  return (
    <section aria-labelledby={headingId} className="step-questions card px-4 py-3.5">
      <h2 id={headingId} className="text-sm !font-bold !tracking-normal">
        Your questions
      </h2>
      {questions.length === 0 ? (
        <p className="mt-1.5 text-muted">None yet.</p>
      ) : (
        <ul className="mt-1.5 flex flex-col gap-0.5">
          {questions.map((question) => {
            const answered = question.status === 'answered';
            return (
              <li key={question.id}>
                <button
                  type="button"
                  aria-current={question.id === currentId ? 'true' : undefined}
                  onClick={() => onChoose(question.id)}
                  className="-mx-2 flex w-[calc(100%+1rem)] items-start gap-2.5 rounded-control px-2 py-1.5 text-left leading-snug hover:bg-subtle aria-[current=true]:bg-accent-soft"
                >
                  <span
                    aria-hidden="true"
                    className={`mt-px grid size-5 shrink-0 place-items-center rounded-md border ${
                      answered
                        ? 'border-accent bg-accent text-on-accent'
                        : 'border-line-strong bg-raise'
                    }`}
                  >
                    {answered ? <Check className="size-3.5" strokeWidth={3} /> : null}
                  </span>
                  <span className="min-w-0 break-words">
                    {question.label}
                    <span className="block text-[13px] text-muted">
                      {question.status ? NODE_STATUS_NAMES[question.status] : ''}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
