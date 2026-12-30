'use client';

import {
  MAX_PUBLICATION_WHY_LENGTH,
  MAX_PUBLICATION_WORDS_LENGTH,
  NODE_TYPE_NAMES,
} from '@bible-artisan/contracts';
import { ArrowDown, ArrowUp, GripVertical } from 'lucide-react';
import { type DragEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  lessonOf,
  type LessonStep,
  moveTo,
  outOfOrder,
  type PublicationDraft,
  setWhy,
} from './publication-draft';

export const LESSON_COPY = {
  explained: 'Put the steps in the order you would teach them.',
  none: "No step is in the lesson, so readers get the full journey, and an introduction or closing words won't be published. Choose Lesson for a step above to start one.",
} as const;

/** Two steps of one conclusion can say the same, so a control names its step's number too. */
const called = ({ step, number }: Pick<LessonStep, 'step' | 'number'>) =>
  `step ${number}, ${step.label}`;

type Update = (change: (draft: PublicationDraft) => PublicationDraft) => void;
type Side = 'before' | 'after';

/** The lesson as readers will meet it: the introduction, its steps in order, the closing words. */
export function PublishLesson({ draft, onChange }: { draft: PublicationDraft; onChange: Update }) {
  const id = useId();
  const lesson = useMemo(() => lessonOf(draft), [draft]);
  const warnings = useMemo(() => outOfOrder(draft), [draft]);
  const [said, setSaid] = useState('');
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<{ stepId: string; side: Side } | null>(null);
  /**
   * The button just used: its row moves in the page, and the browser may drop the focus with it. When
   * it doesn't, focusing again scrolls nothing, so the button is brought into view as well.
   */
  const used = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    used.current?.focus();
    used.current?.scrollIntoView?.({ block: 'nearest' });
    used.current = null;
  }, [lesson]);

  const move = (entry: LessonStep, index: number) => {
    onChange((now) => moveTo(now, entry.step.id, index));
    const then = moveTo(draft, entry.step.id, index);
    const inLesson = lessonOf(then);
    // The warning can appear on another row than the one moved, so it is said here too.
    const warned = [...outOfOrder(then)].flatMap(([stepId, cameFirst]) => {
      const number = inLesson.find(({ step }) => step.id === stepId)?.number;
      return warnings.get(stepId) === cameFirst
        ? []
        : [`Step ${number} is linked to step ${cameFirst}, which came first in your study.`];
    });
    setSaid(
      [
        `Step ${entry.number}, ${entry.step.label}: now ${index + 1} of ${lesson.length} in the lesson.`,
        ...warned,
      ].join(' '),
    );
  };
  const drop = () => {
    const from = lesson.findIndex(({ step }) => step.id === dragged);
    const target = lesson.findIndex(({ step }) => step.id === over?.stepId);
    const entry = lesson[from];
    setDragged(null);
    setOver(null);
    if (!entry || !over || target === -1) return;
    // The place it was dropped at, counted without the step itself.
    const place = target + (over.side === 'after' ? 1 : 0) - (from < target ? 1 : 0);
    const index = from === target ? from : place;
    if (index !== from) move(entry, index);
  };

  return (
    <section aria-labelledby={`${id}-heading`} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id={`${id}-heading`} className="text-base">
          Lesson
        </h2>
        <p className="text-[13px] text-muted">
          {lesson.length > 0 ? LESSON_COPY.explained : LESSON_COPY.none}
        </p>
      </div>
      <Words
        label="Introduction (optional)"
        value={draft.introduction}
        onChange={(introduction) => onChange((now) => ({ ...now, introduction }))}
      />
      {lesson.length > 0 ? (
        <ol aria-label="Lesson steps" className="flex flex-col">
          {lesson.map((entry, index) => (
            <LessonRow
              key={entry.step.id}
              entry={entry}
              position={index + 1}
              isLast={index === lesson.length - 1}
              cameFirst={warnings.get(entry.step.id)}
              isDragged={dragged === entry.step.id}
              line={
                dragged && dragged !== entry.step.id && over?.stepId === entry.step.id
                  ? over.side
                  : null
              }
              onMove={(by, button) => {
                used.current = button;
                move(entry, index + by);
              }}
              onWhy={(why) => onChange((now) => setWhy(now, entry.step.id, why))}
              onDragStart={() => setDragged(entry.step.id)}
              onDragEnd={() => {
                setDragged(null);
                setOver(null);
              }}
              onDragOver={(event) => {
                if (!dragged) return;
                event.preventDefault();
                const { top, height } = event.currentTarget.getBoundingClientRect();
                const side = event.clientY < top + height / 2 ? 'before' : 'after';
                if (over?.stepId !== entry.step.id || over.side !== side) {
                  setOver({ stepId: entry.step.id, side });
                }
              }}
              onDrop={(event) => {
                if (!dragged) return;
                event.preventDefault();
                drop();
              }}
            />
          ))}
        </ol>
      ) : null}
      <p role="status" className="sr-only">
        {said}
      </p>
      <Words
        label="Closing words (optional)"
        value={draft.closingWords}
        onChange={(closingWords) => onChange((now) => ({ ...now, closingWords }))}
      />
    </section>
  );
}

function Words({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      <textarea
        id={id}
        rows={3}
        value={value}
        maxLength={MAX_PUBLICATION_WORDS_LENGTH}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

function LessonRow({
  entry: { step, number, why },
  position,
  isLast,
  cameFirst,
  isDragged,
  line,
  onMove,
  onWhy,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
}: {
  entry: LessonStep;
  position: number;
  isLast: boolean;
  /** The number of a linked step that the reader meets only later. */
  cameFirst: number | undefined;
  isDragged: boolean;
  /** Where a dragged step would land. */
  line: Side | null;
  onMove: (by: -1 | 1, button: HTMLButtonElement) => void;
  onWhy: (why: string) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onDragOver: (event: DragEvent<HTMLLIElement>) => void;
  onDrop: (event: DragEvent<HTMLLIElement>) => void;
}) {
  const id = useId();
  const row = useRef<HTMLLIElement>(null);
  const type = NODE_TYPE_NAMES[step.type];
  const name = step.change ? `${type} ${step.change.toLowerCase()}` : type;
  return (
    <li
      ref={row}
      data-drop={line ?? undefined}
      onDragOver={onDragOver}
      onDrop={onDrop}
      className={`lesson-row grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-2 border-t border-line py-3 first:border-t-0 ${
        isDragged ? 'opacity-50' : ''
      }`}
    >
      <span className="pt-0.5 text-[13px] text-muted tabular-nums" aria-hidden="true">
        {position}
      </span>
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-1.5 text-[13px] text-muted">
              <span className="tag" style={{ background: `var(--color-node-${step.type}-soft)` }}>
                {name}
              </span>
              Step {number} in your study
            </p>
            <p className="mt-1 line-clamp-3 break-words">{step.label}</p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {/* For a mouse. The buttons do the same for everyone else. */}
            <span
              draggable
              aria-hidden="true"
              title="Drag to move"
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = 'move';
                // Firefox starts no drag without data. Nothing else takes this kind of it.
                event.dataTransfer.setData('application/x-lesson-step', '1');
                if (row.current) event.dataTransfer.setDragImage(row.current, 0, 0);
                onDragStart();
              }}
              onDragEnd={onDragEnd}
              className="hidden size-8 cursor-grab place-items-center rounded-control text-muted hover:bg-subtle sm:grid"
            >
              <GripVertical className="size-4" />
            </span>
            {([-1, 1] as const).map((by) => {
              const atEnd = by === -1 ? position === 1 : isLast;
              const words = by === -1 ? 'Move up' : 'Move down';
              const Icon = by === -1 ? ArrowUp : ArrowDown;
              return (
                <button
                  key={by}
                  type="button"
                  aria-label={`${words}: ${called({ step, number })}`}
                  title={words}
                  // Not disabled at the ends: the keyboard keeps its place.
                  aria-disabled={atEnd ? true : undefined}
                  onClick={(event) => {
                    if (!atEnd) onMove(by, event.currentTarget);
                  }}
                  className="btn btn-sm !px-2"
                >
                  <Icon aria-hidden="true" className="size-4" />
                </button>
              );
            })}
          </div>
        </div>
        {cameFirst === undefined ? null : (
          <p id={`${id}-order`} className="text-[13px] text-warning">
            Linked to step {cameFirst}, which came first in your study.
          </p>
        )}
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-why`} className="text-[13px] text-muted">
            Why this matters (optional)<span className="sr-only">: {called({ step, number })}</span>
          </label>
          <textarea
            id={`${id}-why`}
            rows={2}
            value={why}
            maxLength={MAX_PUBLICATION_WHY_LENGTH}
            aria-describedby={cameFirst === undefined ? undefined : `${id}-order`}
            onChange={(event) => onWhy(event.target.value)}
          />
        </div>
      </div>
    </li>
  );
}
