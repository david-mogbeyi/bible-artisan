'use client';

import { NODE_STATUS_NAMES, type ResumeResponse } from '@bible-artisan/contracts';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useId } from 'react';
import { ProblemAlert, type ProblemCopy } from '@/components/bible/problem-alert';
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
    <section
      aria-labelledby={headingId}
      className="card flex flex-col gap-5 border-l-4 border-l-accent p-5 sm:p-6"
    >
      <div className="flex flex-col gap-1">
        <h2 id={headingId} className="section-label">
          Continue studying
        </h2>
        <p className="break-words text-xl font-extrabold tracking-tight">{resume.title}</p>
        <p className="text-sm text-muted">Last activity {formatNodeTime(resume.lastActivityAt)}</p>
      </div>
      <dl className="grid gap-x-8 gap-y-4 text-[15px] sm:grid-cols-2">
        <div>
          <dt className="section-label mb-0.5">Question</dt>
          <dd className="break-words">
            {resume.activeQuestion ? (
              <>
                {resume.activeQuestion.text}{' '}
                <span className="text-muted">
                  ({NODE_STATUS_NAMES[resume.activeQuestion.status]})
                </span>
              </>
            ) : (
              <span className="text-muted">None yet</span>
            )}
          </dd>
        </div>
        {resume.activeBranch ? (
          <div>
            <dt className="section-label mb-0.5">Branch</dt>
            <dd className="break-words">{resume.activeBranch.rootLabel ?? 'A branch'}</dd>
          </div>
        ) : null}
        <div>
          <dt className="section-label mb-0.5">Last passage</dt>
          <dd>
            {resume.lastPassage ? (
              resume.lastPassage.label
            ) : (
              <span className="text-muted">None yet</span>
            )}
          </dd>
        </div>
        <div>
          <dt className="section-label mb-0.5">Latest conclusion</dt>
          <dd className="break-words">
            {resume.recentConclusion ? (
              <>
                {resume.recentConclusion.text}{' '}
                <span className="text-muted">
                  ({NODE_STATUS_NAMES[resume.recentConclusion.status]})
                </span>
              </>
            ) : (
              <span className="text-muted">None yet</span>
            )}
          </dd>
        </div>
        <div>
          <dt className="section-label mb-0.5">Open questions ({openQuestions.total})</dt>
          <dd>
            {openQuestions.items.length > 0 ? (
              <ul className="flex flex-col gap-1">
                {openQuestions.items.map((question) => (
                  <li key={question.nodeId}>
                    <Link
                      href={studyNodeHref(studyId, question.nodeId)}
                      className="break-words text-link underline"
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
      <nav
        aria-label="Continue studying"
        className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line pt-4"
      >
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
    </section>
  );
}
