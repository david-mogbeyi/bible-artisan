'use client';

import type { PublishedStudy } from '@bible-artisan/contracts';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { type ReactNode, useEffect, useId, useMemo, useRef } from 'react';
import {
  FROM_AI,
  playerStage,
  type PlayerStep,
  playerSteps,
  type PublishedViewName,
  sameStepIn,
  stepTitle,
  views,
} from '@/lib/published-view';
import { useNarrowViewport } from '@/lib/viewport';
import { PlayerScene } from './player-scene';
import { PlayerStepContent } from './player-step';

/** Where the arrow keys already mean something: text, choices, and what floats over the page. */
const KEEPS_ARROWS =
  'input, textarea, select, [contenteditable="true"], [role="menu"], [role="listbox"], [role="tablist"], [role="slider"], dialog, [role="dialog"]';

const VIEW_NAMES: Record<PublishedViewName, string> = {
  lesson: 'Lesson',
  journey: 'Full journey',
};

/**
 * A published study, one step at a time: the scene built up to it, the step in words with Back and
 * Next, and an outline of every step. The reader page and the author's preview are both this, so
 * the author sees what a reader will. Everything the scene shows can be read beside it.
 */
export function PublishedPlayer({
  study,
  view,
  step: index,
  onMove,
  titleAs: Title = 'h1',
  aside,
}: {
  study: PublishedStudy;
  view: PublishedViewName;
  /** The current step, counted from 0. */
  step: number;
  onMove: (view: PublishedViewName, step: number) => void;
  titleAs?: 'h1' | 'h2';
  /** Beside the title. */
  aside?: ReactNode;
}) {
  const stage = useMemo(() => playerStage(study), [study]);
  const steps = useMemo(() => playerSteps(study, view), [study, view]);
  const step = steps[index];
  const last = steps.length - 1;
  const known = views(study);
  const narrow = useNarrowViewport();
  const scene = useRef<HTMLDivElement>(null);
  const side = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLElement>(null);

  const go = (next: number) => {
    if (next >= 0 && next <= last && next !== index) onMove(view, next);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const by = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      if (by === 0 || event.defaultPrevented) return;
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.target instanceof Element && event.target.closest(KEEPS_ARROWS)) return;
      const next = index + by;
      if (next < 0 || next > last) return;
      event.preventDefault();
      onMove(view, next);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index, last, onMove, view]);

  // A new step is read from its start, wherever the last one was left.
  const shown = useRef(step?.id);
  useEffect(() => {
    if (shown.current === step?.id) return;
    shown.current = step?.id;
    if (narrow) scene.current?.scrollIntoView?.({ block: 'start' });
    else side.current?.scrollTo?.({ top: 0 });
  }, [narrow, step?.id]);

  return (
    <div className="player">
      <div className="player-stage">
        <header className="flex flex-wrap items-start justify-between gap-x-5 gap-y-2 px-1">
          <div className="min-w-0 flex-1 basis-64">
            <Title className="text-2xl break-words">{study.title}</Title>
            {study.authorName ? (
              <p className="mt-0.5 break-words text-muted">By {study.authorName}</p>
            ) : null}
          </div>
          {aside}
        </header>
        <div ref={scene} className="scene-stage player-scene">
          <PlayerScene stage={stage} steps={steps} index={index} />
        </div>
      </div>
      <div ref={side} className="player-side">
        {known.length > 1 ? (
          <div className="px-4 pt-4">
            <div role="group" aria-label="View" className="segmented w-full">
              {known.map((name) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={name === view}
                  onClick={() => {
                    if (name !== view) onMove(name, sameStepIn(study, view, index, name));
                  }}
                  className="btn btn-sm flex-1"
                >
                  {VIEW_NAMES[name]}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        <section
          ref={card}
          tabIndex={-1}
          aria-label="Current step"
          className="flex flex-col gap-3.5 p-4 outline-none"
        >
          <p role="status" className="sr-only">
            {step ? `Step ${index + 1} of ${steps.length}: ${stepTitle(step)}, ${step.label}` : ''}
          </p>
          {view === 'lesson' && index === 0 && study.introduction ? (
            <AuthorWords
              title="Introduction"
              words={study.introduction}
              className="border-b pb-3.5"
            />
          ) : null}
          {step ? (
            <PlayerStepContent
              key={step.id}
              step={step}
              position={`Step ${index + 1} of ${steps.length}`}
            />
          ) : null}
          {view === 'lesson' && index === last && study.closingWords ? (
            <AuthorWords
              title="Closing words"
              words={study.closingWords}
              className="border-t pt-3.5"
            />
          ) : null}
        </section>
        {/* aria-disabled at the ends, not disabled: the keyboard keeps its place. */}
        <div className="player-move">
          <button
            type="button"
            aria-label="Back to the previous step"
            aria-disabled={index <= 0}
            onClick={() => go(index - 1)}
            className="btn"
          >
            <ArrowLeft aria-hidden="true" className="size-4" />
            Back
          </button>
          <button
            type="button"
            aria-label="Next step"
            aria-disabled={index >= last}
            onClick={() => go(index + 1)}
            className="btn btn-primary flex-1"
          >
            Next
            <ArrowRight aria-hidden="true" className="size-4" />
          </button>
        </div>
        <Outline
          steps={steps}
          index={index}
          onChoose={(next) => {
            go(next);
            // The step is above the list: the keyboard goes on from its words.
            card.current?.focus({ preventScroll: true });
          }}
        />
      </div>
    </div>
  );
}

/** What the author says before the lesson's first step, or after its last. */
function AuthorWords({
  title,
  words,
  className,
}: {
  title: string;
  words: string;
  /** The line between them and the step. */
  className: string;
}) {
  return (
    <div className={`border-line ${className}`}>
      <h2 className="mb-1 text-[13px] !font-bold !tracking-normal text-muted">{title}</h2>
      <p className="break-words whitespace-pre-wrap">{words}</p>
    </div>
  );
}

/** Every step in order, each one a way to it. */
function Outline({
  steps,
  index,
  onChoose,
}: {
  steps: readonly PlayerStep[];
  index: number;
  onChoose: (index: number) => void;
}) {
  const headingId = useId();
  return (
    <nav aria-labelledby={headingId} className="border-t border-line p-4">
      <h2 id={headingId} className="section-label !tracking-normal">
        All steps
      </h2>
      <ol className="-mx-2 mt-1.5 flex flex-col">
        {steps.map((step, i) => (
          <li key={step.id}>
            <button
              type="button"
              aria-current={i === index ? 'step' : undefined}
              onClick={() => onChoose(i)}
              className={`flex w-full items-baseline gap-2.5 rounded-control px-2 py-1.5 text-left hover:bg-subtle ${
                i === index ? 'bg-(--color-current) font-semibold' : ''
              }`}
            >
              <span className="w-5 shrink-0 text-right text-[13px] text-muted tabular-nums">
                {i + 1}
              </span>
              <span className="min-w-0">
                <span className="line-clamp-2 break-words">{step.label}</span>
                <span className="block text-[13px] font-normal text-muted">
                  {[stepTitle(step), step.node.fromAi ? FROM_AI : null].filter(Boolean).join(' · ')}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}
