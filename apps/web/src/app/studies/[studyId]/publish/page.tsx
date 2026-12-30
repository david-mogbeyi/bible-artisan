import type { Metadata } from 'next';
import { PublishPage } from '@/components/publishing/publish-page';

// A fixed title: the study's own title is private and stays out of the document head.
export const metadata: Metadata = { title: 'Publish · Bible Artisan' };

export default function PublishRoute() {
  return <PublishPage />;
}
