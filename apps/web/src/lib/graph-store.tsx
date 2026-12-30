'use client';

import type { StudyNodeType, Viewport } from '@bible-artisan/contracts';
import { createContext, type ReactNode, useContext, useState } from 'react';
import { createStore, type StoreApi, useStore } from 'zustand';
import type { FocusOption, HidingChoices, Positions, XY } from './graph-view';
import {
  EMPTY_HISTORY,
  pushSelection,
  type SelectionHistory,
  stepBack,
  stepForward,
} from './selection-history';
import { UndoProvider } from './undo';

/** Where a selection change came from (see `GraphViewState.selectionSource`). */
export type SelectionSource = 'canvas' | 'graph' | 'list';

/** The Graph section's two presentations of the same snapshot (BIB-29). */
export type GraphViewMode = 'graph' | 'list';

/**
 * "Play my study": the scene rebuilt one step at a time, up to `index`. The one mode that hides
 * nodes; null shows everything. Never saved, and it never changes the selection. The user steps
 * through it by hand; `playing` moves it on by itself.
 */
export interface Replay {
  index: number;
  playing: boolean;
}

/**
 * One study page's canvas interaction state (BIB-28, AGENTS.md: "canvas selection, drafts, and
 * the pending-save queue go in a lightweight client store"). It holds no server data and no text:
 * node ids, view options and coordinates only, in memory for the page session (never in the URL
 * or browser storage). Saved zoom, filters, selection, collapsed branches and show-only are
 * BIB-34's.
 */
export interface GraphViewState {
  /**
   * Shared by the canvas, List View and the Nodes list, in selection order; the last one is the
   * node whose detail is open.
   */
  selectedNodeIds: string[];
  /**
   * Where the latest selection came from. 'list': a pick in the Nodes list, which pans the canvas
   * to it. 'graph': an explicit pick in the Graph section (List View's Open and Show, Back /
   * Forward), which pans the canvas to it but, like any graph selection change, keeps an unsaved
   * node edit open. 'canvas': a canvas click or a List View checkbox, which never pans or steals
   * focus and keeps an unsaved node edit open.
   */
  selectionSource: SelectionSource;
  /** The selection asked for the open node's detail heading to take focus once it loads. */
  focusDetail: boolean;
  /** Back / Forward (BIB-29): every change to exactly one node, from any source. */
  history: SelectionHistory;
  /** Canvas or List View (BIB-29). The scene at every width; List View is one press away. */
  viewMode: GraphViewMode;
  hiddenTypes: ReadonlySet<StudyNodeType>;
  focus: FocusOption | null;
  /** The branch shown alone (BIB-60), or null for every branch. Ids only, never a name. */
  soloBranchId: string | null;
  /** Collapsed branches (BIB-60), in the order they were collapsed. */
  collapsedBranchIds: string[];
  /** Positions moved or arranged in this session, over the snapshot's (saved or not yet). */
  localPositions: Positions;
  /** Node ids whose local position still has to be saved (the pending-save queue), oldest first. */
  pendingIds: ReadonlySet<string>;
  /**
   * The canvas viewport the user last panned or zoomed to (BIB-34), saved as view state; null
   * until they do. Presentation only, in canvas units, never React Flow's serialization.
   */
  viewport: Viewport | null;
  /** The step chosen on the path (its event's id) while its item stays selected; null otherwise. */
  stepId: string | null;
  replay: Replay | null;
  /**
   * The node whose open edit on the Nodes tab isn't saved: it can't change type meanwhile, and
   * deleting it warns that the edit would be lost.
   */
  unsavedNodeId: string | null;
  /** The latest arrangement's ids still queued: they are saved together, in one request. */
  pendingGroup: ReadonlySet<string>;

  select: (ids: string[], source: SelectionSource, options?: { focusDetail?: boolean }) => void;
  /** Chooses a step: selects its item (which brings it into view) and ends any replay. */
  goToStep: (stepId: string, nodeId: string) => void;
  setReplay: (replay: Replay | null) => void;
  setUnsavedNode: (nodeId: string | null) => void;
  /** The detail heading took focus (or no longer should). */
  detailFocused: () => void;
  /**
   * Selects the previous (`-1`) or next (`+1`) history entry still in the snapshot, without adding
   * one. Returns the selected id, or null at that end.
   */
  stepHistory: (delta: -1 | 1, live: ReadonlySet<string>) => string | null;
  setViewMode: (mode: GraphViewMode) => void;
  toggleType: (type: StudyNodeType) => void;
  setFocus: (focus: FocusOption | null) => void;
  /** Shows only this branch (null: every branch). Only one at a time. */
  setSoloBranch: (branchId: string | null) => void;
  toggleCollapsed: (branchId: string) => void;
  /** Takes the choices without those that hid an item the user asked for (`withoutHiding`). */
  reveal: (choices: HidingChoices) => void;
  /** Drops show-only and collapsed ids that are no longer branches of the snapshot. */
  keepBranches: (branchIds: readonly string[]) => void;
  /**
   * Places nodes locally and queues them for saving. `together` (an arrangement, at most one
   * request's worth) queues them as one group, after everything queued before.
   */
  move: (positions: Record<string, XY>, options?: { together?: boolean }) => void;
  /**
   * Takes up to `max` queued ids off the queue (oldest first) for one request, never splitting
   * the group: when everything fits it all goes at once; otherwise the earlier moves go first and
   * the group goes on its own.
   */
  takePending: (max: number) => string[];
  /** Puts ids back on the queue (a request that must be resent). */
  requeue: (ids: readonly string[]) => void;
  /** Forgets local positions (and queued saves) of these nodes: the server's layout wins. */
  forget: (ids: readonly string[]) => void;
  /** The user moved or zoomed the canvas. */
  setViewport: (viewport: Viewport) => void;
}

export type GraphViewStore = StoreApi<GraphViewState>;

export function createGraphViewStore(
  initial: { soloBranchId?: string | null } = {},
): GraphViewStore {
  return createStore<GraphViewState>()((set, get) => ({
    selectedNodeIds: [],
    selectionSource: 'canvas',
    focusDetail: false,
    history: EMPTY_HISTORY,
    viewMode: 'graph',
    hiddenTypes: new Set(),
    focus: null,
    soloBranchId: initial.soloBranchId ?? null,
    collapsedBranchIds: [],
    localPositions: {},
    pendingIds: new Set(),
    pendingGroup: new Set(),
    viewport: null,
    stepId: null,
    replay: null,
    unsavedNodeId: null,

    select: (ids, source, { focusDetail = false } = {}) =>
      set(({ history }) => ({
        stepId: null,
        replay: null,
        selectedNodeIds: ids,
        selectionSource: source,
        focusDetail,
        // Multi-select and clearing neither add an entry nor drop the forward ones.
        history: ids.length === 1 ? pushSelection(history, ids[0] as string) : history,
      })),
    goToStep: (stepId, nodeId) => {
      get().select([nodeId], 'graph');
      set({ stepId });
    },
    setReplay: (replay) => set({ replay }),
    setUnsavedNode: (unsavedNodeId) => set({ unsavedNodeId }),
    detailFocused: () => set({ focusDetail: false }),
    stepHistory: (delta, live) => {
      const { history } = get();
      const next = (delta === -1 ? stepBack : stepForward)(history, live);
      set(
        next.id
          ? {
              history: next.history,
              stepId: null,
              replay: null,
              selectedNodeIds: [next.id],
              selectionSource: 'graph',
              focusDetail: false,
            }
          : { history: next.history },
      );
      return next.id;
    },
    setViewMode: (viewMode) => set({ viewMode }),
    toggleType: (type) =>
      set(({ hiddenTypes }) => {
        const next = new Set(hiddenTypes);
        if (!next.delete(type)) next.add(type);
        return { hiddenTypes: next };
      }),
    setFocus: (focus) => set({ focus }),
    setSoloBranch: (soloBranchId) => set({ soloBranchId }),
    toggleCollapsed: (branchId) =>
      set(({ collapsedBranchIds }) => ({
        collapsedBranchIds: collapsedBranchIds.includes(branchId)
          ? collapsedBranchIds.filter((id) => id !== branchId)
          : [...collapsedBranchIds, branchId],
      })),
    reveal: (choices) => set(choices),
    keepBranches: (branchIds) => {
      const { soloBranchId, collapsedBranchIds } = get();
      const live = new Set(branchIds);
      const collapsed = collapsedBranchIds.filter((id) => live.has(id));
      const solo = soloBranchId && live.has(soloBranchId) ? soloBranchId : null;
      if (solo === soloBranchId && collapsed.length === collapsedBranchIds.length) return;
      set({ soloBranchId: solo, collapsedBranchIds: collapsed });
    },
    move: (positions, { together = false } = {}) =>
      set(({ localPositions, pendingIds, pendingGroup }) => {
        const ids = Object.keys(positions);
        const moved = new Set(ids);
        return {
          localPositions: { ...localPositions, ...positions },
          pendingIds: together
            ? new Set([...[...pendingIds].filter((id) => !moved.has(id)), ...ids])
            : new Set([...pendingIds, ...ids]),
          pendingGroup: together ? moved : pendingGroup,
        };
      }),
    takePending: (max) => {
      const { pendingIds, pendingGroup } = get();
      const queued = [...pendingIds];
      const earlier = queued.filter((id) => !pendingGroup.has(id));
      const ids =
        queued.length <= max || earlier.length === 0 ? queued.slice(0, max) : earlier.slice(0, max);
      const taken = new Set(ids);
      set({
        pendingIds: new Set(queued.filter((id) => !taken.has(id))),
        pendingGroup: new Set([...pendingGroup].filter((id) => !taken.has(id))),
      });
      return ids;
    },
    requeue: (ids) => set(({ pendingIds }) => ({ pendingIds: new Set([...ids, ...pendingIds]) })),
    forget: (ids) =>
      set(({ localPositions, pendingIds, pendingGroup }) => {
        const gone = new Set(ids);
        return {
          localPositions: Object.fromEntries(
            Object.entries(localPositions).filter(([id]) => !gone.has(id)),
          ),
          pendingIds: new Set([...pendingIds].filter((id) => !gone.has(id))),
          pendingGroup: new Set([...pendingGroup].filter((id) => !gone.has(id))),
        };
      }),
    setViewport: (viewport) => set({ viewport }),
  }));
}

const GraphViewContext = createContext<GraphViewStore | null>(null);

/**
 * One store per study page, shared by its Graph and Nodes sections. `initialSoloBranchId` (BIB-34,
 * the page URL's `?branch=`): the branch a resume restores, shown alone until the user changes it;
 * an id that is not a branch of the snapshot is dropped by `keepBranches`.
 */
export function GraphViewProvider({
  children,
  initialSoloBranchId = null,
}: {
  children: ReactNode;
  initialSoloBranchId?: string | null;
}) {
  const [store] = useState(() => createGraphViewStore({ soloBranchId: initialSoloBranchId }));
  // BIB-63: the page's undo / redo stack lives and ends with this store.
  return (
    <GraphViewContext.Provider value={store}>
      <UndoProvider>{children}</UndoProvider>
    </GraphViewContext.Provider>
  );
}

export function useGraphViewStore(): GraphViewStore {
  const store = useContext(GraphViewContext);
  if (!store) throw new Error('useGraphViewStore needs a GraphViewProvider');
  return store;
}

/** The study page's store, or null outside one (a panel rendered on its own). */
export function useOptionalGraphViewStore(): GraphViewStore | null {
  return useContext(GraphViewContext);
}

export function useGraphView<T>(selector: (state: GraphViewState) => T): T {
  return useStore(useGraphViewStore(), selector);
}
