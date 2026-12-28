'use client';

import {
  NODE_STATUS_NAMES,
  type ResumeResponse,
  type StudyNodeType,
} from '@bible-artisan/contracts';
import { useQuery } from '@tanstack/react-query';
import { HelpCircle } from 'lucide-react';
import Link from 'next/link';
import { type ReactNode, useId } from 'react';
import { ProblemAlert, type ProblemCopy } from '@/components/bible/problem-alert';
import { StillBlock } from '@/components/scene/block';
import { formatNodeTime, studyNodeHref } from '@/lib/nodes';
import { fetchResume, resumeHref, resumeQueryKey, studyContextHref } from '@/lib/resume';
import { libraryQueryKey, listStudies, studyHref } from '@/lib/studies';
import { RECENT } from './recent-studies';

const COPY: ProblemCopy = {
  notFound: "Couldn't load where you left off.",
  refused: "Couldn't load where you left off.",
  unavailable: "Couldn't load where you left off.",
};

/**
 * Home's "Continue studying" card (BIB-34; PRD sections 11, 18): the most recently active study's
 * saved question, branch, last passage, latest conclusion and up to three open questions, from
 * `GET /studies/:id/resume`. Deterministic: no AI, so it reads the same with AI off. "Resume from
 * last point" restores the saved context in one action; the server already applied the
 * deleted-context fallback. Shares Home's recent-studies listing, so it adds one request.
 */
export function ContinueStudying() {
  const recent = useQuery({
    queryKey: libraryQueryKey(RECENT),
    queryFn: () => listStudies(RECENT, null),
  });
  const latest = recent.data?.items[0] ?? null;
  const resume = useQuery({
    queryKey: latest ? resumeQueryKey(latest.id) : ['studies', 'none', 'resume'],
    queryFn: () => {
      if (!latest) throw new Error('no study');
      return fetchResume(latest.id);
    },
    enabled: latest !== null,
  });

  // No studies yet (or the listing failed): Recent studies says so.
  if (!latest) return null;
  if (resume.data) return <ResumeCard resume={resume.data} />;
  if (resume.isError) {
    return <ProblemAlert error={resume.error} copy={COPY} onRetry={() => void resume.refetch()} />;
  }
  return (
    <p aria-busy="true" className="text-muted">
      Loading where you left off…
    </p>
  );
}

function ResumeCard({ resume }: { resume: ResumeResponse }) {
  const headingId = useId();
  const { studyId, openQuestions } = resume;
  const firstOpen = openQuestions.items[0];
  return (
    <section aria-labelledby={headingId} className="card flex flex-col gap-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id={headingId} className="section-label">
            Continue studying
          </h2>
          <p className="text-xl leading-snug font-display font-bold tracking-tight break-words">
            {resume.title}
          </p>
          <p className="text-[13px] text-muted">
            Last activity {formatNodeTime(resume.lastActivityAt)}
          </p>
        </div>
        <nav aria-label="Continue studying" className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <Link href={resumeHref(studyId, resume.target)} className="btn btn-primary no-underline">
            Resume from last point
          </Link>
          <Link href={studyHref(studyId)} className="text-link underline">
            Open graph
          </Link>
          {firstOpen ? (
            <Link
              href={studyContextHref(studyId, firstOpen.nodeId, resume.activeBranch?.id ?? null)}
              className="text-link underline"
            >
              Explore open questions
            </Link>
          ) : null}
        </nav>
      </div>
      {/* The three things a study turns on, as they look in its scene. */}
      <dl className="scene-stage scene-ground grid items-start gap-x-6 gap-y-10 px-4 py-6 sm:grid-cols-3 sm:pt-2 lg:px-8">
        <Standing type="scripture" term="Last passage" empty={!resume.lastPassage}>
          {resume.lastPassage?.label}
        </Standing>
        <Standing
          type="question"
          term="Question"
          empty={!resume.activeQuestion}
          status={resume.activeQuestion?.status}
        >
          {resume.activeQuestion?.text}
        </Standing>
        <Standing
          type="conclusion"
          term="Latest conclusion"
          empty={!resume.recentConclusion}
          status={resume.recentConclusion?.status}
        >
          {resume.recentConclusion?.text}
        </Standing>
      </dl>
      <dl className="flex flex-col gap-4">
        {resume.activeBranch ? (
          <div>
            <dt className="section-label mb-0.5">Branch</dt>
            <dd className="break-words">{resume.activeBranch.rootLabel ?? 'A branch'}</dd>
          </div>
        ) : null}
        <div>
          <dt className="section-label mb-1">Open questions ({openQuestions.total})</dt>
          <dd>
            {openQuestions.items.length > 0 ? (
              <ul className="flex flex-col gap-1">
                {openQuestions.items.map((question) => (
                  <li key={question.nodeId} className="flex items-start gap-2">
                    <HelpCircle aria-hidden="true" className="mt-1 size-3.5 shrink-0 text-muted" />
                    <Link
                      href={studyNodeHref(studyId, question.nodeId)}
                      className="min-w-0 break-words text-link underline"
                    >
                      {question.text}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <span className="text-muted">None open</span>
            )}
            {openQuestions.total > openQuestions.items.length ? (
              <Link href={studyHref(studyId)} className="text-link underline">
                View all open questions
              </Link>
            ) : null}
          </dd>
        </div>
      </dl>
      {resume.target.fallback ? (
        <p className="text-sm text-muted">
          What you last had open was deleted, so this resumes at the nearest saved point.
        </p>
      ) : null}
    </section>
  );
}

/** One of the study's items, standing on its block with its words beneath. */
function Standing({
  type,
  term,
  empty,
  status,
  children,
}: {
  type: StudyNodeType;
  term: string;
  empty: boolean;
  status?: keyof typeof NODE_STATUS_NAMES | undefined;
  children: ReactNode;
}) {
  return (
    <div className="still-label relative w-fit min-w-0 max-sm:ml-28 max-sm:text-left sm:mt-48 sm:max-w-full sm:justify-self-center">
      <dt className="text-xs font-semibold text-muted">
        <StillBlock
          type={type}
          faint={empty}
          className="absolute max-sm:top-1/2 max-sm:right-full max-sm:mr-2 max-sm:w-24 max-sm:-translate-y-1/2 sm:bottom-full sm:left-1/2 sm:w-40 sm:-translate-x-1/2"
        />
        {term}
      </dt>
      <dd className="leading-snug font-bold break-words">
        {empty ? (
          <span className="font-normal text-muted">None yet</span>
        ) : (
          <span className="line-clamp-4">{children}</span>
        )}
        {/* Outside the clamped words, so a long text never hides it. */}
        {status ? (
          <>
            {' '}
            <span className="font-normal text-muted">({NODE_STATUS_NAMES[status]})</span>
          </>
        ) : null}
      </dd>
    </div>
  );
}
