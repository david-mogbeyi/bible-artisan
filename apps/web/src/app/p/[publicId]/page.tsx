import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PublicStudyPage } from '@/components/player/public-study-page';

// Said here as well as in the headers (next.config.ts): a link is for the people it was sent to.
export const metadata: Metadata = {
  title: 'Study · Bible Artisan',
  description: 'A Bible study to step through.',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default function PublicStudyRoute() {
  // PublicStudyPage reads `?view=` and `?step=` with useSearchParams, which needs a Suspense boundary.
  return (
    <Suspense fallback={null}>
      <PublicStudyPage />
    </Suspense>
  );
}
