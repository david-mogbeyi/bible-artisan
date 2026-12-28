'use client';

import type { StudyResponse } from '@bible-artisan/contracts';
import { type Ref, useImperativeHandle, useRef, useState } from 'react';
import { type ReadingHandle, ReadingPane } from '@/components/bible/reading-pane';

/**
 * The study's Read tab: a chapter beside the scene, with this study's highlights. It opens where the
 * reader was left (`savedReferenceId`), which records nothing; what the user opens is a visit.
 * Nothing is loaded until the tab is first used.
 */
export function StudyReader({
  study,
  savedReferenceId,
  shown,
  ref,
}: {
  study: StudyResponse;
  /** Where to start: the reader's saved passage, else the starting one; null while unknown. */
  savedReferenceId: string | null;
  /** The Read tab is the open one. */
  shown: boolean;
  ref?: Ref<ReadingHandle>;
}) {
  const [used, setUsed] = useState(shown);
  if (shown && !used) setUsed(true);
  const [chosen, setChosen] = useState<string | null>(null);
  // Pinned once shown: a later save or another tab never moves the text being read.
  const [start, setStart] = useState<string | null>(null);
  if (used && start === null && savedReferenceId !== null) setStart(savedReferenceId);
  const pane = useRef<ReadingHandle>(null);
  // Opened from a step or a link before the tab was ever used: the pane starts with that visit.
  const [first, setFirst] = useState<Parameters<ReadingHandle['open']> | null>(null);
  useImperativeHandle(ref, () => ({
    open: (referenceId, origin) => {
      if (pane.current) {
        pane.current.open(referenceId, origin);
        return;
      }
      setFirst([referenceId, origin]);
      setChosen(referenceId);
      setUsed(true);
    },
  }));
  return (
    <section aria-label="Read" className="panel flex flex-col gap-4">
      {used ? (
        <ReadingPane
          ref={pane}
          compact
          studyId={study.id}
          study={study}
          referenceId={chosen ?? start}
          onShow={setChosen}
          initialVisit={first ? { referenceId: first[0], origin: first[1] } : null}
        />
      ) : null}
    </section>
  );
}
