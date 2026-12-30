'use client';

import '@xyflow/react/dist/style.css';
import {
  getViewportForBounds,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useStore,
} from '@xyflow/react';
import { Maximize, Minus, Plus } from 'lucide-react';
import { Component, type ReactNode, useEffect, useMemo, useRef } from 'react';
import { NODE_TYPES } from '@/components/graph/graph-node';
import { EDGE_TYPES, SceneGround } from '@/components/graph/scene-wire';
import { SceneDefs } from '@/components/scene/block';
import { fitNodeIds, MAX_ZOOM, MIN_ZOOM, NODE_HEIGHT, NODE_WIDTH } from '@/lib/graph-view';
import { prefersReducedMotion } from '@/lib/motion';
import { type PlayerStage, type PlayerStep, sceneAt } from '@/lib/published-view';
import { useNarrowViewport } from '@/lib/viewport';

export const SCENE_COPY = {
  label: 'The scene so far',
  failed: "The scene couldn't be drawn. The steps say everything it shows.",
} as const;

const CAMERA_MS = 700;
/** The camera never comes nearer than this, nor goes further away to show a link's other end. */
const NEAREST = 0.95;
const FURTHEST = 0.5;
/** On a phone the scene is small: the current block, at a size its words can be read at. */
const PHONE_FURTHEST = 0.62;
const PADDING = 0.14;
/** The zoom buttons' strip, which on a phone would otherwise lie over the current block's words. */
const PHONE_BUTTONS = 60;
/** Past this many blocks only those on screen are drawn, and coming on screen is not news. */
const MANY = 100;

const sizeOf = (state: { width: number; height: number }) => `${state.width}x${state.height}`;

/** The published study's scene, built up to the current step. To look at only: nothing in it moves. */
export function PlayerScene(props: {
  stage: PlayerStage;
  steps: readonly PlayerStep[];
  index: number;
}) {
  return (
    <SceneBoundary>
      <ReactFlowProvider>
        <Scene {...props} />
      </ReactFlowProvider>
    </SceneBoundary>
  );
}

function Scene({
  stage,
  steps,
  index,
}: {
  stage: PlayerStage;
  steps: readonly PlayerStep[];
  index: number;
}) {
  const flow = useReactFlow();
  const narrow = useNarrowViewport();
  const { nodes, edges, near } = useMemo(() => sceneAt(stage, steps, index), [index, stage, steps]);
  const size = useStore(sizeOf);
  /** The step the camera last looked at: only a move to another one glides. */
  const lookedAt = useRef<string | null>(null);

  const lookAt = (ids: Iterable<string>, furthest: number, glide: boolean) => {
    const [width = 0, full = 0] = size.split('x').map(Number);
    if (width === 0 || full === 0) return;
    const height = narrow ? full - PHONE_BUTTONS : full;
    const shown = fitNodeIds(ids, stage.positions, near[0] ?? null, { width, height }, furthest);
    const at = shown.flatMap((id) => stage.positions[id] ?? []);
    if (at.length === 0) return;
    const x = Math.min(...at.map((p) => p.x));
    const y = Math.min(...at.map((p) => p.y));
    const bounds = {
      x,
      y,
      width: Math.max(...at.map((p) => p.x)) + NODE_WIDTH - x,
      height: Math.max(...at.map((p) => p.y)) + NODE_HEIGHT - y,
    };
    void flow.setViewport(
      getViewportForBounds(bounds, width, height, furthest, NEAREST, PADDING),
      glide && !prefersReducedMotion() ? { duration: CAMERA_MS } : undefined,
    );
  };
  useEffect(() => {
    const step = steps[index]?.id ?? null;
    lookAt(near, narrow ? PHONE_FURTHEST : FURTHEST, lookedAt.current !== null);
    if (size !== '0x0') lookedAt.current = step;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new step, or a new size, and nothing else
  }, [index, steps, size, narrow]);

  return (
    <div
      role="group"
      aria-label={SCENE_COPY.label}
      className="absolute inset-0"
      // Each new block drops into place, as in "Play my study".
      data-replaying={nodes.length <= MANY ? '' : undefined}
    >
      <SceneDefs />
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        minZoom={MIN_ZOOM}
        maxZoom={MAX_ZOOM}
        nodesDraggable={false}
        nodesConnectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        elementsSelectable={false}
        disableKeyboardA11y
        deleteKeyCode={null}
        selectionKeyCode={null}
        // On a phone a swipe over the scene scrolls the page; two fingers move the scene.
        panOnDrag={!narrow}
        zoomOnScroll={!narrow}
        preventScrolling={!narrow}
        onlyRenderVisibleElements={nodes.length > MANY}
        attributionPosition="bottom-left"
      >
        <SceneGround />
      </ReactFlow>
      <div
        role="toolbar"
        aria-label="Zoom"
        className="absolute right-3 bottom-3 z-10 scene-float flex items-center p-0.5"
      >
        <ZoomButton label="Zoom out" onClick={() => void flow.zoomOut()}>
          <Minus aria-hidden="true" className="size-4" />
        </ZoomButton>
        <ZoomButton label="Zoom in" onClick={() => void flow.zoomIn()}>
          <Plus aria-hidden="true" className="size-4" />
        </ZoomButton>
        <ZoomButton
          label="Show the whole scene"
          onClick={() =>
            lookAt(
              nodes.map((node) => node.id),
              MIN_ZOOM,
              true,
            )
          }
        >
          <Maximize aria-hidden="true" className="size-4" />
        </ZoomButton>
      </div>
    </div>
  );
}

function ZoomButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="grid size-9 place-items-center rounded-[9px] hover:bg-subtle"
    >
      {children}
    </button>
  );
}

/** Without the scene the steps can still be read. */
class SceneBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? (
      <p className="absolute inset-0 grid place-items-center p-6 text-center text-muted">
        {SCENE_COPY.failed}
      </p>
    ) : (
      this.props.children
    );
  }
}
