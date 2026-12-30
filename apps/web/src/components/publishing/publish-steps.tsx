'use client';

import {
  NODE_STATUS_NAMES,
  NODE_TYPE_NAMES,
  type PublicationNote,
  type PublicationStep,
  type StepSetting,
} from '@bible-artisan/contracts';
import { useId } from 'react';
import { listItem } from '@/lib/nodes';
import { FROM_AI } from '@/lib/published-view';
import {
  isShared,
  newSteps,
  type PublicationDraft,
  setNote,
  setStep,
  shareAllNew,
  unsharedMentions,
} from './publication-draft';

export const STEPS_COPY = {
  isNew: 'New since you published',
  shareNew: 'Share all new steps',
  quotation:
    'A source is shared with its excerpt. Share only quotations you have the right to share.',
  aNote: 'An empty note',
  noLesson:
    'Journey only steps are what readers get, in the order you studied. Choose Lesson for the ones they should see first. Private steps are never shared.',
  settings:
    'Lesson steps are what readers see first, in your order. Journey only steps are there when they switch to the full journey. Private steps are never shared.',
} as const;

const SETTINGS: readonly { setting: StepSetting; name: string }[] = [
  { setting: 'lesson', name: 'Lesson' },
  { setting: 'journey', name: 'Journey only' },
  { setting: 'private', name: 'Private' },
];

const count = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/** Every step of the study, each with whether readers get it, and the notes that could go along. */
export function PublishSteps({
  draft,
  notes,
  onChange,
}: {
  draft: PublicationDraft;
  notes: readonly PublicationNote[];
  onChange: (change: (draft: PublicationDraft) => PublicationDraft) => void;
}) {
  const headingId = useId();
  const added = newSteps(draft).length;
  const shared = draft.steps.filter((step) => isShared(step.setting));
  const counts = [
    ...SETTINGS.map(({ setting, name }) => {
      const having = draft.steps.filter((step) => step.setting === setting).length;
      return `${name} ${having.toLocaleString('en-US')}`;
    }),
    added > 0 ? `New ${added.toLocaleString('en-US')}` : null,
  ].filter(Boolean);
  const numbers = new Map<string, number[]>();
  draft.steps.forEach((step, index) => {
    numbers.set(step.nodeId, [...(numbers.get(step.nodeId) ?? []), index + 1]);
  });
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id={headingId} className="text-base">
          Steps
        </h2>
        <p role="status" className="text-[13px] text-muted">
          {counts.join(' · ')}
        </p>
      </div>
      <p className="text-[13px] text-muted">
        {draft.steps.some((step) => step.setting === 'lesson')
          ? STEPS_COPY.settings
          : STEPS_COPY.noLesson}
      </p>
      {added > 0 ? (
        <div className="well flex flex-wrap items-center justify-between gap-3">
          <p>
            {count(added, 'step')} {added === 1 ? 'is' : 'are'} new since you published.{' '}
            {added === 1 ? 'It stays' : 'They stay'} out until you choose.
          </p>
          <button type="button" onClick={() => onChange(shareAllNew)} className="btn btn-sm">
            {STEPS_COPY.shareNew}
          </button>
        </div>
      ) : null}
      {shared.some((step) => step.type === 'source') ? (
        <p className="text-[13px] text-muted">{STEPS_COPY.quotation}</p>
      ) : null}
      <ol className="flex flex-col">
        {draft.steps.map((step, index) => (
          <StepRow
            key={step.id}
            step={step}
            number={index + 1}
            others={(numbers.get(step.nodeId) ?? []).filter((n) => n !== index + 1)}
            draft={draft}
            // A note is the node's, so it is asked about once, at the node's first step.
            notes={
              numbers.get(step.nodeId)?.[0] === index + 1
                ? notes.filter((note) => note.nodeId === step.nodeId)
                : []
            }
            onChange={onChange}
          />
        ))}
      </ol>
    </section>
  );
}

function StepRow({
  step,
  number,
  others,
  draft,
  notes,
  onChange,
}: {
  step: PublicationStep;
  number: number;
  /** The numbers of the same node's other steps. */
  others: readonly number[];
  draft: PublicationDraft;
  notes: readonly PublicationNote[];
  onChange: (change: (draft: PublicationDraft) => PublicationDraft) => void;
}) {
  const type = NODE_TYPE_NAMES[step.type];
  const name = step.change ? `${type} ${step.change.toLowerCase()}` : type;
  const { conclusion } = step;
  return (
    <li className="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-2 border-t border-line py-3 first:border-t-0">
      <span aria-hidden="true" className="pt-0.5 text-[13px] text-muted tabular-nums">
        {number}
      </span>
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="min-w-0 flex-1 basis-56">
            <p className="flex flex-wrap items-center gap-1.5 text-[13px] text-muted">
              <span className="tag" style={{ background: `var(--color-node-${step.type}-soft)` }}>
                {name}
              </span>
              {step.fromAi ? <span className="tag">{FROM_AI}</span> : null}
              {step.setting === null ? <span className="tag">{STEPS_COPY.isNew}</span> : null}
            </p>
            <p className="mt-1 break-words whitespace-pre-wrap">
              {conclusion ? conclusion.text : step.label}
            </p>
            {conclusion ? (
              <p className="text-[13px] break-words text-muted">
                {[
                  NODE_STATUS_NAMES[conclusion.status],
                  conclusion.reason ? `Why it changed: ${conclusion.reason}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            ) : null}
          </div>
          <div
            role="group"
            aria-label={`Step ${number}, ${name}: ${step.label}`}
            className="segmented"
          >
            {SETTINGS.map(({ setting, name: label }) => (
              <button
                key={setting}
                type="button"
                aria-pressed={step.setting === setting}
                onClick={() => onChange((now) => setStep(now, step.id, setting))}
                className="btn btn-sm"
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {step.setting === 'private' && others.length > 0 ? (
          <p className="text-[13px] text-muted">
            Private covers the whole node, so {count(others.length, 'step')}{' '}
            {`(${others.join(', ')}) ${others.length === 1 ? 'is' : 'are'} private too.`}
          </p>
        ) : null}
        {isShared(step.setting)
          ? notes.map((note) => (
              <NoteChoice key={note.id} note={note} draft={draft} onChange={onChange} />
            ))
          : null}
      </div>
    </li>
  );
}

function NoteChoice({
  note,
  draft,
  onChange,
}: {
  note: PublicationNote;
  draft: PublicationDraft;
  onChange: (change: (draft: PublicationDraft) => PublicationDraft) => void;
}) {
  const id = useId();
  const included = draft.includedNoteIds.includes(note.id);
  const unshared = included ? unsharedMentions(draft, note) : [];
  const names = unshared.map((label) => (label ? `“${listItem(label)}”` : 'a deleted node'));
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="flex items-start gap-2">
        <input
          id={id}
          type="checkbox"
          checked={included}
          onChange={(event) => {
            const { checked } = event.target;
            onChange((now) => setNote(now, note.id, checked));
          }}
          aria-describedby={names.length > 0 ? `${id}-names` : undefined}
          className="mt-0.5"
        />
        <span className="min-w-0 break-words">
          Include my note <span className="text-muted">“{note.preview || STEPS_COPY.aNote}”</span>
        </span>
      </label>
      {names.length > 0 ? (
        <p id={`${id}-names`} className="pl-6 text-[13px] break-words text-warning">
          This note names {names.join(', ')}, which you aren&apos;t sharing. Readers will see
          “another node” there.
        </p>
      ) : null}
    </div>
  );
}
