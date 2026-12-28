'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { ABOUT_QUERY_KEY, fetchAbout } from '@/lib/about';

/** The way to the About and privacy page, and to someone who can help. */
export function AboutSettings() {
  const about = useQuery({ queryKey: ABOUT_QUERY_KEY, queryFn: fetchAbout, staleTime: Infinity });
  // When it can't be loaded, the page linked here says so and offers to try again.
  const supportEmail = about.data?.supportEmail;
  return (
    <section aria-labelledby="about-heading" className="card flex flex-col gap-3 p-5">
      <h2 id="about-heading" className="text-xl">
        About and privacy
      </h2>
      <p>
        What the app keeps about you, where it goes, how to remove it, and whose Bible translations
        these are.
      </p>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <Link href="/privacy" className="btn btn-sm">
          Read about privacy
        </Link>
        {supportEmail ? (
          <a href={`mailto:${supportEmail}`} className="link">
            Write to {supportEmail}
          </a>
        ) : null}
      </div>
    </section>
  );
}
