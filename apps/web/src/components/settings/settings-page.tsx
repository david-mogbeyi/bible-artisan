'use client';

import { RequireAuth } from '@/components/require-auth';
import { AccountDataSettings } from './account-data-settings';
import { AiConsentSettings } from './ai-consent-settings';

/** Account settings (authorized). AI consent arrived with BIB-40; export and deletion with BIB-48. */
export function SettingsPage() {
  return (
    <RequireAuth>
      {(me) => (
        <main className="page !max-w-[46rem]">
          <h1>Settings</h1>
          <AiConsentSettings />
          <AccountDataSettings me={me} />
        </main>
      )}
    </RequireAuth>
  );
}
