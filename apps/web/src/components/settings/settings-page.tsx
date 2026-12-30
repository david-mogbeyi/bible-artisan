'use client';

import { RequireAuth } from '@/components/require-auth';
import { AboutSettings } from './about-settings';
import { AccountDataSettings } from './account-data-settings';
import { AccountSettings } from './account-settings';
import { AiConsentSettings } from './ai-consent-settings';
import { AppearanceSettings } from './appearance-settings';
import { ClaudeSettings } from './claude-settings';
import { PreferenceSettings } from './preference-settings';

/** Account settings (authorized): how you sign in, first. AI consent arrived with BIB-40; export and deletion with BIB-48. */
export function SettingsPage() {
  return (
    <RequireAuth>
      {(me) => (
        <main className="page">
          <h1>Settings</h1>
          <AccountSettings me={me} />
          <PreferenceSettings />
          <AppearanceSettings />
          <AiConsentSettings />
          <ClaudeSettings />
          <AboutSettings />
          <AccountDataSettings me={me} />
        </main>
      )}
    </RequireAuth>
  );
}
