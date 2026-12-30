'use client';

import type { MeResponse, PublicationMutationResponse } from '@bible-artisan/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { ProblemAlert, type ProblemCopy } from '@/components/bible/problem-alert';
import { RequireAuth } from '@/components/require-auth';
import { classifyError } from '@/lib/api-errors';
import { fetchPublication, publicationQueryKey } from '@/lib/publication';
import { fetchStudy, studyHref, studyQueryKey } from '@/lib/studies';
import { invalidateThread } from '@/lib/thread';
import { PublishForm } from './publish-form';
import { PublishPreview } from './publish-preview';
import { PublishedLink } from './published-link';

export const PUBLISH_COPY = {
  explained:
    'Publishing gives you a link. Anyone who has it can step through this study, without an account. They see only what you share here, as it is when you publish.',
  published: 'Published. Send the link to anyone you like.',
  updated: 'Updated. Readers now see this version, at the same link.',
  unpublished: 'Unpublished. The link no longer works.',
  trashed: 'This study is in the trash. Restore it to publish it.',
} as const;

const LOAD_COPY: ProblemCopy = {
  notFound: "This study isn't available.",
  refused: "Couldn't load this study.",
  unavailable: "Couldn't load this study.",
};

/**
 * `/studies/:id/publish` (ADR 0004): what of a study others may see, a preview of exactly that, and
 * the link. Nothing is ever published from the choices themselves, only from the preview.
 */
export function PublishPage() {
  const { studyId } = useParams<{ studyId: string }>();
  return <RequireAuth>{(me) => <PublishView studyId={studyId} me={me} />}</RequireAuth>;
}

function PublishView({ studyId, me }: { studyId: string; me: MeResponse }) {
  const queryClient = useQueryClient();
  const [previewing, setPreviewing] = useState(false);
  const [notice, setNotice] = useState('');
  /** What the last change answered: newer than what the page was read with. */
  const [latest, setLatest] = useState<PublicationMutationResponse | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const linkHeading = useRef<HTMLHeadingElement>(null);
  /** Where focus goes once the choices are on screen again. */
  const focusOn = useRef<'page' | 'link' | null>(null);
  const study = useQuery({
    queryKey: studyQueryKey(studyId),
    queryFn: () => fetchStudy(studyId),
    retry: false,
  });
  const publication = useQuery({
    queryKey: publicationQueryKey(studyId),
    queryFn: () => fetchPublication(studyId),
    retry: false,
    // Read afresh when the page opens; never replaced while the author is choosing.
    gcTime: 0,
    staleTime: Infinity,
  });

  const loading = publication.isFetching || study.isPending;
  useEffect(() => {
    if (loading || previewing || focusOn.current === null) return;
    (focusOn.current === 'link' ? linkHeading : heading).current?.focus();
    focusOn.current = null;
  }, [loading, previewing]);

  /** Back to the choices, as the server now has them. */
  const reload = (say: string, focus: 'page' | 'link') => {
    focusOn.current = focus;
    setNotice(say);
    setPreviewing(false);
    setLatest(null);
    void publication.refetch();
  };

  const error = (study.data ? null : study.error) ?? publication.error;
  const data = publication.data;
  const now = latest ?? data;
  if (error) {
    return (
      <main className="page">
        {classifyError(error).kind === 'not_found' ? (
          <h1>This study isn&apos;t available.</h1>
        ) : (
          <ProblemAlert
            error={error}
            copy={LOAD_COPY}
            onRetry={() => {
              if (study.isError) void study.refetch();
              if (publication.isError) void publication.refetch();
            }}
          />
        )}
        <Link href="/" className="link self-start">
          Go home
        </Link>
      </main>
    );
  }
  if (previewing && now) {
    return (
      <PublishPreview
        studyId={studyId}
        isPublished={now.published !== null}
        onBack={() => reload('', 'page')}
        onPublished={() => {
          // Publishing and unpublishing are in the study's history.
          void invalidateThread(queryClient, studyId);
          reload(now.published ? PUBLISH_COPY.updated : PUBLISH_COPY.published, 'link');
        }}
      />
    );
  }
  return (
    <main className="page !max-w-[52rem]" aria-busy={loading}>
      <header className="flex flex-col gap-1.5">
        <p>
          <Link href={studyHref(studyId)} className="link text-[13px]">
            Back to the study
          </Link>
        </p>
        <h1 ref={heading} tabIndex={-1} className="break-words outline-none">
          Publish{study.data ? ` “${study.data.title}”` : ''}
        </h1>
        <p className="text-muted">{PUBLISH_COPY.explained}</p>
      </header>
      <p role="status" className="empty:sr-only">
        {loading ? 'Loading your choices…' : notice}
      </p>
      {loading || !data || !now ? null : study.data?.lifecycle === 'trashed' ? (
        <p>{PUBLISH_COPY.trashed}</p>
      ) : (
        <>
          {now.published ? (
            <PublishedLink
              studyId={studyId}
              revision={now.revision}
              published={now.published}
              headingRef={linkHeading}
              onUnpublished={(answer, choicesMoved) => {
                void invalidateThread(queryClient, studyId);
                // The choices below stay as they are, sent or not. Out-of-date ones keep the revision
                // they were read at, so saving them can't quietly replace the newer ones.
                setLatest(choicesMoved ? { ...answer, revision: now.revision } : answer);
                setNotice(PUBLISH_COPY.unpublished);
                heading.current?.focus();
              }}
            />
          ) : null}
          <PublishForm
            // What the server has now, each time it is read.
            key={publication.dataUpdatedAt}
            publication={data}
            revision={now.revision}
            onSaved={setLatest}
            suggestedName={me.displayName}
            onPreview={() => {
              setNotice('');
              setPreviewing(true);
            }}
            onReload={() => reload('', 'page')}
          />
        </>
      )}
    </main>
  );
}
