'use client';

import '@xyflow/react/dist/style.css';
import {
  type Branch,
  type GraphResponse,
  NODE_TYPE_NAMES,
  type NodeSummary,
  STUDY_NODE_TYPES,
  type StudyResponse,
  type Viewport,
} from '@bible-artisan/contracts';
import { useQuery } from '@tanstack/react-query';
import {
  type AriaLabelConfig,
  type Connection,
  ConnectionMode,
  MiniMap,
  type NodeChange,
  type OnConnectEnd,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useStore as useFlowStore,
  useStoreApi as useFlowStoreApi,
} from '@xyflow/react';
import {
  Component,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { SceneDefs } from '@/components/scene/block';
import {
  ArrowLeft,
  ArrowRight,
  Crosshair,
  LayoutGrid,
  Link2,
  List,
  Maximize,
  Minus,
  Pause,
  Play,
  Plus,
  ScanSearch,
  Workflow,
} from 'lucide-react';
import { OpenPassageContext } from '@/components/bible/passage-link';
import { ProblemAlert, type ProblemCopy } from '@/components/bible/problem-alert';
import { useAddFrom } from '@/components/nodes/use-add-from';
import { useItemDeletion } from '@/components/nodes/use-item-deletion';
import { branchLabel, branchNodeIds } from '@/lib/branches';
import {
  type CanvasNode,
  draftScene,
  type DraftScene,
  placeDrafts,
  toDraftEdges,
  toDraftNodes,
} from '@/lib/draft-view';
import { type Draft, useDrafts } from '@/lib/drafts';
import { fetchGraph, graphQueryKey } from '@/lib/graph';
import { type GraphViewMode, useGraphView, useGraphViewStore } from '@/lib/graph-store';
import {
  arrange,
  fallbackPositions,
  FOCUS_DEPTH,
  fitNodeIds,
  focusStart,
  isValidConnection,
  MAX_ARRANGE_NODES,
  MAX_ZOOM,
  MIN_EDIT_WIDTH,
  MIN_ZOOM,
  NODE_HEIGHT,
  NODE_WIDTH,
  nodeData,
  onGrid,
  type Positions,
  storedPositions,
  toFlowEdges,
  toFlowNodes,
  visibility,
  visibilityText,
  withoutHiding,
  type XY,
} from '@/lib/graph-view';
import { prefersReducedMotion } from '@/lib/motion';
import { nodeOptionText } from '@/lib/nodes';
import { BASE, BLOCK_H, BLOCK_STYLE, GRID_X, GRID_Y, pictureSrc } from '@/lib/scene';
import { stepBack, stepForward } from '@/lib/selection-history';
import { pairKey, replayView, type StudyStep } from '@/lib/steps';
import { useUndoEvents } from '@/lib/undo';
import { AddBeside } from './add-beside';
import { BranchesMenu } from './branches-menu';
import {
  CONNECT_COPY,
  ConnectDialog,
  type ConnectOutcome,
  type ConnectPrefill,
} from './connect-dialog';
import { DraftNode } from './draft-node';
import { DraftTray } from './draft-tray';
import { DraftWire } from './draft-wire';
import { GraphListView } from './graph-list-view';
import { type ItemAction, ItemMenu } from './item-menu';
import { NODE_TYPES } from './graph-node';
import { Popover } from './popover';
import { EDGE_TYPES, SceneGround } from './scene-wire';
import { DraftDecisionsContext, useDraftDecisions } from './use-draft-decisions';
import { type LayoutSaveStatus, usePositionSaver } from './use-position-saver';

/** Stable for React Flow, as the two they add to. */
const CANVAS_NODE_TYPES = { ...NODE_TYPES, draft: DraftNode };
const CANVAS_EDGE_TYPES = { ...EDGE_TYPES, draft: DraftWire };

export const GRAPH_COPY = {
  loading: 'Loading the graph…',
  empty: 'No nodes yet. Add a passage or question in the Nodes tab.',
  readOnly: "Read-only study: the layout can't be changed.",
  narrow: 'Moving nodes needs a wider screen. Everything is also in the Nodes tab.',
  instructions:
    'Tab moves between nodes. Enter opens a node. Arrow keys move the selected node. Delete asks before deleting the node. Shift+F10 or a right-click opens its quick actions. Escape clears the selection. Shift+click adds to the selection. Everything here is also in the Nodes tab.',
  /** Read-only (archived, trashed or narrow): nothing about moving; the reason is described too. */
  readOnlyInstructions:
    'Tab moves between nodes. Enter opens a node. Shift+F10 or a right-click opens its quick actions. Escape clears the selection. Shift+click adds to the selection. Nodes cannot be moved here. Everything here is also in the Nodes tab.',
  refreshFailed: "Couldn't refresh the graph. It may be out of date.",
  arrangeLimit: `Arrange works on up to ${MAX_ARRANGE_NODES} nodes.`,
  applied: 'Arrangement applied.',
  undone: 'Arrangement undone.',
  tidy: 'Tidy up',
  revealed: 'Filters that were hiding this node are off.',
  tidyPreview: 'Previewing a tidier layout. Nothing is saved until you apply it.',
  play: 'Play my study',
  showEverything: 'Show everything',
  replayDone: 'That was your study.',
  autoPlay: 'Auto-play',
  locked:
    'This study was archived or moved to the trash somewhere else, so nothing was saved. Reload to see it.',
  selectToConnect: 'Select one or two nodes to connect.',
  arrangeInList: 'Switch to Graph to preview an arrangement.',
  drawFailed: "The graph couldn't be drawn.",
  skipCanvas: 'Skip the canvas',
  afterCanvas: 'End of the canvas',
  addFrom: 'Add from here…',
  menuOpen: 'Open',
  menuOpenEdit: 'Open and edit',
  menuRead: 'Read the chapter',
  menuConnect: 'Connect to…',
  menuFocus: "Show only what's linked",
  menuDelete: 'Delete…',
  deleteOne: 'Nodes are deleted one at a time. Select only the one to delete.',
} as const;

/**
 * BIB-53: React Flow's own screen-reader text, matched to this canvas. Its defaults offer Delete
 * without asking (off here) and announce each arrow-key move with the position from before the move.
 */
function canvasAriaLabels(movable: boolean, replaying: boolean): Partial<AriaLabelConfig> {
  const node = replaying
    ? 'Your study is being played. The left and right arrow keys go back and forward one step. Escape shows everything.'
    : movable
      ? 'Enter or Space selects this node and opens it in the Nodes tab. Arrow keys then move it. Delete asks before deleting it. Shift+F10 opens its quick actions. Escape clears the selection.'
      : 'Enter or Space selects this node and opens it in the Nodes tab. Shift+F10 opens its quick actions. Escape clears the selection.';
  return {
    'node.a11yDescription.default': node,
    'node.a11yDescription.keyboardDisabled': node,
    'node.a11yDescription.ariaLiveMessage': ({ direction }) => `Moved ${direction}.`,
    'edge.a11yDescription.default':
      'A relationship. Change or remove it from either node in the Nodes tab.',
    'minimap.ariaLabel': 'Graph overview',
  };
}

const LOAD_COPY: ProblemCopy = {
  notFound: "Couldn't load the graph. The Nodes tab still has everything.",
  refused: "Couldn't load the graph. The Nodes tab still has everything.",
  unavailable: "Couldn't load the graph. The Nodes tab still has everything.",
};

const NO_STEPS: readonly StudyStep[] = [];
const NO_DRAFTS: readonly Draft[] = [];
const STATS = [
  { type: 'scripture', one: 'passage', many: 'passages' },
  { type: 'question', one: 'question', many: 'questions' },
  { type: 'conclusion', one: 'conclusion', many: 'conclusions' },
] as const;
/** How far a connection is dragged, in canvas units, before a drop on empty ground counts. */
const MIN_DROP_DISTANCE = 40;
const itemElement = (canvas: HTMLElement | null, nodeId: string) =>
  Array.from(canvas?.querySelectorAll<HTMLElement>('.react-flow__node') ?? []).find(
    (element) => element.dataset.id === nodeId,
  );
const NOTHING: ReadonlyMap<string, number> = new Map();
/** How long "Play my study" stays on each step when it plays by itself. */
export const REPLAY_STEP_MS = 2200;
/** A step is looked at from at least this near; the camera never zooms in past 1. */
const READING_ZOOM = 0.7;
const CAMERA_MS = 700;
/** Clear of the buttons over the scene's corners. */
const FIT = {
  maxZoom: 1,
  padding: { top: '64px', bottom: '56px', left: '28px', right: '28px' },
} as const;
/** On a phone the current block fills the scene; the path and the zoom buttons do the rest. */
const PHONE_ZOOM = 0.72;
/** The overview map helps once a scene is bigger than a glance. */
const MINIMAP_FROM = 12;

function subscribeResize(onChange: () => void) {
  window.addEventListener('resize', onChange);
  return () => window.removeEventListener('resize', onChange);
}

function useWideViewport(): boolean {
  return useSyncExternalStore(
    subscribeResize,
    () => window.innerWidth >= MIN_EDIT_WIDTH,
    () => true,
  );
}

/**
 * The study's graph canvas (BIB-28): every live node and relationship from one `GET /graph`
 * snapshot, drawn with React Flow. Pan, zoom 25-200 %, fit, minimap and selection always work;
 * moving nodes (drag or arrow keys) saves positions against the layout's own view revision, never
 * the study's, so it cannot conflict with content edits. Filters and focus are presentation only.
 * The Nodes list below stays the complete non-canvas path; selection is shared with it.
 *
 * BIB-29: the same snapshot also shows as List View (the default below 900 px), with Back /
 * Forward through recently selected nodes and the Connect dialog (toolbar, List View rows, and a
 * drop between two canvas handles).
 */
export function GraphSection({
  study,
  onReload,
  savedViewport = null,
  openedNodeId = null,
  steps = NO_STEPS,
  tools = null,
  onAdd,
}: {
  study: StudyResponse;
  /** Re-reads the study (the locked alert's Reload). */
  onReload?: () => Promise<unknown>;
  /** BIB-34: the viewport saved in the study's view state, restored once (else fit all). */
  savedViewport?: Viewport | null;
  /** The item the page opens with (a link's or the saved selection); undefined until known. */
  openedNodeId?: string | null | undefined;
  /** The study's steps, which "Play my study" replays. */
  steps?: readonly StudyStep[];
  /** Undo and redo: beside the canvas's own tools, and there when the canvas isn't. */
  tools?: ReactNode;
  /** Opens the form that adds an item (it lives beside the scene, in the Items tab). */
  onAdd?: () => void;
}) {
  const headingId = useId();
  const graph = useQuery({
    queryKey: graphQueryKey(study.id),
    queryFn: () => fetchGraph(study.id),
  });
  // ADR 0003: what Claude drew while the user talks with it, beside the study and not in it.
  const active = study.lifecycle === 'active';
  const drafted = useDrafts(study.id, active);
  const drafts = (active ? drafted.data?.items : null) ?? NO_DRAFTS;
  const { decide, pending, message, added } = useDraftDecisions(study.id, drafts);
  const decisions = useMemo(() => ({ decide, pending }), [decide, pending]);
  const scene = useMemo(
    () => draftScene({ nodes: graph.data?.nodes ?? [] }, drafts, added),
    [added, drafts, graph.data?.nodes],
  );
  const suggested = useMemo(() => {
    const ids = new Set([...scene.nodes, ...scene.links].map((draft) => draft.id));
    return drafts.filter((draft) => ids.has(draft.id));
  }, [drafts, scene]);
  // Closed over the scene, which has the same buttons; open beside List View, which hasn't.
  const listed = useGraphView((s) => s.viewMode === 'list');
  const [trayOpen, setTrayOpen] = useState<boolean | null>(null);
  const showWhy = trayOpen ?? listed;
  const tray = (
    <DraftTray
      studyId={study.id}
      drafts={suggested}
      nodes={graph.data?.nodes ?? []}
      decisions={decisions}
      message={message}
      open={showWhy}
      onToggle={() => setTrayOpen(!showWhy)}
    />
  );
  return (
    <DraftDecisionsContext value={decisions}>
      <section
        aria-labelledby={headingId}
        // The scene never shrinks into the path under it: in a short window the sheet scrolls.
        className="flex min-h-0 flex-1 flex-col gap-2 has-[.scene-stage]:min-h-fit"
      >
        <h2 id={headingId} className="sr-only">
          Graph
        </h2>
        {graph.data ? (
          <>
            {/* A failed background refetch: the canvas stays, with a non-blocking alert. */}
            {graph.isError ? (
              <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
                <p>{GRAPH_COPY.refreshFailed}</p>
                <button type="button" onClick={() => void graph.refetch()} className="link">
                  Retry
                </button>
              </div>
            ) : null}
            {graph.data.nodes.length === 0 && scene.nodes.length === 0 ? (
              <>
                {tools}
                {tray}
                <div className="scene-stage flex min-h-[320px] flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
                  {/* eslint-disable-next-line @next/next/no-img-element -- a small local picture */}
                  <img src="/scene/book.webp" alt="" width={180} height={180} />
                  <p className="font-semibold">{GRAPH_COPY.empty}</p>
                  {onAdd && study.lifecycle === 'active' ? (
                    <button type="button" onClick={onAdd} className="btn btn-primary mt-2">
                      <Plus aria-hidden="true" className="size-4" />
                      Add node
                    </button>
                  ) : null}
                </div>
              </>
            ) : (
              <ReactFlowProvider>
                <GraphCanvas
                  study={study}
                  graph={graph.data}
                  onReload={onReload}
                  savedViewport={savedViewport}
                  openedNodeId={openedNodeId}
                  steps={steps}
                  tools={tools}
                  onAdd={onAdd}
                  scene={scene}
                  added={added}
                  draftsLoaded={drafted.data !== undefined}
                  tray={tray}
                />
              </ReactFlowProvider>
            )}
          </>
        ) : graph.isError ? (
          <ProblemAlert error={graph.error} copy={LOAD_COPY} onRetry={() => void graph.refetch()} />
        ) : (
          <div
            role="status"
            className="scene-stage flex min-h-[320px] flex-1 items-center justify-center text-muted"
          >
            {GRAPH_COPY.loading}
          </div>
        )}
      </section>
    </DraftDecisionsContext>
  );
}

interface Arrangement {
  ids: string[];
  proposed: Record<string, XY>;
  previous: Record<string, XY>;
  /** The arranged branch's name (BIB-60), or null for the selection. */
  label: string | null;
  /** The whole scene, moved onto the angled grid. */
  tidy: boolean;
}

interface OpenMenu {
  nodeId: string;
  at: XY;
  /** The item on the canvas, which takes focus back. */
  element: HTMLElement;
}

interface OpenConnect {
  prefill: ConnectPrefill;
  /** The control that opened the dialog, which takes focus back when it closes. */
  opener: HTMLElement | null;
}

function GraphCanvas({
  study,
  graph,
  onReload,
  savedViewport,
  openedNodeId,
  steps,
  tools,
  onAdd,
  scene,
  added,
  draftsLoaded,
  tray,
}: {
  study: StudyResponse;
  graph: GraphResponse;
  onReload: (() => Promise<unknown>) | undefined;
  savedViewport: Viewport | null;
  openedNodeId: string | null | undefined;
  steps: readonly StudyStep[];
  tools: ReactNode;
  onAdd: (() => void) | undefined;
  /** What Claude suggests (ADR 0003), drawn beside the graph and never part of it. */
  scene: DraftScene;
  /** Which draft each node just added was: it stays where the draft stood. */
  added: Readonly<Record<string, string>>;
  draftsLoaded: boolean;
  tray: ReactNode;
}) {
  const store = useGraphViewStore();
  const flow = useReactFlow();
  const flowStore = useFlowStoreApi();
  const instructionsId = useId();
  const readOnlyId = useId();
  const connectReasonId = useId();
  const arrangeReasonId = useId();
  const selectedNodeIds = useGraphView((s) => s.selectedNodeIds);
  const selectionSource = useGraphView((s) => s.selectionSource);
  const hiddenTypes = useGraphView((s) => s.hiddenTypes);
  const focus = useGraphView((s) => s.focus);
  const soloBranchId = useGraphView((s) => s.soloBranchId);
  const collapsedBranchIds = useGraphView((s) => s.collapsedBranchIds);
  const localPositions = useGraphView((s) => s.localPositions);
  const history = useGraphView((s) => s.history);
  const viewMode = useGraphView((s) => s.viewMode);
  const replay = useGraphView((s) => s.replay);
  const wide = useWideViewport();
  /** The study revision a lifecycle refusal arrived at: read-only until the study reloads. */
  const [lockedAt, setLockedAt] = useState<number | null>(null);
  const lock = useCallback(() => setLockedAt(study.revision), [study.revision]);
  const locked = lockedAt === study.revision;
  const editable = study.lifecycle === 'active' && !locked;
  const movable = editable && wide;
  /** Polite announcements: the view switched, Back / Forward selected a node, a relationship added. */
  const [announcement, setAnnouncement] = useState('');
  // An undo or redo makes the last announcement ("Relationship added") stale.
  useUndoEvents(
    'settled',
    useCallback(() => setAnnouncement(''), []),
  );
  const [connect, setConnect] = useState<OpenConnect | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);
  const lockedAlert = useRef<HTMLDivElement>(null);
  /** BIB-53: "Skip the canvas" moves focus here, past every focusable node and edge. */
  const afterCanvas = useRef<HTMLSpanElement>(null);
  /** After a Connect refused for the study's lifecycle: the locked alert takes focus. */
  const focusLocked = useRef(false);
  /** After "Open List View" (the canvas failed to draw): the List heading takes focus. */
  const focusList = useRef(false);
  const saver = usePositionSaver(study.id, lock);
  const { save: queue } = saver;

  /** Only the user's own pans and zooms (a programmatic move has no event) are saved. */
  const onMoveEnd = useCallback(
    (event: MouseEvent | TouchEvent | null, viewport: Viewport) => {
      if (event) store.getState().setViewport(viewport);
    },
    [store],
  );

  // Everything derived is keyed on the snapshot's content, not the whole response: a position
  // save (new positions and view revision) rebuilds nothing but the moved nodes (graph-view.ts).
  const content = useMemo(
    () => ({ nodes: graph.nodes, edges: graph.edges, branches: graph.branches }),
    [graph.branches, graph.edges, graph.nodes],
  );

  // A study over the threshold opens focused (PRD section 12); "Show all" leaves it.
  const [largeStart] = useState(() => focusStart(content, study.mainQuestion?.nodeId ?? null));
  const [largeNotice, setLargeNotice] = useState(largeStart !== null);
  useEffect(() => {
    if (largeStart) store.getState().setFocus({ nodeId: largeStart, depth: FOCUS_DEPTH });
  }, [largeStart, store]);

  // Show-only and collapsed branches that left the snapshot are forgotten (BIB-60).
  useEffect(() => {
    store.getState().keepBranches(graph.branches.map((branch) => branch.id));
  }, [graph.branches, store]);

  // Fallback slots for unpositioned nodes, kept for the page session (a slot never jumps). A
  // branch member goes beside its branch's root (BIB-60).
  const stored = useMemo(() => storedPositions(graph.positions), [graph.positions]);
  const [fallback, setFallback] = useState(() => fallbackPositions(content, stored));
  const [placedFor, setPlacedFor] = useState(graph.nodes);
  // The drafts' places, never saved. An added node takes its draft's.
  const [draftPlaces, setDraftPlaces] = useState(() =>
    placeDrafts(content, scene, { ...fallback, ...stored, ...localPositions }),
  );
  const [draftsPlacedFor, setDraftsPlacedFor] = useState({ scene, fallback });
  if (placedFor !== graph.nodes) {
    setPlacedFor(graph.nodes);
    setFallback((previous) => {
      const drafted = Object.entries(added).flatMap(([nodeId, draftId]) => {
        const at = draftPlaces[draftId];
        return at ? [[nodeId, at] as const] : [];
      });
      return fallbackPositions(
        content,
        { ...stored, ...localPositions },
        { ...Object.fromEntries(drafted), ...previous },
      );
    });
  } else if (draftsPlacedFor.scene !== scene || draftsPlacedFor.fallback !== fallback) {
    setDraftsPlacedFor({ scene, fallback });
    setDraftPlaces((previous) =>
      placeDrafts(content, scene, { ...fallback, ...stored, ...localPositions }, previous),
    );
  }

  /**
   * Moving anything keeps everything where it is seen: the places the scene chose itself are saved
   * after the user's own move, so the next visit doesn't place those items anew around it.
   */
  const save = useCallback(
    (moved: Record<string, XY>, options: { arrangement?: boolean } = {}) => {
      const local = store.getState().localPositions;
      const others = Object.fromEntries(
        Object.entries(fallback).filter(([id]) => !stored[id] && !local[id] && !moved[id]),
      );
      queue(moved, { ...options, others });
    },
    [fallback, queue, store, stored],
  );

  const [preview, setPreview] = useState<Arrangement | null>(null);
  const [lastArrangement, setLastArrangement] = useState<Arrangement | null>(null);
  const [arrangeMessage, setArrangeMessage] = useState('');
  /** Positions while a node is being dragged (cleared when the drag ends). */
  const [dragging, setDragging] = useState<Positions>({});
  const arrangeButton = useRef<HTMLButtonElement>(null);
  const applyButton = useRef<HTMLButtonElement>(null);
  /** The Arrange button that opened the preview (selection or a branch row), for focus return. */
  const arrangeOpener = useRef<HTMLButtonElement | null>(null);

  /** Where everything stands, apart from a drag in progress: wires pick their way by this. */
  const settled: Positions = useMemo(
    () => ({ ...fallback, ...stored, ...localPositions, ...preview?.proposed }),
    [fallback, localPositions, preview, stored],
  );
  const positions: Positions = useMemo(
    () => (Object.keys(dragging).length > 0 ? { ...settled, ...dragging } : settled),
    [dragging, settled],
  );
  // "Play my study" shows exactly the steps so far, whatever is filtered or focused.
  const replayIndex = replay ? Math.min(replay.index, steps.length - 1) : null;
  const inReplay = replayIndex !== null;
  const replayNode = replayIndex === null ? null : (steps[replayIndex]?.nodeId ?? null);
  const replayed = useMemo(
    () => (replayIndex === null ? null : replayView(steps, replayIndex)),
    [replayIndex, steps],
  );
  const view = useMemo(() => {
    const shown = visibility(content, { hiddenTypes, focus, soloBranchId, collapsedBranchIds });
    return replayed ? { ...shown, visible: replayed.nodeIds, collapsedByRoot: NOTHING } : shown;
  }, [collapsedBranchIds, content, focus, hiddenTypes, replayed, soloBranchId]);
  const pictures = useMemo(
    () => new Map(graph.pictures.map(({ nodeId, picture }) => [nodeId, picture])),
    [graph.pictures],
  );
  const data = useMemo(
    () => nodeData(content, view.collapsedByRoot, pictures),
    [content, pictures, view],
  );
  const nodesById = useMemo(
    () => new Map(graph.nodes.map((node) => [node.id, node])),
    [graph.nodes],
  );
  // While the study is played, the step it has reached stands out, not what was selected before.
  const selected = useMemo(
    () => new Set(replayNode ? [replayNode] : selectedNodeIds),
    [replayNode, selectedNodeIds],
  );
  // Handles start a drag-to-connect only where nodes can be moved too (editable and wide).
  // One item alone can still be dragged from: on empty ground that adds the next one.
  const connectable = movable && !preview && !replay;
  const nodes = useMemo(
    () =>
      toFlowNodes(
        content.nodes,
        data,
        positions,
        view.visible,
        selected,
        movable && !preview && !replay,
        connectable,
      ),
    [connectable, content, data, movable, positions, preview, replay, selected, view.visible],
  );
  const edges = useMemo(() => {
    const shown = replayed
      ? content.edges.filter(
          (edge) => !replayed.later.has(pairKey([edge.sourceNodeId, edge.targetNodeId])),
        )
      : content.edges;
    return toFlowEdges({ nodes: content.nodes, edges: shown }, view.visible, settled);
  }, [content, replayed, settled, view.visible]);
  // Not while the study is replayed or a layout previewed: those show the study alone.
  const drafting = !replay && !preview && scene.nodes.length + scene.links.length > 0;
  const canvasNodes = useMemo<CanvasNode[]>(
    () => (drafting ? [...nodes, ...toDraftNodes(scene, draftPlaces)] : nodes),
    [draftPlaces, drafting, nodes, scene],
  );
  const canvasEdges = useMemo(
    () =>
      drafting
        ? [...edges, ...toDraftEdges(content, scene, view.visible, { ...settled, ...draftPlaces })]
        : edges,
    [content, draftPlaces, drafting, edges, scene, settled, view.visible],
  );
  const ariaLabels = useMemo(() => canvasAriaLabels(movable, inReplay), [inReplay, movable]);

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      const moved: Record<string, XY> = {};
      const moving: Record<string, XY> = {};
      let selection: string[] | null = null;
      for (const change of changes) {
        if (change.type === 'position' && change.position) {
          if (change.dragging) moving[change.id] = change.position;
          else moved[change.id] = change.position;
        } else if (change.type === 'select') {
          const current: string[] = selection ?? store.getState().selectedNodeIds;
          selection = change.selected
            ? [...current.filter((id) => id !== change.id), change.id]
            : current.filter((id) => id !== change.id);
        }
      }
      if (Object.keys(moving).length > 0) setDragging((old) => ({ ...old, ...moving }));
      if (Object.keys(moved).length > 0) {
        setDragging((old) =>
          Object.fromEntries(Object.entries(old).filter(([id]) => !(id in moved))),
        );
        save(moved);
      }
      // Selecting ends a replay, and a stray click must not bring every node back.
      if (selection && !store.getState().replay) store.getState().select(selection, 'canvas');
    },
    [save, store],
  );

  // A node picked in the Nodes list is brought into view on the canvas: only when the selection
  // changes, so the latest positions are read through a ref rather than being a dependency.
  const placement = useRef({ positions, content, visible: view.visible, scene, draftPlaces });
  useEffect(() => {
    placement.current = { positions, content, visible: view.visible, scene, draftPlaces };
  }, [content, draftPlaces, positions, scene, view.visible]);

  /**
   * Fits the canvas to what it shows (BIB-52): every shown node, or, when they can't all fit at
   * the smallest zoom, those nearest the focused node (else the selected one) that do. A large
   * study's focused nodes keep their places in the whole graph's layout, so fitting their bounds
   * at 25% could show none of them.
   */
  const fitShown = useCallback(() => {
    const { positions: shownAt, visible, scene: suggested } = placement.current;
    const { focus: focused, selectedNodeIds: picked } = store.getState();
    const anchor = [focused?.nodeId, picked.at(-1)].find((id) => id && visible.has(id)) ?? null;
    const { width, height } = flowStore.getState();
    const ids = fitNodeIds(visible, shownAt, anchor, { width, height });
    // Queued by React Flow until its nodes are measured, so it also replaces the initial fit.
    return flow.fitView({
      ...FIT,
      ...(ids.length > 0
        ? {
            nodes: [
              ...ids.map((id) => ({ id })),
              // With everything in view, what Claude suggests is too.
              ...(ids.length === visible.size ? suggested.nodes.map(({ id }) => ({ id })) : []),
            ],
          }
        : {}),
    });
  }, [flow, flowStore, store]);

  /** The camera was put somewhere on purpose, so nothing refits the scene by itself. */
  const cameraHeld = useRef(false);

  /** Moves the camera to one item: a glide, or a jump with reduced motion. */
  const lookAt = useCallback(
    (id: string, zoom?: number) => {
      const at = placement.current.positions[id];
      if (!at) return;
      cameraHeld.current = true;
      void flow.setCenter(at.x + NODE_WIDTH / 2, at.y + NODE_HEIGHT / 2, {
        zoom: zoom ?? Math.max(flow.getZoom(), READING_ZOOM),
        ...(zoom !== undefined || prefersReducedMotion() ? {} : { duration: CAMERA_MS }),
      });
    },
    [flow],
  );

  // BIB-34: the saved viewport, restored once when it is known, unless the user already moved the
  // canvas. It may arrive after the canvas fit itself to the graph. One that would not show the
  // current item (saved on a larger screen, or before the scene was drawn roomier) gives way to a
  // fit. A phone always opens on the current step instead (below).
  const restoredViewport = useRef(false);
  useEffect(() => {
    if (!savedViewport || restoredViewport.current || viewMode !== 'graph' || !wide) return;
    restoredViewport.current = true;
    if (store.getState().viewport !== null) return;
    const { width, height } = flowStore.getState();
    const { positions: at, visible } = placement.current;
    const { x, y, zoom } = savedViewport;
    const picked = store.getState().selectedNodeIds.at(-1) ?? openedNodeId;
    const wanted = picked && visible.has(picked) ? [picked] : [...visible];
    const shown = wanted.some((id) => {
      const p = at[id];
      if (!p) return false;
      const middle = (p.x + BASE.x) * zoom + x;
      const top = (p.y + BASE.y - BLOCK_H) * zoom + y;
      const bottom = (p.y + NODE_HEIGHT) * zoom + y;
      return middle > 0 && middle < width && top > 0 && bottom < height - 56;
    });
    if (width > 0 && !shown) void fitShown();
    else {
      cameraHeld.current = true;
      void flow.setViewport(savedViewport);
    }
  }, [fitShown, flow, flowStore, openedNodeId, savedViewport, store, viewMode, wide]);

  // On a phone the whole scene would be tiny: open on the current step instead, once.
  const lastStepNode = steps.at(-1)?.nodeId ?? null;
  const openedNarrow = useRef(false);
  useEffect(() => {
    if (wide || openedNarrow.current || !lastStepNode || viewMode !== 'graph') return;
    if (openedNodeId === undefined) return;
    openedNarrow.current = true;
    const { visible } = placement.current;
    const current = [store.getState().selectedNodeIds.at(-1), openedNodeId, lastStepNode];
    lookAt(current.find((id) => id && visible.has(id)) ?? lastStepNode, PHONE_ZOOM);
  }, [lastStepNode, lookAt, openedNodeId, store, viewMode, wide]);

  // Otherwise the scene stays fitted while the page settles around it (the path and notices load
  // after the canvas) or the window changes size. Last, as the two above hold the camera.
  const canvasSize = useFlowStore((s) => `${s.width} ${s.height}`);
  useEffect(() => {
    if (viewMode !== 'graph' || cameraHeld.current || store.getState().viewport !== null) return;
    void fitShown();
  }, [canvasSize, fitShown, store, viewMode]);

  // While the user talks with Claude, the scene follows what is drawn: new drafts out of view are
  // brought into it with what they are linked to. Those already there on opening move nothing.
  const seenDrafts = useRef<ReadonlySet<string> | null>(null);
  useEffect(() => {
    if (!draftsLoaded) return;
    const before = seenDrafts.current;
    seenDrafts.current = new Set(scene.nodes.map(({ id }) => id));
    if (!before || !drafting || viewMode !== 'graph') return;
    const fresh = scene.nodes.filter(({ id }) => !before.has(id)).map(({ id }) => id);
    const { width, height, transform } = flowStore.getState();
    const [x, y, zoom] = transform;
    const hidden = fresh.some((id) => {
      const at = draftPlaces[id];
      if (!at) return false;
      const left = at.x * zoom + x;
      const top = at.y * zoom + y;
      return (
        left < 0 || top < 0 || left + NODE_WIDTH * zoom > width || top + NODE_HEIGHT * zoom > height
      );
    });
    if (!hidden) return;
    const linked = scene.links.flatMap(({ source, target }) =>
      fresh.includes(source.id) || fresh.includes(target.id) ? [source.id, target.id] : [],
    );
    // In a task of its own, once React Flow has the new nodes. Not cancelled by a later render.
    setTimeout(
      () =>
        void flow.fitView({
          ...FIT,
          nodes: [...new Set([...fresh, ...linked])].map((id) => ({ id })),
          ...(prefersReducedMotion() ? {} : { duration: CAMERA_MS }),
        }),
      0,
    );
  }, [draftPlaces, drafting, draftsLoaded, flow, flowStore, scene, viewMode]);

  // "Play my study": one step at a time, the camera on each. The user moves it, or auto-play does.
  useEffect(() => {
    if (replayNode) lookAt(replayNode);
  }, [lookAt, replayIndex, replayNode]);
  const replaying = replay?.playing ?? false;
  useEffect(() => {
    if (!replaying || replayIndex === null) return;
    // It stops on the last step, where the user can still go back.
    const last = steps.length - 1;
    const timer = setTimeout(() => {
      const index = Math.min(replayIndex + 1, last);
      store.getState().setReplay({ index, playing: index < last });
    }, REPLAY_STEP_MS);
    return () => clearTimeout(timer);
  }, [replayIndex, replaying, steps.length, store]);

  /** One step back or forward by hand, which also stops auto-play. */
  function stepReplay(delta: -1 | 1) {
    if (replayIndex === null) return;
    const index = Math.min(Math.max(replayIndex + delta, 0), steps.length - 1);
    store.getState().setReplay({ index, playing: false });
  }

  function toggleAutoPlay() {
    if (!replay || replayIndex === null) return;
    // From the last step it starts over.
    const index = !replay.playing && replayIndex >= steps.length - 1 ? 0 : replayIndex;
    store.getState().setReplay({ index, playing: !replay.playing });
  }

  // The buttons that start and end a replay replace each other: focus goes to the one that is there
  // now, unless the user has moved on to something else.
  const forwardButton = useRef<HTMLButtonElement>(null);
  const playButton = useRef<HTMLButtonElement>(null);
  const wasReplaying = useRef(false);
  useEffect(() => {
    if (wasReplaying.current === inReplay) return;
    wasReplaying.current = inReplay;
    if (document.activeElement && document.activeElement !== document.body) return;
    (inReplay ? forwardButton : playButton).current?.focus({ preventScroll: true });
  }, [inReplay]);

  function endReplay() {
    store.getState().setReplay(null);
    setAnnouncement('Everything is shown again.');
    setTimeout(() => void fitShown(), 0);
  }

  // Focus mode (a large study opens in it) changes what is shown: fit the canvas to it, also when
  // the canvas comes back from List View. A large study's saved viewport is kept on open.
  const keepSavedViewport = useRef(largeStart !== null && savedViewport !== null);
  useEffect(() => {
    if (!focus || viewMode !== 'graph') return;
    if (keepSavedViewport.current) {
      keepSavedViewport.current = false;
      return;
    }
    // After the focused view is painted, in a task of its own: on a 500-node study the switch is
    // already close to the 200 ms budget (NFR-PERF-004), and a fit re-renders the canvas again.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const frame = requestAnimationFrame(() => {
      timer = setTimeout(() => void fitShown(), 0);
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [fitShown, focus, viewMode]);

  useEffect(() => {
    if (selectionSource === 'canvas' || store.getState().viewMode !== 'graph') return;
    const id = selectedNodeIds.at(-1);
    const position = id ? placement.current.positions[id] : undefined;
    if (!id || !position) return;
    if (!placement.current.visible.has(id)) {
      const current = store.getState();
      // In focus: focus on the step or list pick instead. That always shows it, whatever else is
      // filtered, and fits the canvas.
      if (current.focus) {
        current.setFocus({ nodeId: id, depth: FOCUS_DEPTH });
        return;
      }
      // A step that a filter or a branch choice is hiding: show it, and say so.
      if (selectionSource !== 'graph') return;
      const choices = withoutHiding(placement.current.content, current, id);
      if (choices) {
        current.reveal(choices);
        setAnnouncement(GRAPH_COPY.revealed);
      }
    }
    lookAt(id);
  }, [lookAt, selectedNodeIds, selectionSource, store]);

  useEffect(() => {
    if (!locked || !focusLocked.current) return;
    focusLocked.current = false;
    lockedAlert.current?.focus();
  }, [locked]);

  useEffect(() => {
    if (viewMode !== 'list' || !focusList.current) return;
    focusList.current = false;
    listHeading.current?.focus();
  }, [viewMode]);

  const [leftAt, setLeftAt] = useState<Viewport | null>(null);
  const openingViewport = leftAt ?? savedViewport;
  function switchView(mode: GraphViewMode) {
    if (mode === store.getState().viewMode) return;
    // An arrangement preview is drawn on the canvas only.
    if (mode === 'list') {
      setPreview(null);
      // So is a replay; the list would only seem to have lost items.
      if (replay) store.getState().setReplay(null);
      // The canvas is drawn anew on the way back: from where it was.
      setLeftAt(flow.getViewport());
    }
    store.getState().setViewMode(mode);
    setAnnouncement(mode === 'list' ? 'List view' : 'Graph view');
  }

  function openListView() {
    focusList.current = true;
    switchView('list');
  }

  // Back / Forward: entries for nodes no longer in the snapshot are skipped.
  const live = useMemo(() => new Set(graph.nodes.map((node) => node.id)), [graph.nodes]);
  const canGoBack = stepBack(history, live).id !== null;
  const canGoForward = stepForward(history, live).id !== null;
  function goHistory(delta: -1 | 1) {
    const id = store.getState().stepHistory(delta, live);
    const node = id ? graph.nodes.find((candidate) => candidate.id === id) : undefined;
    if (node) setAnnouncement(`Selected ${nodeOptionText(node)}`);
  }

  function openConnect(prefill: ConnectPrefill, opener: HTMLElement | null) {
    setAnnouncement('');
    setConnect({ prefill, opener });
  }

  function connectClosed(outcome: ConnectOutcome) {
    const opener = connect?.opener;
    setConnect(null);
    if (outcome === 'locked') {
      focusLocked.current = true;
      lock();
      return;
    }
    if (outcome === 'created') setAnnouncement(CONNECT_COPY.added);
    const target = opener?.isConnected ? opener : (canvasRef.current ?? listHeading.current);
    target?.focus();
  }

  /** A drop between two handles only opens the dialog, prefilled: it never adds an edge itself. */
  const onConnect = useCallback((connection: Connection) => {
    if (!isValidConnection(connection)) return;
    setAnnouncement('');
    setConnect({
      prefill: { fromId: connection.source, toId: connection.target },
      opener: itemElement(canvasRef.current, connection.source) ?? canvasRef.current,
    });
  }, []);

  const addFrom = useAddFrom({
    study,
    focusAfter: () => (canvasRef.current ?? listHeading.current)?.focus(),
  });
  const { open: openAddFrom } = addFrom;
  /** A connection dropped on empty ground asks what to add there; on an item it is `onConnect`'s. */
  const onConnectEnd = useCallback<OnConnectEnd>(
    (event, { from, to, fromNode, toHandle }) => {
      const node = fromNode && nodesById.get(fromNode.id);
      if (!node || toHandle || !from || !to) return;
      // A slip on the handle is not a drag.
      if (Math.hypot(to.x - from.x, to.y - from.y) < MIN_DROP_DISTANCE) return;
      const { clientX, clientY } = 'changedTouches' in event ? event.changedTouches[0]! : event;
      const under = document.elementFromPoint(clientX, clientY);
      if (!canvasRef.current?.contains(under) || under?.closest('.react-flow__node')) return;
      openAddFrom(node, itemElement(canvasRef.current, node.id) ?? canvasRef.current);
    },
    [nodesById, openAddFrom],
  );

  function toggleSelected(nodeId: string) {
    const current = store.getState().selectedNodeIds;
    // Like Shift+click on the canvas: no panning, and an unsaved edit in detail stays open.
    store
      .getState()
      .select(
        current.includes(nodeId) ? current.filter((id) => id !== nodeId) : [...current, nodeId],
        'canvas',
      );
  }

  const connectReason =
    graph.nodes.length < 2
      ? CONNECT_COPY.noOther
      : selectedNodeIds.length < 1 || selectedNodeIds.length > 2
        ? GRAPH_COPY.selectToConnect
        : null;

  const primary = selectedNodeIds.at(-1) ?? null;
  /** The one selected item, which has the Add button beside it while the study can change. */
  const addSource =
    primary && selectedNodeIds.length === 1 && !preview && !replay
      ? nodesById.get(primary)
      : undefined;
  const selectedVisible = selectedNodeIds.filter((id) => view.visible.has(id));

  function openPreview(ids: string[], label: string | null, anchorId: string | null, tidy = false) {
    const previous: Record<string, XY> = {};
    for (const id of ids) {
      const position = positions[id];
      if (position) previous[id] = position;
    }
    setArrangeMessage('');
    setPreview({
      ids,
      previous,
      proposed: arrange(ids, content, positions, anchorId),
      label,
      tidy,
    });
    const menu = arrangeOpener.current?.closest<HTMLDetailsElement>('details[data-popover]');
    if (menu) menu.open = false;
  }

  function startArrange() {
    arrangeOpener.current = arrangeButton.current;
    openPreview(selectedVisible, null, null);
  }

  const tidyButton = useRef<HTMLButtonElement>(null);
  /** Moves every item onto the angled grid: shown first, saved only on Apply, undoable after. */
  function startTidy() {
    arrangeOpener.current = tidyButton.current;
    openPreview(
      graph.nodes.map((node) => node.id),
      null,
      null,
      true,
    );
  }

  /** Arrange a branch (BIB-60): its root and live members, the root staying where it is. */
  function startBranchArrange(branch: Branch, opener: HTMLButtonElement) {
    arrangeOpener.current = opener;
    const ids = branchNodeIds(branch).filter((id) => live.has(id));
    openPreview(ids, branchLabel(branch, nodesById), branch.rootNodeId);
  }

  const undoArrangeButton = useRef<HTMLButtonElement>(null);
  /** Set when a preview closes, so focus returns to Arrange once it is enabled again. */
  const returnToArrange = useRef(false);
  useEffect(() => {
    if (preview) applyButton.current?.focus();
    else if (returnToArrange.current) {
      returnToArrange.current = false;
      const opener = arrangeOpener.current;
      if (!opener?.isConnected || opener.disabled) {
        // Tidy up is gone once everything is tidy.
        (undoArrangeButton.current ?? canvasRef.current)?.focus();
        return;
      }
      const menu = opener.closest<HTMLDetailsElement>('details[data-popover]');
      if (menu) menu.open = true;
      opener.focus();
    }
  }, [preview]);

  function cancelArrange() {
    returnToArrange.current = true;
    setPreview(null);
  }

  function applyArrange() {
    if (!preview) return;
    save(preview.proposed, { arrangement: true });
    setLastArrangement(preview);
    setPreview(null);
    setArrangeMessage(GRAPH_COPY.applied);
    returnToArrange.current = true;
  }

  function undoArrange() {
    if (!lastArrangement) return;
    save(lastArrangement.previous, { arrangement: true });
    setLastArrangement(null);
    setArrangeMessage(GRAPH_COPY.undone);
    // The button pressed goes away with its message's action.
    canvasRef.current?.focus();
  }

  const deletion = useItemDeletion({
    study,
    focusAfter: () => (canvasRef.current ?? listHeading.current)?.focus(),
  });
  /** The selection Delete was pressed on with several items in it: said until it changes. */
  const [tooManyToDelete, setTooManyToDelete] = useState<string[] | null>(null);

  /** Delete on the scene (the Mac's delete key is Backspace): asks about one item, never more. */
  function onDeleteKey(event: KeyboardEvent<HTMLDivElement>) {
    const target = event.target as Element;
    // Only on the scene itself: not in a field or on a button, and not on a relationship.
    if (!editable || preview || replay || !canvasRef.current?.contains(target)) return;
    if (
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      target.closest('.react-flow__edge, button')
    ) {
      return;
    }
    const element = target.closest<HTMLElement>('.react-flow__node');
    const node = nodesById.get(element?.dataset.id ?? primary ?? '');
    if (!node) return;
    event.preventDefault();
    if (selectedNodeIds.length > 1) setTooManyToDelete(selectedNodeIds);
    else deletion.ask(node, element ?? canvasRef.current);
  }

  const openPassage = useContext(OpenPassageContext);
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  // Not while a layout is previewed or the study replayed: those only show.
  const menuAllowed = !preview && !replay;
  const openMenu = useCallback(
    (nodeId: string, element: HTMLElement, at: XY) => {
      // The item it is about is picked, as a click would, unless it is among the picked ones.
      const { selectedNodeIds: picked, select } = store.getState();
      if (!picked.includes(nodeId)) select([nodeId], 'canvas');
      setMenu({ nodeId, at, element });
    },
    [store],
  );
  const onNodeContextMenu = useCallback(
    (event: ReactMouseEvent, node: CanvasNode) => {
      if (!menuAllowed || node.type !== 'study') return;
      event.preventDefault();
      openMenu(node.id, event.currentTarget as HTMLElement, { x: event.clientX, y: event.clientY });
    },
    [menuAllowed, openMenu],
  );
  const menuNode = menu ? nodesById.get(menu.nodeId) : undefined;

  function menuActions(node: NodeSummary, element: HTMLElement): ItemAction[] {
    const { referenceId } = node;
    const actions: ItemAction[] = [
      {
        label: editable ? GRAPH_COPY.menuOpenEdit : GRAPH_COPY.menuOpen,
        run: () => store.getState().select([node.id], 'graph', { focusDetail: true }),
      },
    ];
    if (referenceId && openPassage) {
      actions.push({
        label: GRAPH_COPY.menuRead,
        run: () => openPassage(referenceId, { kind: 'study' }),
      });
    }
    if (editable) {
      actions.push({ label: GRAPH_COPY.addFrom, run: () => openAddFrom(node, element) });
    }
    if (editable && graph.nodes.length >= 2) {
      actions.push({
        label: GRAPH_COPY.menuConnect,
        run: () => openConnect({ fromId: node.id, toId: null }, element),
      });
    }
    if (graph.edges.some((edge) => [edge.sourceNodeId, edge.targetNodeId].includes(node.id))) {
      actions.push({
        label: GRAPH_COPY.menuFocus,
        run: () => store.getState().setFocus({ nodeId: node.id, depth: FOCUS_DEPTH }),
      });
    }
    if (editable) {
      actions.push({
        label: GRAPH_COPY.menuDelete,
        run: () => deletion.ask(node, element),
        danger: true,
      });
    }
    return actions;
  }

  /** The keyboard's way to a right-click, which not every browser and system has of its own. */
  function onMenuKey(event: KeyboardEvent<HTMLDivElement>) {
    const element = (event.target as Element).closest<HTMLElement>('.react-flow__node');
    const id = element?.dataset.id;
    if (!menuAllowed || !element || !id || !nodesById.has(id)) return;
    event.preventDefault();
    const box = element.getBoundingClientRect();
    openMenu(id, element, { x: box.left + box.width / 2, y: box.top + box.height / 2 });
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      return onMenuKey(event);
    }
    if (event.key === 'Delete' || event.key === 'Backspace') return onDeleteKey(event);
    if (
      replay &&
      (event.key === 'ArrowLeft' || event.key === 'ArrowRight') &&
      (event.target as Element).closest('.scene-stage')
    ) {
      event.preventDefault();
      stepReplay(event.key === 'ArrowLeft' ? -1 : 1);
      return;
    }
    if (event.key !== 'Escape') return;
    if (preview) {
      event.preventDefault();
      cancelArrange();
    } else if (replay) {
      endReplay();
    } else if (selectedNodeIds.length > 0) {
      // The Add button beside the item goes with the selection: its item takes the focus.
      if (primary && (event.target as Element).closest('.react-flow__node-toolbar')) {
        itemElement(canvasRef.current, primary)?.focus({ preventScroll: true });
      }
      store.getState().select([], 'canvas');
    }
  }

  const canTidy = useMemo(
    () => graph.nodes.length <= MAX_ARRANGE_NODES && !onGrid(Object.values(settled)),
    [graph.nodes.length, settled],
  );
  const counts = useMemo(
    () =>
      STATS.map(({ type, one, many }) => {
        const n = graph.nodes.filter((node) => node.type === type).length;
        return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
      }),
    [graph.nodes],
  );
  const tooMany = selectedVisible.length > MAX_ARRANGE_NODES;
  const soloBranch = graph.branches.find((branch) => branch.id === soloBranchId);
  const soloLabel = soloBranch ? branchLabel(soloBranch, nodesById) : null;
  const summary = [
    visibilityText(graph.nodes.length, view, focus !== null, soloLabel),
    ...(selectedNodeIds.length > 0
      ? [`${selectedNodeIds.length.toLocaleString('en-US')} selected`]
      : []),
  ].join(' · ');

  const playable = steps.length > 1;
  return (
    <div
      className="flex min-h-0 flex-1 flex-col gap-2 has-[.scene-stage]:min-h-fit"
      onKeyDown={onKeyDown}
    >
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="View" className="segmented">
          {(['graph', 'list'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={viewMode === mode}
              onClick={() => switchView(mode)}
              className="btn btn-sm"
            >
              {mode === 'graph' ? (
                <Workflow aria-hidden="true" className="size-4" />
              ) : (
                <List aria-hidden="true" className="size-4" />
              )}
              {mode === 'graph' ? 'Graph' : 'List'}
            </button>
          ))}
        </div>
        {tools}
        <div
          role="toolbar"
          aria-label="Graph tools"
          className="graph-tools flex flex-wrap items-center gap-1.5 min-[900px]:ml-auto"
        >
          {focus ? (
            <>
              <button
                type="button"
                onClick={() => store.getState().setFocus({ ...focus, depth: focus.depth + 1 })}
                className="btn btn-sm"
              >
                Expand
              </button>
              <button
                type="button"
                onClick={() => {
                  store.getState().setFocus(null);
                  setLargeNotice(false);
                }}
                className="btn btn-sm"
              >
                Exit focus
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={selectedNodeIds.length !== 1}
              title="Show only what is linked to the selected node"
              onClick={() =>
                primary && store.getState().setFocus({ nodeId: primary, depth: FOCUS_DEPTH })
              }
              className="btn btn-sm"
            >
              <Crosshair aria-hidden="true" className="size-4" />
              Focus
            </button>
          )}
          {editable ? (
            <>
              <button
                type="button"
                aria-haspopup="dialog"
                disabled={connectReason !== null}
                title={connectReason ?? undefined}
                aria-describedby={connectReason ? connectReasonId : undefined}
                onClick={(event) =>
                  openConnect(
                    { fromId: selectedNodeIds[0] ?? null, toId: selectedNodeIds[1] ?? null },
                    event.currentTarget,
                  )
                }
                className="btn btn-sm"
              >
                <Link2 aria-hidden="true" className="size-4" />
                Connect…
              </button>
              {connectReason ? (
                <span id={connectReasonId} className="sr-only">
                  {connectReason}
                </span>
              ) : null}
            </>
          ) : null}
          {movable && canTidy ? (
            <button
              type="button"
              ref={tidyButton}
              disabled={viewMode === 'list' || preview !== null || replay !== null}
              title="Move everything onto the angled grid. You see it before anything is saved."
              onClick={startTidy}
              className="btn btn-sm"
            >
              <LayoutGrid aria-hidden="true" className="size-4" />
              {GRAPH_COPY.tidy}
            </button>
          ) : null}
          <Popover label="Tools">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-label="Back to previously selected node"
                disabled={!canGoBack}
                onClick={() => goHistory(-1)}
                className="btn btn-sm"
              >
                Back
              </button>
              <button
                type="button"
                aria-label="Forward to next selected node"
                disabled={!canGoForward}
                onClick={() => goHistory(1)}
                className="btn btn-sm"
              >
                Forward
              </button>
              {movable ? (
                <button
                  type="button"
                  ref={arrangeButton}
                  disabled={
                    viewMode === 'list' || selectedVisible.length < 2 || tooMany || preview !== null
                  }
                  aria-describedby={viewMode === 'list' ? arrangeReasonId : undefined}
                  onClick={startArrange}
                  className="btn btn-sm"
                >
                  Arrange selection
                </button>
              ) : null}
            </div>
            {editable && !movable ? <p aria-hidden="true">{GRAPH_COPY.narrow}</p> : null}
            {movable && viewMode === 'list' ? (
              <p id={arrangeReasonId}>{GRAPH_COPY.arrangeInList}</p>
            ) : null}
            {movable && tooMany ? <p>{GRAPH_COPY.arrangeLimit}</p> : null}
            <fieldset className="flex flex-col gap-1.5">
              <legend className="mb-1 font-bold">Show</legend>
              <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                {STUDY_NODE_TYPES.map((type) => (
                  <label key={type} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={!hiddenTypes.has(type)}
                      onChange={() => store.getState().toggleType(type)}
                    />
                    {NODE_TYPE_NAMES[type]}
                  </label>
                ))}
              </div>
            </fieldset>
            <BranchesMenu
              studyId={study.id}
              branches={graph.branches}
              nodesById={nodesById}
              live={live}
              soloBranchId={soloBranchId}
              collapsedBranchIds={collapsedBranchIds}
              editable={editable}
              movable={movable}
              arrangeBlocked={viewMode === 'list' || preview !== null}
              arrangeInList={viewMode === 'list'}
              selectedNodeIds={selectedNodeIds}
              onArrange={startBranchArrange}
              onAnnounce={setAnnouncement}
              onLocked={() => {
                focusLocked.current = true;
                lock();
              }}
            />
          </Popover>
          {editable && onAdd ? (
            <button type="button" onClick={onAdd} className="btn btn-sm btn-primary">
              <Plus aria-hidden="true" className="size-4" />
              Add node
            </button>
          ) : null}
        </div>
      </div>
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
      {tray}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
        {/* Only worth reading when something is hidden or picked together; always announced. */}
        <p
          role="status"
          aria-live="polite"
          className={
            replay || (view.visible.size === graph.nodes.length && selectedNodeIds.length < 2)
              ? 'sr-only'
              : undefined
          }
        >
          {summary}
        </p>
        {soloLabel ? (
          <button
            type="button"
            onClick={() => store.getState().setSoloBranch(null)}
            className="link"
          >
            Show all
          </button>
        ) : null}
        {largeNotice ? (
          <>
            <p>
              This study has {graph.nodes.length.toLocaleString('en-US')} nodes. Showing a focused
              view.
            </p>
            <button
              type="button"
              onClick={() => {
                store.getState().setFocus(null);
                setLargeNotice(false);
              }}
              className="link"
            >
              Show all
            </button>
          </>
        ) : null}
        {!locked && !movable ? (
          <p id={readOnlyId} className={editable ? 'sr-only' : undefined}>
            {!editable ? GRAPH_COPY.readOnly : GRAPH_COPY.narrow}
          </p>
        ) : null}
        <LayoutIndicator
          status={saver.status}
          onRetry={saver.retry}
          onReload={() => void saver.reload()}
        />
      </div>
      {locked ? (
        <div
          role="alert"
          ref={lockedAlert}
          tabIndex={-1}
          className="flex flex-wrap items-center gap-3 text-sm"
        >
          <p id={readOnlyId}>{GRAPH_COPY.locked}</p>
          {onReload ? (
            <button type="button" onClick={() => void onReload()} className="link">
              Reload
            </button>
          ) : null}
        </div>
      ) : null}
      {preview ? (
        <div
          role="group"
          aria-label="Arrangement preview"
          className="well flex flex-wrap items-center gap-3 !py-2 text-sm"
        >
          <p className="min-w-0 flex-1">
            {preview.tidy
              ? GRAPH_COPY.tidyPreview
              : preview.label
                ? `Previewing arrangement of ${preview.label} (${preview.ids.length.toLocaleString('en-US')} nodes).`
                : `Previewing arrangement of ${preview.ids.length.toLocaleString('en-US')} selected nodes.`}
          </p>
          <button
            type="button"
            ref={applyButton}
            onClick={applyArrange}
            className="btn btn-sm btn-primary"
          >
            Apply
          </button>
          <button type="button" onClick={cancelArrange} className="btn btn-sm">
            Cancel
          </button>
        </div>
      ) : null}
      {arrangeMessage ? (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <p role="status">{arrangeMessage}</p>
          {lastArrangement && movable ? (
            <button type="button" ref={undoArrangeButton} onClick={undoArrange} className="link">
              Undo arrangement
            </button>
          ) : null}
        </div>
      ) : null}

      {addFrom.message}
      {deletion.message}
      {tooManyToDelete === selectedNodeIds ? (
        <p role="status" className="text-sm">
          {GRAPH_COPY.deleteOne}
        </p>
      ) : null}

      {viewMode === 'graph' ? (
        <>
          <p id={instructionsId} className="sr-only">
            {movable ? GRAPH_COPY.instructions : GRAPH_COPY.readOnlyInstructions}
          </p>
          {/* BIB-53 (WCAG 2.4.1): every node and edge is a Tab stop, so a keyboard user can jump
              past the canvas in one step. Hidden until it has focus. */}
          <button
            type="button"
            onClick={() => afterCanvas.current?.focus()}
            className="btn btn-sm sr-only self-start focus:not-sr-only"
          >
            {GRAPH_COPY.skipCanvas}
          </button>
          <CanvasErrorBoundary onOpenList={openListView}>
            <div
              className="scene-stage flex min-h-[340px] flex-1 max-[899px]:h-[92vw] max-[899px]:max-h-[70dvh] max-[899px]:flex-none"
              data-replaying={replay ? '' : undefined}
            >
              {replay ? null : (
                <ul
                  aria-label="In this study"
                  className="pointer-events-none max-w-[calc(100%-12.5rem)] absolute top-3 left-3 z-10 flex flex-wrap gap-x-4 gap-y-0.5 scene-float px-3.5 py-1.5 text-[13.5px] font-semibold max-[1099px]:hidden"
                >
                  {counts.map((text) => (
                    <li key={text}>{text}</li>
                  ))}
                </ul>
              )}
              {replay && replayIndex !== null ? (
                <div
                  role="group"
                  aria-label={GRAPH_COPY.play}
                  className="absolute top-3 right-3 z-10 flex flex-wrap items-center justify-end gap-2"
                >
                  <p className="scene-float px-3 py-1.5 text-[13.5px] font-semibold">
                    {`Step ${replayIndex + 1} of ${steps.length}`}
                    {/* On a phone the short form leaves Back and Forward beside it. */}
                    <span className="max-[899px]:sr-only">
                      {replayIndex < steps.length - 1
                        ? '. Later nodes are hidden.'
                        : `. ${GRAPH_COPY.replayDone}`}
                    </span>
                  </p>
                  {/* aria-disabled at the ends, not disabled: the keyboard keeps its place. */}
                  <button
                    type="button"
                    aria-label="Back one step"
                    aria-disabled={replayIndex === 0}
                    onClick={() => stepReplay(-1)}
                    className="btn btn-sm"
                  >
                    <ArrowLeft aria-hidden="true" className="size-3.5" />
                    Back
                  </button>
                  <button
                    type="button"
                    ref={forwardButton}
                    aria-label="Forward one step"
                    aria-disabled={replayIndex >= steps.length - 1}
                    onClick={() => stepReplay(1)}
                    className="btn btn-sm"
                  >
                    Forward
                    <ArrowRight aria-hidden="true" className="size-3.5" />
                  </button>
                  <button type="button" onClick={toggleAutoPlay} className="btn btn-sm">
                    {replay.playing ? (
                      <Pause aria-hidden="true" className="size-3.5" />
                    ) : (
                      <Play aria-hidden="true" className="size-3.5" />
                    )}
                    {replay.playing ? 'Pause' : GRAPH_COPY.autoPlay}
                  </button>
                  <button type="button" onClick={endReplay} className="btn btn-sm">
                    {GRAPH_COPY.showEverything}
                  </button>
                </div>
              ) : playable && !preview ? (
                <button
                  type="button"
                  ref={playButton}
                  onClick={() => {
                    setAnnouncement('');
                    store.getState().setReplay({ index: 0, playing: false });
                  }}
                  className="btn absolute top-3 right-3 z-10 !shadow-popover"
                >
                  <Play aria-hidden="true" className="size-3.5 fill-current" />
                  {GRAPH_COPY.play}
                </button>
              ) : null}
              <ZoomControls onFitAll={fitShown} />
              <SceneKey />
              <SceneDefs />
              <div
                role="group"
                aria-label="Study graph"
                ref={canvasRef}
                // Focus lands here when the node a drop started from is gone.
                tabIndex={-1}
                // Read-only: the reason (archived, trashed or narrow) is part of the description.
                aria-describedby={movable ? instructionsId : `${instructionsId} ${readOnlyId}`}
                className="absolute inset-0"
              >
                <ReactFlow
                  nodes={canvasNodes}
                  edges={canvasEdges}
                  nodeTypes={CANVAS_NODE_TYPES}
                  edgeTypes={CANVAS_EDGE_TYPES}
                  onNodesChange={onNodesChange}
                  onNodeContextMenu={onNodeContextMenu}
                  minZoom={MIN_ZOOM}
                  maxZoom={MAX_ZOOM}
                  fitView={!openingViewport && wide}
                  fitViewOptions={FIT}
                  {...(openingViewport ? { defaultViewport: openingViewport } : {})}
                  onMoveEnd={onMoveEnd}
                  nodesDraggable={movable && !preview && !replay}
                  nodesConnectable={connectable}
                  snapToGrid
                  snapGrid={SNAP}
                  elevateNodesOnSelect={false}
                  elevateEdgesOnSelect={false}
                  // On a phone a swipe over the scene scrolls the page; two fingers move the scene.
                  panOnDrag={wide}
                  zoomOnScroll={wide}
                  preventScrolling={wide}
                  connectionMode={ConnectionMode.Strict}
                  isValidConnection={isValidConnection}
                  onConnect={onConnect}
                  onConnectEnd={onConnectEnd}
                  nodesFocusable
                  edgesFocusable
                  elementsSelectable={!replay}
                  deleteKeyCode={null}
                  selectionKeyCode={null}
                  multiSelectionKeyCode="Shift"
                  disableKeyboardA11y={false}
                  ariaLabelConfig={ariaLabels}
                  onlyRenderVisibleElements={canvasNodes.length > 100}
                  attributionPosition={wide ? 'bottom-center' : 'bottom-left'}
                >
                  <SceneGround />
                  {/* On a phone the zoom buttons are in its way; the step panel below has the same. */}
                  {wide && editable && addSource ? (
                    <AddBeside node={addSource} onAdd={openAddFrom} />
                  ) : null}
                  {wide && canvasNodes.length > MINIMAP_FROM ? (
                    <MiniMap
                      ariaLabel="Graph overview"
                      pannable
                      zoomable
                      nodeColor={minimapColor}
                      className="scene-minimap"
                    />
                  ) : null}
                </ReactFlow>
              </div>
            </div>
          </CanvasErrorBoundary>
          <span
            ref={afterCanvas}
            tabIndex={-1}
            className="sr-only text-sm text-muted focus:not-sr-only"
          >
            {GRAPH_COPY.afterCanvas}
          </span>
        </>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto">
          <GraphListView
            nodes={graph.nodes}
            edges={graph.edges}
            visible={view.visible}
            selectedNodeIds={selectedNodeIds}
            canConnect={editable}
            headingRef={listHeading}
            onToggle={toggleSelected}
            onOpen={(nodeId) => store.getState().select([nodeId], 'graph', { focusDetail: true })}
            onConnect={(nodeId, opener) => openConnect({ fromId: nodeId, toId: null }, opener)}
          />
        </div>
      )}
      {menu && menuNode ? (
        <ItemMenu
          label={`Quick actions for ${nodeOptionText(menuNode)}`}
          heading={`${NODE_TYPE_NAMES[menuNode.type]}: ${menuNode.label}`}
          at={menu.at}
          actions={menuActions(menuNode, menu.element)}
          onClose={() => {
            setMenu(null);
            menu.element.focus({ preventScroll: true });
          }}
        />
      ) : null}
      {addFrom.dialog}
      {deletion.dialog}
      {connect && editable ? (
        <ConnectDialog
          studyId={study.id}
          studyRevision={study.revision}
          nodes={graph.nodes}
          prefill={connect.prefill}
          onClose={connectClosed}
        />
      ) : null}
    </div>
  );
}

const SNAP: [number, number] = [GRID_X, GRID_Y];
const minimapColor = (node: CanvasNode) =>
  BLOCK_STYLE[node.type === 'draft' ? node.data.draft.type : node.data.summary.type].right;

/**
 * When the canvas itself can't be drawn (PRD section 11: "error offers List View"), the same
 * snapshot is still readable as List View. A failed fetch is the section's ProblemAlert instead.
 */
class CanvasErrorBoundary extends Component<
  { children: ReactNode; onOpenList: () => void },
  { failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center gap-3 rounded-card border border-line bg-surface p-4"
      >
        <p>{GRAPH_COPY.drawFailed}</p>
        <button type="button" onClick={this.props.onOpenList} className="btn btn-sm">
          Open List View
        </button>
      </div>
    );
  }
}

const zoomSelector = (state: { transform: [number, number, number] }) =>
  Math.round(state.transform[2] * 100);

const ZOOM_BUTTON =
  'grid size-9 place-items-center rounded-[9px] hover:bg-subtle disabled:opacity-45 disabled:hover:bg-transparent';

/** Native buttons for the canvas viewport, so none of it needs a mouse or a gesture. */
function ZoomControls({ onFitAll }: { onFitAll: () => Promise<boolean> }) {
  const flow = useReactFlow();
  const store = useGraphViewStore();
  const zoom = useFlowStore(zoomSelector);
  const selectedIds = useGraphView((s) => s.selectedNodeIds);
  /** A button's move is the user's: saved as view state once it lands (BIB-34). */
  const moved = (done: Promise<boolean>) =>
    void done.then(() => store.getState().setViewport(flow.getViewport()));
  return (
    <div
      role="toolbar"
      aria-label="Zoom"
      className="absolute right-3 bottom-3 z-10 scene-float flex items-center p-0.5"
    >
      <button
        type="button"
        aria-label="Zoom out"
        title="Zoom out"
        onClick={() => moved(flow.zoomOut())}
        className={ZOOM_BUTTON}
      >
        <Minus aria-hidden="true" className="size-4" />
      </button>
      <span className="min-w-[4ch] text-center text-[13px]" aria-live="off">
        {zoom}%
      </span>
      <button
        type="button"
        aria-label="Zoom in"
        title="Zoom in"
        onClick={() => moved(flow.zoomIn())}
        className={ZOOM_BUTTON}
      >
        <Plus aria-hidden="true" className="size-4" />
      </button>
      <button
        type="button"
        aria-label="Fit all"
        title="Fit all"
        onClick={() => moved(onFitAll())}
        className={ZOOM_BUTTON}
      >
        <Maximize aria-hidden="true" className="size-4" />
      </button>
      <button
        type="button"
        aria-label="Fit selection"
        title="Fit selection"
        disabled={selectedIds.length === 0}
        onClick={() => moved(flow.fitView({ ...FIT, nodes: selectedIds.map((id) => ({ id })) }))}
        className={ZOOM_BUTTON}
      >
        <ScanSearch aria-hidden="true" className="size-4" />
      </button>
    </div>
  );
}

/** What the blocks mean, in pictures and words. */
function SceneKey() {
  return (
    <details className="absolute bottom-3 left-3 z-10 max-w-[calc(100%-1.5rem)] scene-float max-[899px]:hidden">
      <summary className="cursor-pointer px-3 py-1.5 text-[13px] font-semibold">Key</summary>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-1 px-3 pb-2.5 text-[13px]">
        {STUDY_NODE_TYPES.map((type) => (
          <li key={type} className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="grid size-7 shrink-0 place-items-center rounded-lg"
              style={{ background: BLOCK_STYLE[type].top }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- a small local picture */}
              <img src={pictureSrc(type)} alt="" width={26} height={26} loading="lazy" />
            </span>
            {NODE_TYPE_NAMES[type]}
          </li>
        ))}
      </ul>
    </details>
  );
}

/**
 * "Saving layout…" / "Layout saved" / "Layout not saved" (Retry) / another tab (Reload) / moved
 * nodes deleted elsewhere. "Layout saved" only when nothing local is unsaved.
 */
function LayoutIndicator({
  status,
  onRetry,
  onReload,
}: {
  status: LayoutSaveStatus;
  onRetry: () => void;
  onReload: () => void;
}) {
  const text =
    status.state === 'saving'
      ? 'Saving layout…'
      : status.state === 'saved'
        ? 'Layout saved'
        : status.state === 'failed'
          ? 'Layout not saved.'
          : status.state === 'conflict'
            ? "Couldn't save the layout: it changed in another tab."
            : status.state === 'removed'
              ? 'Some moved nodes were removed elsewhere.'
              : '';
  return (
    <div className="ml-auto flex flex-wrap items-center gap-2">
      {/* The top bar shows what went well; here only what needs something from the reader. */}
      <p
        role="status"
        className={status.state === 'saving' || status.state === 'saved' ? 'sr-only' : undefined}
      >
        {text}
      </p>
      {status.state === 'failed' ? (
        <button type="button" onClick={onRetry} className="link">
          Retry
        </button>
      ) : null}
      {status.state === 'conflict' ? (
        <button type="button" onClick={onReload} className="link">
          Reload
        </button>
      ) : null}
    </div>
  );
}
