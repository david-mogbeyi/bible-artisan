'use client';

import {
  type CreateNodeRequest,
  createNodeRequestSchema,
  type CreateNodeResponse,
  MAX_NODE_TEXT_LENGTH,
  MAX_QUESTION_LENGTH,
  NODE_TYPE_NAMES,
  OBSERVATION_KIND_NAMES,
  OBSERVATION_KINDS,
  type ObservationKind,
  STUDY_NODE_TYPES,
  type StudyNodeType,
  type StudyResponse,
} from '@bible-artisan/contracts';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { addProblemText, isLifecycleRefusal, useAddNode } from '@/lib/add-node';
import { useUnsavedWork } from '@/lib/save-status';
import { pictureSrc } from '@/lib/scene';
import {
  EMPTY_SOURCE,
  type FieldErrors,
  fieldErrorsOf,
  SourceFields,
  sourceInputOf,
  TextAreaField,
} from './node-fields';
import { PASSAGE_COPY, PassageField, usePassageField } from './passage-field';

/** One add's request, its meta the passage's label (null for any other type). */
export type AddNodeRequest = ReturnType<typeof useAddNode<string | null>>;

/** The form's own copy; an add's outcomes and refusals are `NODE_ADD_COPY`'s. */
export const ADD_NODE_COPY = {
  ...PASSAGE_COPY,
  unresolved: 'Resolve the passage before creating the node.',
} as const;

interface Problem {
  text: string;
  retry?: boolean;
}

/**
 * The inline Add node form (BIB-25): a Type radio group of the six types, then that type's
 * fields. A Scripture node is made only from a passage the server resolved (never from typed
 * text). Requests go through `useAddNode`: each is frozen with its Idempotency-Key and Retry
 * resends it verbatim after an unknown outcome; Create is a new request with a new key. Everything typed stays on a refusal.
 * A passage the study already holds is not a refusal (BIB-26): the server answers
 * `focused_existing`, and `onCreated` gets every outcome with the passage's label.
 */
export function AddNodeForm({
  study,
  onCreated,
  onCancel,
  onLocked,
  onReload,
  request,
  submitLabel = 'Create',
  heading = 'Add a node',
  framed = true,
  mayAdd,
  children,
}: {
  study: StudyResponse;
  /** `label`: the resolved passage's reference label for a Scripture node, else null. */
  onCreated: (created: CreateNodeResponse, label: string | null) => void;
  onCancel: () => void;
  onLocked: () => void;
  onReload: () => Promise<unknown>;
  /** The request, when the caller has to know that one is pending; the form's own when omitted. */
  request?: AddNodeRequest;
  submitLabel?: string;
  heading?: string;
  /** Off inside a dialog, which has its own frame. */
  framed?: boolean;
  /** The caller's own fields' last check: false sends nothing. */
  mayAdd?: (type: StudyNodeType) => boolean;
  /** The caller's own fields, after the type's. */
  children?: (type: StudyNodeType) => ReactNode;
}) {
  const ids = { form: useId(), kind: useId() };
  const [type, setType] = useState<StudyNodeType>('thought');
  const [text, setText] = useState('');
  const [observationKind, setObservationKind] = useState<ObservationKind>('textual_observation');
  const [source, setSource] = useState(EMPTY_SOURCE);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const own = useAddNode<string | null>(study.id);
  const add = request ?? own;
  const { pending } = add;
  const checkedType = useRef<HTMLInputElement>(null);

  const field = usePassageField(study.startingReference?.editionId ?? null, type === 'scripture');
  const { passage } = field;
  const { kind: _kind, ...sourceTexts } = source;
  useUnsavedWork([text, field.text, ...Object.values(sourceTexts)].some((t) => t.trim() !== ''));

  useEffect(() => {
    checkedType.current?.focus();
  }, []);

  /** The request this draft makes, or null with the field errors shown. */
  function requestOf(): CreateNodeRequest | null {
    const expectedRevision = study.revision;
    let body: CreateNodeRequest;
    switch (type) {
      case 'scripture':
        if (passage.state !== 'resolved') {
          setErrors({ referenceId: ADD_NODE_COPY.unresolved });
          return null;
        }
        body = { type, expectedRevision, referenceId: passage.reference.id };
        break;
      case 'observation':
        body = { type, expectedRevision, text, observationKind };
        break;
      case 'source':
        body = { type, expectedRevision, source: sourceInputOf(source) };
        break;
      default:
        body = { type, expectedRevision, text };
    }
    const parsed = createNodeRequestSchema.safeParse(body);
    if (!parsed.success) {
      setErrors(fieldErrorsOf(parsed.error.issues));
      return null;
    }
    setErrors({});
    return body;
  }

  async function submit(retry = false) {
    let sent: ReturnType<typeof add.send>;
    if (retry) {
      // Verbatim: the frozen body, revision and Idempotency-Key, whatever changed since.
      sent = add.retry();
    } else {
      const body = requestOf();
      if (!body || mayAdd?.(type) === false) return;
      const label =
        body.type === 'scripture' && passage.state === 'resolved' ? passage.reference.label : null;
      sent = add.send(body, label);
    }
    if (!sent) return;
    setProblem(null);
    const result = await sent;
    if (result.ok) {
      onCreated(result.node, result.meta);
      return;
    }
    const { problem: reason } = result;
    if (reason.kind === 'conflict') void onReload();
    if (isLifecycleRefusal(reason)) {
      // The section turns read-only, says why and takes focus; this form closes with it.
      onLocked();
      return;
    }
    if (reason.kind === 'invalid') {
      setErrors(Object.fromEntries(reason.fields.map((key) => [key, 'Check this field.'])));
    }
    setProblem({
      text: addProblemText(reason, submitLabel),
      retry: reason.kind === 'unknown',
    });
  }

  const isStatement = type === 'question' || type === 'conclusion';
  const scriptureBlocked = type === 'scripture' && passage.state !== 'resolved';

  return (
    <section
      aria-labelledby={`${ids.form}-heading`}
      className={`flex flex-col gap-4 ${framed ? 'well !p-4' : ''}`}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          onCancel();
        }
      }}
    >
      <h3 id={`${ids.form}-heading`} className="text-xl">
        {heading}
      </h3>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <fieldset className="flex flex-col gap-2">
          <legend className="font-medium">Type</legend>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-2">
            {STUDY_NODE_TYPES.map((option) => (
              <label key={option} className="pick">
                <input
                  ref={option === type ? checkedType : undefined}
                  type="radio"
                  name={`${ids.form}-type`}
                  value={option}
                  checked={type === option}
                  onChange={() => {
                    setType(option);
                    setErrors({});
                    setProblem(null);
                  }}
                />
                {/* eslint-disable-next-line @next/next/no-img-element -- a small local picture */}
                <img src={pictureSrc(option)} alt="" width={28} height={28} className="-my-1" />
                {NODE_TYPE_NAMES[option]}
              </label>
            ))}
          </div>
        </fieldset>

        {type === 'scripture' ? <PassageField field={field} error={errors.referenceId} /> : null}

        {isStatement ? (
          <TextAreaField
            label="Statement"
            value={text}
            onChange={setText}
            max={MAX_QUESTION_LENGTH}
            error={errors.text}
          />
        ) : null}

        {type === 'observation' ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="font-medium">Kind</legend>
            <div className="flex flex-wrap gap-4">
              {OBSERVATION_KINDS.map((kind) => (
                <label key={kind} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name={`${ids.kind}-observation-kind`}
                    value={kind}
                    checked={observationKind === kind}
                    onChange={() => setObservationKind(kind)}
                  />
                  {OBSERVATION_KIND_NAMES[kind]}
                </label>
              ))}
            </div>
          </fieldset>
        ) : null}

        {type === 'observation' || type === 'thought' ? (
          <TextAreaField
            label="Text"
            value={text}
            onChange={setText}
            max={MAX_NODE_TEXT_LENGTH}
            error={errors.text}
          />
        ) : null}

        {type === 'source' ? (
          <SourceFields value={source} onChange={setSource} errors={errors} />
        ) : null}

        {children?.(type)}

        {problem ? (
          <div role="alert" className="flex flex-wrap items-center gap-3">
            <p>{problem.text}</p>
            {problem.retry ? (
              <button type="button" onClick={() => void submit(true)} className="link">
                Retry
              </button>
            ) : null}
          </div>
        ) : null}

        <div className="flex flex-wrap gap-3">
          <button
            type="submit"
            aria-disabled={pending || scriptureBlocked ? true : undefined}
            onClick={(event) => {
              if (pending || scriptureBlocked) event.preventDefault();
            }}
            className="btn btn-primary btn-sm"
          >
            {pending ? 'Creating…' : submitLabel}
          </button>
          <button type="button" onClick={onCancel} className="btn btn-sm">
            Cancel
          </button>
        </div>
        {scriptureBlocked ? <p className="text-sm text-muted">{ADD_NODE_COPY.unresolved}</p> : null}
      </form>
    </section>
  );
}
