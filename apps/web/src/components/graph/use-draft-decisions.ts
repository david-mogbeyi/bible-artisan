'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useRef, useState } from 'react';
import { ApiError } from '@/lib/api-client';
import { countDrafts, withEnds } from '@/lib/draft-view';
import { acceptDrafts, dismissDrafts, type Draft, invalidateDrafts } from '@/lib/drafts';

export const DECISION_COPY = {
  changed: 'That changed in the meantime. Look again, then try once more.',
  failed: "Couldn't save that. Try again.",
} as const;

type Decision = 'add' | 'dismiss';

export interface DraftDecisions {
  decide: (decision: Decision, chosen: readonly Draft[]) => void;
  /** One decision at a time: while it is saved, the others wait. */
  pending: boolean;
}

/** For the buttons on the drafts in the scene. */
export const DraftDecisionsContext = createContext<DraftDecisions | null>(null);

/**
 * Adds drafts to the study or dismisses them, by the user's own press only (AGENTS.md rule 7). A
 * link goes with the drafted nodes it joins. `added` remembers which draft each new node was, so
 * the scene can leave it where the draft stood.
 */
export function useDraftDecisions(studyId: string, drafts: readonly Draft[]) {
  const queryClient = useQueryClient();
  const [message, setMessage] = useState('');
  const [added, setAdded] = useState<Record<string, string>>({});
  // One key per intended decision, reused by a retry of the same one.
  const attempt = useRef<{ json: string; key: string } | null>(null);

  const { mutate, isPending } = useMutation({
    mutationFn: async ({ decision, group }: { decision: Decision; group: Draft[] }) => {
      const body = {
        drafts: group.map((draft) => ({ id: draft.id, expectedRevision: draft.revision })),
      };
      const json = JSON.stringify([decision, body]);
      if (attempt.current?.json !== json) attempt.current = { json, key: crypto.randomUUID() };
      const { key } = attempt.current;
      if (decision === 'add') {
        const { accepted } = await acceptDrafts(studyId, body, key);
        setAdded((before) => ({
          ...before,
          ...Object.fromEntries(
            accepted.flatMap(({ nodeId, draftId }) => (nodeId ? [[nodeId, draftId]] : [])),
          ),
        }));
        setMessage(`${countDrafts(group)} added to your study.`);
      } else {
        await dismissDrafts(studyId, body, key);
        setMessage(`${countDrafts(group)} dismissed.`);
      }
      attempt.current = null;
      // Awaited: until the page shows the outcome, the same draft can't be decided on twice.
      await invalidateDrafts(queryClient, studyId);
    },
    onError: (error) => {
      const refused = error instanceof ApiError && error.status >= 400 && error.status < 500;
      setMessage(refused && error.status !== 429 ? DECISION_COPY.changed : DECISION_COPY.failed);
      if (!refused) return;
      attempt.current = null;
      void invalidateDrafts(queryClient, studyId);
    },
  });

  const decide = useCallback<DraftDecisions['decide']>(
    (decision, chosen) => {
      if (isPending || chosen.length === 0) return;
      setMessage('');
      mutate({ decision, group: decision === 'add' ? withEnds(chosen, drafts) : [...chosen] });
    },
    [drafts, isPending, mutate],
  );
  return { decide, pending: isPending, message, added };
}
