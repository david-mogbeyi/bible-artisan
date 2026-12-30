'use client';

import type { PaneName, StudyResponse } from '@bible-artisan/contracts';
import { useQuery } from '@tanstack/react-query';
import { Pin, Share2 } from 'lucide-react';
import Link from 'next/link';
import { type ComponentProps, useCallback, useId, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { type OpenPassage, OpenPassageContext, PassageLink } from '@/components/bible/passage-link';
import type { ReadingHandle } from '@/components/bible/reading-pane';
import { ProblemAlert, type ProblemCopy } from '@/components/bible/problem-alert';
import { StudyInsights } from '@/components/ai/study-insights';
import { StudySummaryPanel } from '@/components/ai/study-summary';
import { ExportControls } from '@/components/exports/export-controls';
import { GraphSection } from '@/components/graph/graph-section';
import { UndoControls } from '@/components/graph/undo-controls';
import { NodesSection } from '@/components/nodes/nodes-section';
import { NotesPanel } from '@/components/notes/notes-panel';
import { RequireAuth } from '@/components/require-auth';
import { ThreadPanel } from '@/components/thread/thread-panel';
import { classifyError } from '@/lib/api-errors';
import { createStudyExport } from '@/lib/exports';
import { GraphViewProvider, useGraphViewStore } from '@/lib/graph-store';
import { fetchResume, resumeQueryKey } from '@/lib/resume';
import { publishHref } from '@/lib/publication';
import { useUnsavedWork } from '@/lib/save-status';
import { useShowItem } from '@/lib/show-item';
import { useStudySteps } from '@/lib/steps';
import { fetchStudy, studyQueryKey } from '@/lib/studies';
import { useEndSessionOnLeave } from '@/lib/study-session';
import { useNarrowViewport } from '@/lib/viewport';
import { StudyEditor } from './study-editor';
import { StudyLifecycleActions } from './study-lifecycle-actions';
import { StudyLimitsNotice } from './study-limits-notice';
import { StepPanel } from './step-panel';
import { StudyPath } from './study-path';
import { StudyReader } from './study-reader';
import { ViewStateSaver } from './view-state-saver';
import {
  FollowNodeDetail,
  PANE_OF_TAB,
  type WorkspaceTab,
  WorkspacePanel,
  WorkspaceTabList,
  WORKSPACE_TABS,
} from './workspace-tabs';

/** The saved open pane's tab (BIB-34). */
function savedTab(panes: Partial<Record<PaneName, boolean>> | null): WorkspaceTab | null {
  if (!panes) return null;
  return (
    WORKSPACE_TABS.find((tab) => {
      const pane = PANE_OF_TAB[tab];
      return pane !== undefined && panes[pane] === true;
    }) ?? null
  );
}

/** Tabs that only show things: choosing a step from one of them opens the Step tab. */
const READING_TABS: ReadonlySet<WorkspaceTab> = new Set(['summary', 'thread', 'study']);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function uuidOrNull(value: string | null): string | null {
  return value !== null && UUID.test(value) ? value.toLowerCase() : null;
}

const EXPORT_COPY: ProblemCopy = {
  notFound: "This study isn't available.",
  refused: "Couldn't export this study.",
  unavailable: "Couldn't export this study.",
};

const LOAD_COPY: ProblemCopy = {
  notFound: "This study isn't available.",
  refused: "Couldn't load this study.",
  unavailable: "Couldn't load this study.",
};

/**
 * `/studies/:id`: the study workspace (docs/superpowers/specs/2026-12-28-study-scene-design.md). In the middle the
 * study itself: its title, the illustrated scene (BIB-28) with undo and its tools, and the numbered
 * path through it. Beside it the side panel: the current step explained, reading, notes (BIB-23),
 * the list of nodes with their editing detail (BIB-25), the living summary with AI suggestions
 * (BIB-43/44/45), the Study Thread (BIB-32), and the study's own details, export and lifecycle
 * (BIB-19/20/22). Scene, path and panel share one selection. An archived or trashed study stays
 * readable but has no editing. A missing or another user's study, or one past its trash window,
 * shows the same neutral unavailable state.
 *
 * Below 900 px (BIB-38) the same three parts stack in one column. Every tab's panel stays mounted
 * at every width, so unsaved notes and edits survive a tab switch or a rotation across the
 * breakpoint.
 */
export function StudyPage() {
  const params = useParams<{ studyId: string }>();
  const studyId = params.studyId;
  return <RequireAuth>{() => <StudyView studyId={studyId} />}</RequireAuth>;
}

function StudyView({ studyId }: { studyId: string }) {
  const study = useQuery({
    queryKey: studyQueryKey(studyId),
    queryFn: () => fetchStudy(studyId),
    retry: false,
  });

  if (study.data) {
    return (
      <StudyDetails study={study.data} onReload={() => study.refetch({ throwOnError: true })} />
    );
  }

  if (study.isError) {
    const notFound = classifyError(study.error).kind === 'not_found';
    return (
      <main className="mx-auto flex max-w-2xl flex-col gap-4 px-4 py-12">
        {notFound ? (
          <>
            <h1 className="text-3xl">This study isn&apos;t available.</h1>
            <p className="text-muted">It may have been removed, or the link may be wrong.</p>
          </>
        ) : (
          <ProblemAlert error={study.error} copy={LOAD_COPY} onRetry={() => void study.refetch()} />
        )}
        <Link href="/" className="link">
          Go home
        </Link>
      </main>
    );
  }

  return (
    <main aria-busy="true" className="mx-auto flex max-w-2xl flex-col gap-4 px-4 py-12">
      <p role="status" className="text-muted">
        Loading the study…
      </p>
    </main>
  );
}

function StudyDetails({
  study,
  onReload,
}: {
  study: StudyResponse;
  onReload: () => Promise<unknown>;
}) {
  // The editor's and the open note's unsaved work, so archiving or trashing never silently
  // discards it (BIB-22, BIB-23).
  const [unsavedEdits, setUnsavedEdits] = useState(false);
  const [unsavedNote, setUnsavedNote] = useState(false);
  const [unsavedQuestion, setUnsavedQuestion] = useState(false);
  // `?node=<id>` (BIB-26, e.g. the reader's "Show in study"): an opaque id, selected if listed.
  const searchParams = useSearchParams();
  const nodeParam = searchParams.get('node');
  // `?branch=<id>` (BIB-34, Home's Resume): the branch shown alone, if it is one of the study's.
  const branchParam = uuidOrNull(searchParams.get('branch'));
  const showOriginal =
    study.originalQuestion !== null && study.originalQuestion.nodeId !== study.mainQuestion?.nodeId;
  const narrow = useNarrowViewport();
  const idBase = useId();
  // A link to a node (`?node=`) opens where its detail is: the Nodes tab.
  // Null until something opens a tab: then the saved pane (BIB-34), else Step, is shown.
  const [openedTab, setOpenedTab] = useState<WorkspaceTab | null>(nodeParam ? 'items' : null);
  /** The tab the user picked (saved as the open pane); null until they pick one. */
  const [pickedTab, setPickedTab] = useState<WorkspaceTab | null>(null);
  const pickTab = useCallback((next: WorkspaceTab) => {
    setOpenedTab(next);
    setPickedTab(next);
  }, []);
  // BIB-34: the saved view state (the same read as Home's resume card), restored once: the open
  // pane, the canvas viewport and the reader's passage. Best effort: without it the page opens
  // as before.
  const saved = useQuery({
    queryKey: resumeQueryKey(study.id),
    queryFn: () => fetchResume(study.id),
    retry: false,
  });
  const viewState = saved.data?.viewState ?? null;
  // A plain visit (no `?node=`) restores the saved selection too (PRD section 11): the one saved
  // when the page opened, never one this page saves later.
  const [restoredFrom, setRestoredFrom] = useState<string | null | undefined>(undefined);
  if (restoredFrom === undefined && !saved.isPending) {
    setRestoredFrom(nodeParam ? null : (viewState?.selectedNodeId ?? null));
  }
  const restoredNodeId = restoredFrom ?? null;
  // The saved pane is settled once too, so a pane picked in another browser tab never switches this
  // page. Not from a copy still being read again: that one can predate the last pane picked here.
  const paneNow = savedTab(viewState?.panes ?? null);
  const [restoredTab, setRestoredTab] = useState<WorkspaceTab | null | undefined>(undefined);
  if (restoredTab === undefined && !saved.isPending && !saved.isFetching) setRestoredTab(paneNow);
  // A link to a node, or a tab opened on this page, wins over the saved pane.
  const tab: WorkspaceTab =
    openedTab ?? (restoredTab === undefined ? paneNow : restoredTab) ?? 'step';
  // BIB-33: leaving the study ends this tab's session in it at once.
  useEndSessionOnLeave(study.id, study.lifecycle === 'active');
  const unsavedTabs = new Set<WorkspaceTab>();
  if (unsavedEdits) unsavedTabs.add('study');
  if (unsavedNote) unsavedTabs.add('notes');
  if (unsavedQuestion) unsavedTabs.add('step');
  useUnsavedWork(unsavedEdits || unsavedNote);
  const panel = { idBase, selected: tab };
  const openItems = useCallback(() => setOpenedTab('items'), []);
  // "Add item" over the scene opens the Items tab on its form (a new number per press).
  const [addRequest, setAddRequest] = useState(0);
  const openAddItem = useCallback(() => {
    setOpenedTab('items');
    setAddRequest((count) => count + 1);
  }, []);
  const openStep = useCallback(() => setOpenedTab('step'), []);
  const showStep = useCallback(
    () => setOpenedTab((open) => (READING_TABS.has(open ?? tab) ? 'step' : open)),
    [tab],
  );
  const { steps, loading: stepsLoading } = useStudySteps(study.id);
  // A passage opened anywhere on this page is read beside the scene.
  const reader = useRef<ReadingHandle>(null);
  const openPassage = useCallback<OpenPassage>((referenceId, origin) => {
    setOpenedTab('read');
    reader.current?.open(referenceId, origin);
  }, []);
  // BIB-53: a note cited by the summary opens in the Notes panel (a new object per request).
  const [noteRequest, setNoteRequest] = useState<{ noteId: string } | null>(null);
  const openCitedNote = useCallback((noteId: string) => {
    setOpenedTab('notes');
    setNoteRequest({ noteId });
  }, []);
  const lifecycle =
    study.lifecycle === 'archived'
      ? 'Archived'
      : study.lifecycle === 'trashed'
        ? 'In the trash'
        : 'In progress';
  const question = study.mainQuestion?.text ?? null;
  return (
    <main className="study-workspace">
      <OpenPassageContext value={openPassage}>
        <GraphViewProvider initialSoloBranchId={branchParam}>
          {/* BIB-34: saves the selection, branch, viewport and pane the user picks, for Resume. */}
          <ViewStateSaver
            studyId={study.id}
            active={study.lifecycle === 'active'}
            openedNodeId={uuidOrNull(nodeParam) ?? restoredNodeId}
            openedBranchId={branchParam}
            openPane={pickedTab ? (PANE_OF_TAB[pickedTab] ?? null) : null}
          />
          <FollowNodeDetail onOpen={openItems} />
          <div className="study-sheet">
            <header className="flex flex-wrap items-start justify-between gap-x-5 gap-y-2 px-1">
              <div className="min-w-0 flex-1 basis-72">
                <h1 className="text-2xl break-words">{study.title}</h1>
                {question && question.trim() !== study.title.trim() ? (
                  <p className="mt-1 line-clamp-2 break-words text-muted">{question}</p>
                ) : study.startingReference ? (
                  <p className="mt-1 text-muted">
                    A study that began at {study.startingReference.label}.
                  </p>
                ) : null}
              </div>
              {study.lifecycle === 'trashed' ? null : (
                <Link href={publishHref(study.id)} className="btn btn-sm order-1 no-underline">
                  <Share2 aria-hidden="true" className="size-3.5" />
                  Publish
                </Link>
              )}
              <ul aria-label="About this study" className="flex flex-wrap gap-1.5 pt-1">
                <li className="tag !bg-node-conclusion-soft">{lifecycle}</li>
                {steps.length > 0 ? (
                  <li className="tag">
                    {steps.length.toLocaleString('en-US')} {steps.length === 1 ? 'step' : 'steps'}
                  </li>
                ) : null}
                {study.pinned ? (
                  <li className="tag">
                    <Pin aria-hidden="true" className="size-3.5" />
                    Pinned
                  </li>
                ) : null}
                {study.tags.map((tag) => (
                  <li key={tag.name} className="tag">
                    {tag.name}
                  </li>
                ))}
              </ul>
            </header>
            {/* BIB-52: warnings from 80% of a safety cap, and what still works at one. */}
            <StudyLimitsNotice studyId={study.id} />
            <GraphSection
              study={study}
              onReload={onReload}
              savedViewport={viewState?.viewport ?? null}
              // Not known until the saved view state is read: the scene opens on it.
              openedNodeId={uuidOrNull(nodeParam) ?? restoredFrom}
              steps={steps}
              // BIB-63: undo / redo recent graph and content changes, there when the graph is empty
              // or shown as List View too.
              onAdd={openAddItem}
              tools={<UndoControls studyId={study.id} editable={study.lifecycle === 'active'} />}
            />
            <StudyPath steps={steps} loading={stepsLoading} onChoose={showStep} />
          </div>
          <div className="study-side">
            <WorkspaceTabList
              idBase={idBase}
              selected={tab}
              onSelect={pickTab}
              unsaved={unsavedTabs}
              narrow={narrow}
            />
            <div className="study-side-body">
              <WorkspacePanel {...panel} tab="step">
                <StepTab
                  study={study}
                  steps={steps}
                  onRead={(referenceId) => openPassage(referenceId, { kind: 'study' })}
                  onOpenNote={openCitedNote}
                  onUnsavedChange={setUnsavedQuestion}
                  onShow={openStep}
                />
              </WorkspacePanel>
              <WorkspacePanel {...panel} tab="read">
                <StudyReader
                  ref={reader}
                  study={study}
                  // BIB-34: where the reader was left, else the starting passage.
                  savedReferenceId={
                    saved.isPending
                      ? null
                      : (viewState?.readerReferenceId ?? study.startingReference?.id ?? null)
                  }
                  shown={tab === 'read'}
                />
              </WorkspacePanel>
              <WorkspacePanel {...panel} tab="notes">
                <div className="panel flex flex-col gap-4">
                  <NotesPanel
                    study={study}
                    onReload={onReload}
                    onUnsavedChange={setUnsavedNote}
                    openRequest={noteRequest}
                  />
                </div>
              </WorkspacePanel>
              <WorkspacePanel {...panel} tab="items">
                {/* BIB-25: the study's typed nodes, readable in every state. Its Add node form is
                  the canvas-free way to capture anything (BIB-38). */}
                <div className="panel flex flex-col gap-4">
                  <NodesSection
                    study={study}
                    onReload={onReload}
                    initialNodeId={nodeParam}
                    restoredNodeId={restoredNodeId}
                    addRequest={addRequest}
                  />
                </div>
              </WorkspacePanel>
              <WorkspacePanel {...panel} tab="summary">
                {/* BIB-43: the living summary; BIB-44/45: study-wide AI suggestions (collapsed).
                  Inside the graph view store, so a cited node opens its detail (BIB-53). */}
                <div className="panel flex flex-col gap-4">
                  <StudySummaryPanel
                    studyId={study.id}
                    active={study.lifecycle !== 'trashed'}
                    onOpenNote={openCitedNote}
                  />
                  <StudyInsights studyId={study.id} active={study.lifecycle === 'active'} />
                </div>
              </WorkspacePanel>
              <WorkspacePanel {...panel} tab="thread">
                {/* BIB-32: what happened in this study, newest first. */}
                <div className="panel flex flex-col gap-4">
                  <ThreadPanel study={study} />
                </div>
              </WorkspacePanel>
              <WorkspacePanel {...panel} tab="study">
                <section
                  aria-labelledby={`${idBase}-details`}
                  className="panel flex flex-col gap-5"
                >
                  <h2 id={`${idBase}-details`} className="text-xl">
                    About this study
                  </h2>
                  {study.description ? (
                    <p className="break-words whitespace-pre-wrap">{study.description}</p>
                  ) : null}
                  <dl className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <dt className="section-label mb-0.5">Starting passage</dt>
                      <dd>
                        {study.startingReference ? (
                          <PassageLink referenceId={study.startingReference.id} studyId={study.id}>
                            {study.startingReference.label}
                          </PassageLink>
                        ) : (
                          <span className="text-muted">None yet</span>
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt className="section-label mb-0.5">Tags</dt>
                      <dd>
                        {study.tags.length > 0 ? (
                          study.tags.map((tag) => tag.name).join(', ')
                        ) : (
                          <span className="text-muted">None yet</span>
                        )}
                      </dd>
                    </div>
                    <div className="sm:col-span-2">
                      <dt className="section-label mb-0.5">Main question</dt>
                      <dd className="break-words whitespace-pre-wrap">
                        {study.mainQuestion ? (
                          study.mainQuestion.text
                        ) : (
                          <span className="text-muted">None yet</span>
                        )}
                      </dd>
                    </div>
                    {showOriginal && study.originalQuestion ? (
                      <div className="sm:col-span-2">
                        <dt className="section-label mb-0.5">Original question</dt>
                        <dd className="break-words whitespace-pre-wrap">
                          {study.originalQuestion.text}
                        </dd>
                      </div>
                    ) : null}
                  </dl>
                  {study.pinned ? <p className="text-sm text-muted">Pinned study</p> : null}
                  {/* Read-only while archived or in the trash: the server refuses edits then
                    anyway. Archive and Move to trash wait while the editor holds unsaved work. */}
                  {study.lifecycle === 'active' ? (
                    <StudyEditor
                      study={study}
                      onReload={onReload}
                      onUnsavedChange={setUnsavedEdits}
                    />
                  ) : null}
                  <ExportControls
                    label="Export this study"
                    description="Saved changes only. The download link works for 15 minutes; the file is kept for 24 hours."
                    create={(format, idempotencyKey) =>
                      createStudyExport(study.id, format, idempotencyKey)
                    }
                    copy={EXPORT_COPY}
                  />
                  <StudyLifecycleActions
                    study={study}
                    onReload={onReload}
                    unsavedEdits={unsavedEdits || unsavedNote || unsavedQuestion}
                  />
                </section>
              </WorkspacePanel>
            </div>
          </div>
        </GraphViewProvider>
      </OpenPassageContext>
    </main>
  );
}

/** The step panel, with its "Open" going through the shared selection (inside the provider). */
function StepTab({
  study,
  steps,
  onRead,
  onOpenNote,
  onUnsavedChange,
  onShow,
}: Pick<
  ComponentProps<typeof StepPanel>,
  'study' | 'steps' | 'onRead' | 'onOpenNote' | 'onUnsavedChange'
> & {
  /** An item was asked for from outside the page (the sidebar): this tab comes forward. */
  onShow: () => void;
}) {
  const store = useGraphViewStore();
  const show = useCallback(
    (nodeId: string) => {
      store.getState().select([nodeId], 'graph');
      onShow();
    },
    [onShow, store],
  );
  useShowItem(study.id, show);
  return (
    <StepPanel
      study={study}
      steps={steps}
      onRead={onRead}
      onOpenNote={onOpenNote}
      onUnsavedChange={onUnsavedChange}
      onOpenItem={(nodeId) => store.getState().select([nodeId], 'graph', { focusDetail: true })}
    />
  );
}
