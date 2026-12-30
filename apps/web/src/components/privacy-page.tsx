'use client';

import {
  type AboutResponse,
  ACCOUNT_PURGE_WITHIN_DAYS,
  AI_CONSENT_COPY,
  type OutsideService,
  STUDY_TRASH_RETENTION_DAYS,
} from '@bible-artisan/contracts';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ProblemAlert, type ProblemCopy } from '@/components/bible/problem-alert';
import { ABOUT_QUERY_KEY, fetchAbout } from '@/lib/about';

/** Change it with the words below. */
const LAST_CHANGED = '30 December 2026';

const LOAD_COPY: ProblemCopy = {
  notFound: "Couldn't load this part of the page.",
  refused: "Couldn't load this part of the page.",
  unavailable: "Couldn't load this part of the page.",
};

const SERVICES: Record<OutsideService, { name: string; does: string }> = {
  stytch: {
    name: 'Stytch',
    does: 'emails the codes that confirm your email or let you choose a new password. It gets your email address.',
  },
  resend: {
    name: 'Resend',
    does: 'delivers the emails about your account. It gets your email address and the words of the email, which never include anything from your studies.',
  },
  google: {
    name: 'Google',
    does: 'is used only if you choose “Continue with Google”. It learns that you use Bible Artisan. The app gets your email address and Google’s id for your account.',
  },
  anthropic: {
    name: 'Anthropic',
    does: `runs the AI features, only if you turn them on in Settings. ${AI_CONSENT_COPY.whatIsSent}`,
  },
};

/**
 * What is kept about a user, where it goes and how to remove it, for anyone to read. It says only
 * what the code does: a change to what is stored, logged or sent changes this page too.
 */
export function PrivacyPage() {
  const about = useQuery({ queryKey: ABOUT_QUERY_KEY, queryFn: fetchAbout, staleTime: Infinity });
  /** The parts that depend on how this server is set up. */
  const fromServer = (show: (data: AboutResponse) => ReactNode): ReactNode =>
    about.data ? (
      show(about.data)
    ) : about.isError ? (
      <ProblemAlert error={about.error} copy={LOAD_COPY} onRetry={() => void about.refetch()} />
    ) : (
      <p className="text-muted">Loading…</p>
    );

  return (
    <main className="page !max-w-[46rem]">
      <p>
        <Link
          href="/"
          className="inline-flex items-center gap-2 rounded-control text-[15px] font-bold tracking-tight text-ink no-underline"
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- a small local picture */}
          <img src="/scene/cairn.webp" alt="" width={28} height={28} />
          Bible Artisan
        </Link>
      </p>
      <h1>About and privacy</h1>
      <div className="flex flex-col gap-8">
        <p>
          Bible Artisan is a private place to study the Bible: read, ask, connect what you find, and
          pick up where you left off. This page says what the app keeps about you, where it goes and
          how to remove it. Last changed {LAST_CHANGED}.
        </p>

        <Part title="What is kept">
          <List>
            <li>
              <strong>Your account:</strong> your email address, your name if you give one, your
              choices in Settings, and your password as a hash, which can&apos;t be turned back into
              the password.
            </li>
            <li>
              <strong>Your studies:</strong> everything you write and add, and a history of what you
              did in them.
            </li>
            <li>
              <strong>Where you are signed in:</strong> the browser and system, such as “Chrome on
              Mac”, and when you signed in and last used it.
            </li>
            <li>
              <strong>If you use them:</strong> the encrypted secret for two-step sign-in,
              Google&apos;s id for the Google account you connected, and a hash of the key that lets
              your Claude in.
            </li>
          </List>
        </Part>

        <Part title="Who can see your studies">
          <p>
            No other user can open them, unless you publish one. They are not end-to-end encrypted:
            the server has to read your notes to save, search and export them, so the people who run
            it could read them too.
          </p>
          <p>
            Publishing a study makes a copy of only what you chose to share. Anyone with its link
            can read that copy without an account: its title, the steps, how they are linked and
            why, what each conclusion said before it changed and why, the notes you added, and the
            name you gave, if any. What you change later stays private until you update the copy.
          </p>
          <p>
            Unpublishing deletes the copy and its link at once. It can&apos;t take back what someone
            has already saved or passed on.
          </p>
          <p>
            If you connect Claude in Settings, your own Claude can read and add to all your studies,
            except those with AI turned off, and start new ones. What it reads goes to Anthropic,
            under the terms of your Claude account.
          </p>
        </Part>

        <Part title="Cookies and this browser">
          <List>
            <li>
              One cookie keeps you signed in, for 30 days at most, or 7 days without using the app.
              Signing in with Google uses another for up to ten minutes.
            </li>
            <li>
              Note edits made offline wait in this browser until they are saved. Signing out removes
              them.
            </li>
            <li>
              If you choose dark colors, this browser remembers that, also after you sign out.
            </li>
            <li>There are no ads, no analytics and no tracking.</li>
          </List>
        </Part>

        <Part title="Other companies">
          {fromServer(({ services }) =>
            services.length === 0 ? (
              <p>Beyond the servers it runs on, the app sends nothing about you to anyone.</p>
            ) : (
              <>
                <p>Beyond the servers it runs on, the app uses:</p>
                <List>
                  {services.map((service) => (
                    <li key={service}>
                      <strong>{SERVICES[service].name}</strong> {SERVICES[service].does}
                    </li>
                  ))}
                </List>
              </>
            ),
          )}
        </Part>

        <Part title="Logs">
          <p>
            To keep the app working, the server logs what kind of request came in, how long it took
            and whether it worked. The app&apos;s logs never hold what you write, read or search
            for, your email or your password.
          </p>
        </Part>

        <Part title="Taking your work with you, and removing it">
          <List>
            <li>
              <strong>Export</strong> your studies from Settings at any time. The file is deleted
              from the server after 24 hours. It doesn&apos;t yet hold what you chose and wrote on a
              study&apos;s Publish page.
            </li>
            <li>
              <strong>A study you delete</strong> stays in the trash for{' '}
              {STUDY_TRASH_RETENTION_DAYS} days, so you can bring it back. Then it is removed.
            </li>
            <li>
              <strong>Deleting your account</strong> in Settings signs you out everywhere at once.
              Your data is removed within {ACCOUNT_PURGE_WITHIN_DAYS} days. One record stays, with
              only the account&apos;s random id and the dates, so that a restored backup can&apos;t
              bring the account back.
            </li>
          </List>
        </Part>

        <Part title="The Bible text">
          {fromServer(({ translations }) => (
            <List>
              {translations.map(({ id, attribution, noticeUrl, name }) => (
                <li key={id}>
                  {attribution}{' '}
                  {noticeUrl ? (
                    <a href={noticeUrl} target="_blank" rel="noopener noreferrer" className="link">
                      About the {name}
                      <span className="sr-only"> (opens in a new tab)</span>
                    </a>
                  ) : null}
                </li>
              ))}
            </List>
          ))}
        </Part>

        {about.data?.supportEmail ? (
          <Part title="Help">
            <p>
              Write to{' '}
              <a href={`mailto:${about.data.supportEmail}`} className="link">
                {about.data.supportEmail}
              </a>
              .
            </p>
          </Part>
        ) : null}
      </div>
    </main>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-base">{title}</h2>
      {children}
    </section>
  );
}

function List({ children }: { children: ReactNode }) {
  return <ul className="flex list-disc flex-col gap-2 pl-5">{children}</ul>;
}
