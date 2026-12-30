'use client';

import { NODE_TYPE_NAMES, type NodeSummary } from '@bible-artisan/contracts';
import { Sparkles } from 'lucide-react';
import { useEffect, useId, useMemo, useRef } from 'react';
import { PassageLink } from '@/components/bible/passage-link';
import { countDrafts, draftSentence, endNames, withEnds } from '@/lib/draft-view';
import type { Draft } from '@/lib/drafts';
import { DraftButtons } from './draft-node';
import type { DraftDecisions } from './use-draft-decisions';

export const TRAY_COPY = {
  rest: 'Nothing joins your study until you add it.',
  addAll: 'Add all',
  dismissAll: 'Dismiss all',
  show: 'Show why',
  hide: 'Hide',
} as const;

/**
 * What Claude suggests in this study (ADR 0003), in words: how much there is, and each draft with
 * why it was drawn. It has every action of the drafts in the scene, so List View, a phone and a
 * keyboard need nothing else.
 */
export function DraftTray({
  studyId,
  drafts,
  nodes,
  decisions,
  message,
  open,
  onToggle,
}: {
  studyId: string;
  drafts: readonly Draft[];
  nodes: readonly NodeSummary[];
  decisions: DraftDecisions;
  /** What the last decision came to. */
  message: string;
  open: boolean;
  onToggle: () => void;
}) {
  const listId = useId();
  const status = useRef<HTMLParagraphElement>(null);
  const nameOf = useMemo(() => endNames(nodes, drafts), [drafts, nodes]);

  // The pressed button goes with its draft, so the outcome takes the focus.
  useEffect(() => {
    if (message && document.activeElement?.closest('[data-draft-decision]'))
      status.current?.focus();
  }, [message]);

  const all = (decision: 'add' | 'dismiss', label: string) => (
    <button
      type="button"
      data-draft-decision=""
      aria-disabled={decisions.pending ? true : undefined}
      onClick={() => decisions.decide(decision, drafts)}
      className="btn btn-sm"
    >
      {label}
    </button>
  );
  return (
    <>
      {drafts.length > 0 ? (
        <section
          aria-label="Suggested by Claude"
          className="well flex flex-col gap-2 !py-2 text-sm"
        >
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles aria-hidden="true" className="size-4 shrink-0 text-muted" />
            <p role="status" className="min-w-0 flex-1 basis-60">
              <strong className="font-semibold">Claude suggests {countDrafts(drafts)}.</strong>{' '}
              {TRAY_COPY.rest}
            </p>
            {all('add', TRAY_COPY.addAll)}
            <button
              type="button"
              aria-expanded={open}
              aria-controls={listId}
              onClick={onToggle}
              className="btn btn-sm"
            >
              {open ? TRAY_COPY.hide : TRAY_COPY.show}
            </button>
          </div>
          {open ? (
            <div id={listId} className="flex max-h-[38dvh] flex-col gap-2 overflow-auto">
              <ul className="flex flex-col">
                {drafts.map((draft) => {
                  const name = draft.kind === 'node' ? draft.label : draftSentence(draft, nameOf);
                  const along = withEnds([draft], drafts).filter(({ id }) => id !== draft.id);
                  return (
                    <li
                      key={draft.id}
                      className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1.5 border-t border-line py-2"
                    >
                      <div className="min-w-0 flex-1 basis-60 break-words">
                        <p className="font-medium">
                          {draft.kind === 'link' ? (
                            name
                          ) : (
                            <>
                              {NODE_TYPE_NAMES[draft.type]}:{' '}
                              {draft.referenceId ? (
                                <PassageLink referenceId={draft.referenceId} studyId={studyId}>
                                  {name}
                                </PassageLink>
                              ) : (
                                name
                              )}
                            </>
                          )}
                        </p>
                        <p className="text-muted">{draft.reason}</p>
                        {along.length > 0 ? (
                          <p className="text-muted">
                            This also adds {along.map(labelOf).join(' and ')}
                          </p>
                        ) : null}
                      </div>
                      <div className="flex gap-1.5">
                        <DraftButtons draft={draft} name={name} />
                      </div>
                    </li>
                  );
                })}
              </ul>
              <div>{all('dismiss', TRAY_COPY.dismissAll)}</div>
            </div>
          ) : null}
        </section>
      ) : null}
      {/* Takes no room while empty, but stays there for a screen reader to announce from. */}
      <p ref={status} role="status" tabIndex={-1} className="text-sm text-muted empty:sr-only">
        {message}
      </p>
    </>
  );
}

const labelOf = (draft: Draft) => (draft.kind === 'node' ? `“${draft.label}”` : '');
