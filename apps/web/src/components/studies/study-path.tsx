'use client';

import { NODE_TYPE_NAMES } from '@bible-artisan/contracts';
import { useEffect, useId, useRef } from 'react';
import { useGraphView, useGraphViewStore } from '@/lib/graph-store';
import { currentStepIndex, type StudyStep } from '@/lib/steps';

/** The step being looked at, shared by the path and the step panel. */
export function useCurrentStep(steps: readonly StudyStep[]): number {
  const stepId = useGraphView((s) => s.stepId);
  const selectedId = useGraphView((s) => s.selectedNodeIds.at(-1) ?? null);
  const replayIndex = useGraphView((s) => s.replay?.index ?? null);
  return currentStepIndex(steps, { stepId, selectedId, replayIndex });
}

/**
 * Moves to a step. While the study is being played it is the replay that moves, forward or back, so
 * later nodes stay hidden; otherwise the step's node is selected.
 */
export function useGoToStep(steps: readonly StudyStep[]): (index: number) => void {
  const store = useGraphViewStore();
  return (index) => {
    const step = steps[index];
    if (!step) return;
    const { replay, setReplay, goToStep } = store.getState();
    if (replay) setReplay({ index, playing: false });
    else goToStep(step.id, step.nodeId);
  };
}

/** What a step is called: its item, and what happened to it when it wasn't new. */
export function stepName(step: StudyStep): string {
  const type = NODE_TYPE_NAMES[step.node.type];
  return step.change ? `${type} ${step.change.toLowerCase()}` : type;
}

/**
 * "In this study": every step in order, as numbered circles on a line. Choosing one selects its item
 * and moves the scene to it; nothing is hidden, unless the study is being played. Steps already passed have a filled circle and a
 * heavier line, and the current one also says so to a screen reader (`aria-current`).
 */
export function StudyPath({
  steps,
  loading = false,
  onChoose,
}: {
  steps: readonly StudyStep[];
  /** Keeps the path's place while the steps load, so the scene above doesn't change size. */
  loading?: boolean;
  onChoose?: () => void;
}) {
  const headingId = useId();
  const goTo = useGoToStep(steps);
  const current = useCurrentStep(steps);
  const scroller = useRef<HTMLDivElement>(null);
  const currentItem = useRef<HTMLLIElement>(null);

  // Keeps the current step in sight inside the strip, without moving the page.
  useEffect(() => {
    const box = scroller.current;
    const item = currentItem.current;
    if (!box || !item) return;
    const left = item.offsetLeft - (box.clientWidth - item.offsetWidth) / 2;
    box.scrollTo?.({ left });
  }, [current, steps.length]);

  if (steps.length === 0) {
    return loading ? <div aria-hidden="true" className="h-[7.75rem] shrink-0" /> : null;
  }
  return (
    <section aria-labelledby={headingId} className="min-h-[7.75rem] shrink-0 px-1 pt-1">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id={headingId} className="text-[15px] !tracking-normal">
          In this study
        </h2>
        <p className="text-[13px] text-muted">
          Step {current + 1} of {steps.length}
        </p>
      </div>
      <div ref={scroller} className="relative -mx-1 overflow-x-auto px-1 pt-2 pb-1">
        <ol className="isolate flex">
          {steps.map((step, index) => {
            const isCurrent = index === current;
            const done = index <= current;
            return (
              <li
                key={step.id}
                ref={isCurrent ? currentItem : undefined}
                className="relative min-w-[94px] flex-1"
              >
                {index > 0 ? (
                  <span
                    aria-hidden="true"
                    className={`absolute top-[18px] right-1/2 -z-10 w-full -translate-y-1/2 ${
                      done ? 'h-[3px] bg-accent' : 'h-[2px] bg-line-strong'
                    }`}
                  />
                ) : null}
                <button
                  type="button"
                  aria-current={isCurrent ? 'step' : undefined}
                  onClick={() => {
                    goTo(index);
                    onChoose?.();
                  }}
                  className={`flex w-full flex-col items-center gap-1 group/step rounded-control px-1 py-[3px] text-center text-[13px] leading-snug hover:text-ink ${
                    isCurrent ? 'font-bold text-ink' : 'text-muted'
                  }`}
                >
                  <span
                    className={`grid size-[30px] shrink-0 place-items-center rounded-full border-2 text-[13.5px] font-bold transition-colors ${
                      isCurrent
                        ? 'border-accent bg-accent text-on-accent ring-3 ring-current-step'
                        : done
                          ? 'border-accent bg-accent-soft text-accent-hover group-hover/step:bg-(--color-current)'
                          : 'border-line-strong bg-raise text-ink group-hover/step:border-accent'
                    }`}
                  >
                    {index + 1}
                  </span>
                  {/* What the step is comes first for a screen reader; the item's words follow. */}
                  <span className="sr-only">{stepName(step)}: </span>
                  <span className="line-clamp-2 break-words">
                    {step.change ? `${step.change}: ` : ''}
                    {step.node.label}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
