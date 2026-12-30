'use client';

import {
  type PublicationChange,
  type PublicationChangeKind,
  PUBLICATION_ERROR_MESSAGES,
  PUBLICATION_TOO_LARGE,
  type PublicationPreview,
} from '@bible-artisan/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ProblemAlert, type ProblemCopy } from '@/components/bible/problem-alert';
import { PublishedPlayer } from '@/components/player/published-player';
import { ApiError } from '@/lib/api-client';
import {
  fetchPublicationPreview,
  publicationPreviewQueryKey,
  publishStudy,
  RequestKeys,
} from '@/lib/publication';
import { type PublishedViewName, viewAt } from '@/lib/published-view';
import { AskDialog } from './ask-dialog';

export const PREVIEW_COPY = {
  heading: 'Preview',
  explained: 'This is what readers will see. Nothing is published yet.',
  explainedUpdate: 'This is what readers will see after you update.',
  stale:
    'The study changed since this preview, so nothing was published. Here is how it looks now.',
  same: 'Readers already see exactly this.',
  changes: 'What changes for readers',
} as const;

const LOAD_COPY: ProblemCopy = {
  notFound: "This study isn't available any more.",
  refused: "Couldn't load the preview.",
  unavailable: "Couldn't load the preview.",
};
const PUBLISH_COPY: ProblemCopy = {
  notFound: "This study isn't available any more.",
  refused: "Couldn't publish. Nothing changed for readers.",
  unavailable: "Couldn't confirm it was published. Try again: it won't be published twice.",
};

const CHANGE_NAMES: Record<PublicationChangeKind, string> = {
  details: 'The title, name, introduction or closing words',
  step_added: 'New step',
  step_removed: 'No longer shared',
  wording: 'Changed wording',
  link_added: 'New relationship',
  link_changed: 'Changed relationship',
  link_removed: 'Relationship no longer shared',
  note: 'Changed notes',
  lesson: 'The lesson: its steps, their order, or why they matter',
  scene: 'Places or pictures in the scene',
};

/** Exactly what publishing now would serve, played as a reader plays it, with the button that does. */
export function PublishPreview({
  studyId,
  isPublished,
  onBack,
  onPublished,
}: {
  studyId: string;
  /** There is a published copy, which this would replace. */
  isPublished: boolean;
  onBack: () => void;
  onPublished: () => void;
}) {
  const preview = useQuery({
    queryKey: publicationPreviewQueryKey(studyId),
    queryFn: () => fetchPublicationPreview(studyId),
    retry: false,
    // Always read afresh when opened, and never changed under the author's eyes.
    gcTime: 0,
    staleTime: Infinity,
  });
  const heading = useRef<HTMLHeadingElement>(null);
  const publishButton = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState(false);
  const [stale, setStale] = useState(false);
  const [keys] = useState(() => new RequestKeys());
  useEffect(() => heading.current?.focus(), []);

  const publish = useMutation({
    mutationFn: ({ revision, contentRevision, viewRevision }: PublicationPreview) => {
      const body = { expectedRevision: revision, contentRevision, viewRevision };
      return publishStudy(studyId, body, keys.for(body));
    },
    onSuccess: onPublished,
    onError: async (error) => {
      // The study or the choices moved on: nothing was published, and this shows how they are now.
      if (!(error instanceof ApiError) || error.status !== 409) return;
      setStale(false);
      await preview.refetch();
      setStale(true);
      heading.current?.focus();
    },
  });
  const refused = publish.error instanceof ApiError ? publish.error : null;
  const data = preview.data;
  const empty = data?.study.steps.length === 0;
  const unchanged = data?.changes?.length === 0;
  const busy = publish.isPending || preview.isFetching;
  const go = (from: PublicationPreview) => {
    if (busy) return;
    setStale(false);
    publish.mutate(from);
  };
  const close = () => {
    setAsking(false);
    publishButton.current?.focus();
  };

  return (
    <main className="publish-preview">
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 basis-64">
            <h1 ref={heading} tabIndex={-1} className="text-xl outline-none">
              {PREVIEW_COPY.heading}
            </h1>
            <p className="text-muted">
              {isPublished ? PREVIEW_COPY.explainedUpdate : PREVIEW_COPY.explained}
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <button type="button" onClick={onBack} className="btn">
              <ArrowLeft aria-hidden="true" className="size-4" />
              Change what&apos;s shared
            </button>
            {data && !empty ? (
              <button
                type="button"
                ref={publishButton}
                aria-haspopup={isPublished ? undefined : 'dialog'}
                aria-disabled={busy || unchanged ? true : undefined}
                onClick={() => {
                  if (busy || unchanged) return;
                  if (isPublished) go(data);
                  else setAsking(true);
                }}
                className="btn btn-primary"
              >
                {publish.isPending
                  ? isPublished
                    ? 'Updating…'
                    : 'Publishing…'
                  : isPublished
                    ? 'Update'
                    : 'Publish…'}
              </button>
            ) : null}
          </div>
        </div>
        {stale ? <p role="alert">{PREVIEW_COPY.stale}</p> : null}
        {refused?.code === PUBLICATION_TOO_LARGE ? (
          <p role="alert">{PUBLICATION_ERROR_MESSAGES[PUBLICATION_TOO_LARGE]}.</p>
        ) : publish.isError && refused?.status !== 409 && data ? (
          <ProblemAlert error={publish.error} copy={PUBLISH_COPY} onRetry={() => go(data)} />
        ) : null}
        {data?.changes ? <Changes changes={data.changes} /> : null}
      </div>
      {preview.isError ? (
        <ProblemAlert
          error={preview.error}
          copy={LOAD_COPY}
          onRetry={() => void preview.refetch()}
        />
      ) : !data ? (
        <p role="status" className="text-muted">
          Loading the preview…
        </p>
      ) : empty ? (
        <p>Share at least one step to publish.</p>
      ) : (
        // A fresh copy starts from its first step.
        <PreviewPlayer key={preview.dataUpdatedAt} study={data.study} />
      )}
      {asking && data ? (
        <AskDialog
          title="Publish this study?"
          confirm="Publish"
          onCancel={close}
          onConfirm={() => {
            close();
            go(data);
          }}
        >
          <p>Anyone with the link can see it, without an account.</p>
          <p>{sharedText(data.study)}</p>
          <p>You can unpublish at any time, but copies people make can&apos;t be taken back.</p>
        </AskDialog>
      ) : null}
    </main>
  );
}

/** "It shares 12 steps. 3 steps and 2 relationships came from AI, and say so." */
export function sharedText(study: PublicationPreview['study']): string {
  const count = (n: number, one: string) =>
    `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;
  const fromAi = new Set(study.nodes.filter((node) => node.fromAi).map((node) => node.id));
  const steps = study.steps.filter((step) => fromAi.has(step.nodeId)).length;
  const links = study.links.filter((link) => link.fromAi).length;
  const added = [
    steps > 0 ? count(steps, 'step') : null,
    links > 0 ? count(links, 'relationship') : null,
  ].filter(Boolean);
  const shares = `It shares ${count(study.steps.length, 'step')}.`;
  return added.length === 0
    ? `${shares} None of them came from AI.`
    : `${shares} ${added.join(' and ')} came from AI, and readers are told which.`;
}

function PreviewPlayer({ study }: { study: PublicationPreview['study'] }) {
  const [at, setAt] = useState(() => ({ view: viewAt(study, null), step: 0 }));
  const move = useCallback((view: PublishedViewName, step: number) => setAt({ view, step }), []);
  return (
    <div className="publish-player">
      <PublishedPlayer study={study} view={at.view} step={at.step} onMove={move} titleAs="h2" />
    </div>
  );
}

function Changes({ changes }: { changes: readonly PublicationChange[] }) {
  if (changes.length === 0) return <p>{PREVIEW_COPY.same}</p>;
  return (
    <details open className="well">
      <summary className="cursor-pointer font-medium">
        {PREVIEW_COPY.changes} ({changes.length.toLocaleString('en-US')})
      </summary>
      <ul className="mt-2 flex max-h-48 list-disc flex-col gap-1 overflow-y-auto pl-5">
        {changes.map(({ kind, text }, index) => (
          <li key={index} className="break-words">
            {CHANGE_NAMES[kind]}
            {text ? `: ${text}` : ''}
          </li>
        ))}
      </ul>
    </details>
  );
}
