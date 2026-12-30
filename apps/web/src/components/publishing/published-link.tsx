'use client';

import {
  PUBLICATION_NOT_PUBLISHED,
  type PublicationMutationResponse,
} from '@bible-artisan/contracts';
import { useMutation } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import { type RefObject, useRef, useState } from 'react';
import { ProblemAlert, type ProblemCopy } from '@/components/bible/problem-alert';
import { formatNodeTime } from '@/lib/nodes';
import { ApiError } from '@/lib/api-client';
import { fetchPublication, publicStudyUrl, RequestKeys, unpublishStudy } from '@/lib/publication';
import { AskDialog } from './ask-dialog';

const UNPUBLISH_COPY: ProblemCopy = {
  notFound: "This study isn't available any more.",
  refused: "Couldn't unpublish. Reload the page and try again.",
  unavailable: "Couldn't confirm it was unpublished. Try again.",
};

/** What is public now: the link to send, since when, and the way to take it down. */
export function PublishedLink({
  studyId,
  revision,
  published,
  headingRef,
  onUnpublished,
}: {
  studyId: string;
  revision: number;
  published: { publicId: string; publishedAt: string };
  headingRef: RefObject<HTMLHeadingElement | null>;
  /** `choicesMoved`: the choices were changed elsewhere, so the ones on this page are out of date. */
  onUnpublished: (now: PublicationMutationResponse, choicesMoved: boolean) => void;
}) {
  const url = publicStudyUrl(published.publicId);
  const [copied, setCopied] = useState('');
  const [asking, setAsking] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const [keys] = useState(() => new RequestKeys());
  const unpublish = useMutation({
    mutationFn: async () => {
      const send = (from: number) => unpublishStudy(studyId, from, keys.for({ revision: from }));
      try {
        return { now: await send(revision), choicesMoved: false };
      } catch (error) {
        const moved =
          error instanceof ApiError &&
          (error.status === 409 || error.code === PUBLICATION_NOT_PUBLISHED);
        if (!moved) throw error;
        // Another tab saved, updated or unpublished. Taking it down is still what was asked.
        const { revision: latest, published: live } = await fetchPublication(studyId);
        const now = live ? await send(latest) : { studyId, revision: latest, published: null };
        return { now, choicesMoved: true };
      }
    },
    onSuccess: ({ now, choicesMoved }) => onUnpublished(now, choicesMoved),
  });

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied('Link copied.');
    } catch {
      setCopied("Couldn't copy it. Select it instead.");
    }
  }
  function close() {
    setAsking(false);
    opener.current?.focus();
  }
  return (
    <section aria-labelledby="published-heading" className="panel flex flex-col gap-3">
      <div>
        <h2 id="published-heading" ref={headingRef} tabIndex={-1} className="text-base">
          Published
        </h2>
        <p className="text-[13px] text-muted">
          Anyone with this link can see it. Published {formatNodeTime(published.publishedAt)}.
        </p>
      </div>
      <p>
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="link inline-flex max-w-full items-baseline gap-1.5"
        >
          <span className="min-w-0 break-all">{url}</span>
          <ExternalLink aria-hidden="true" className="size-3.5 shrink-0 self-center" />
          <span className="sr-only">(opens in a new tab)</span>
        </a>
      </p>
      <div className="flex flex-wrap items-center gap-2.5">
        <button type="button" onClick={() => void copy()} className="btn btn-sm">
          Copy link
        </button>
        <button
          type="button"
          ref={opener}
          aria-haspopup="dialog"
          aria-disabled={unpublish.isPending ? true : undefined}
          onClick={() => {
            if (!unpublish.isPending) setAsking(true);
          }}
          className="btn btn-sm btn-danger"
        >
          Unpublish…
        </button>
        <span role="status" className="text-[13px] text-muted">
          {unpublish.isPending ? 'Unpublishing…' : copied}
        </span>
      </div>
      {unpublish.isError ? (
        <ProblemAlert
          error={unpublish.error}
          copy={UNPUBLISH_COPY}
          onRetry={() => unpublish.mutate()}
        />
      ) : null}
      {asking ? (
        <AskDialog
          title="Unpublish this study?"
          confirm="Unpublish"
          danger
          onCancel={close}
          onConfirm={() => {
            close();
            unpublish.mutate();
          }}
        >
          <p>The link stops working at once, for good. Publishing again makes a new link.</p>
          <p>Copies people already made stay with them. Your study and choices stay as they are.</p>
        </AskDialog>
      ) : null}
    </section>
  );
}
