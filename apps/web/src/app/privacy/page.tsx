import type { Metadata } from 'next';
import { PrivacyPage } from '@/components/privacy-page';

export const metadata: Metadata = { title: 'About and privacy · Bible Artisan' };

export default function PrivacyRoute() {
  return <PrivacyPage />;
}
