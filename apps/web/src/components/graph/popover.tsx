'use client';

import { ChevronDown, SlidersHorizontal } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useEffect, useRef } from 'react';

/**
 * A disclosure that opens over the page: a native <details>, so it works without script and says
 * its own state. A click outside or Escape closes it (Escape gives focus back to its button).
 */
export function Popover({ label, children }: { label: string; children: ReactNode }) {
  const details = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const close = (event: PointerEvent) => {
      const element = details.current;
      if (element?.open && !element.contains(event.target as Node)) element.open = false;
    };
    document.addEventListener('pointerdown', close, true);
    return () => document.removeEventListener('pointerdown', close, true);
  }, []);

  function onKeyDown(event: KeyboardEvent<HTMLDetailsElement>) {
    if (event.key !== 'Escape' || !details.current?.open) return;
    event.stopPropagation();
    details.current.open = false;
    details.current.querySelector('summary')?.focus();
  }

  return (
    <details ref={details} data-popover="" className="group/popover relative" onKeyDown={onKeyDown}>
      <summary className="btn btn-sm list-none">
        <SlidersHorizontal aria-hidden="true" className="size-4" />
        {label}
        <ChevronDown
          aria-hidden="true"
          className="-mr-1 size-3.5 transition-transform group-open/popover:rotate-180"
        />
      </summary>
      <div className="absolute top-full right-0 z-30 mt-2 flex max-h-[60dvh] w-[min(88vw,22rem)] flex-col gap-3 overflow-auto rounded-card border border-line bg-raise p-4 text-sm shadow-popover max-[899px]:right-auto max-[899px]:left-0">
        {children}
      </div>
    </details>
  );
}
