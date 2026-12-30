'use client';

import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface ItemAction {
  label: string;
  run: () => void;
  /** Set apart from the others, in the warning color as well. */
  danger?: boolean;
}

/** Kept this far from the window's edges. */
const EDGE = 8;

/**
 * An item's quick actions, opened where it was right-clicked (or beside it, from the keyboard).
 * Never the only way in: each action, or the menu itself, also has a button on the page. The arrow
 * keys, Home and End move between the actions; Escape, Tab, a press anywhere else, scrolling or
 * zooming closes it.
 */
export function ItemMenu({
  label,
  heading,
  at,
  actions,
  onClose,
}: {
  /** The menu's accessible name. */
  label: string;
  /** Which item this is about, shown above the actions. */
  heading: string;
  /** Where its top left corner goes, in window coordinates. */
  at: { x: number; y: number };
  actions: readonly ItemAction[];
  /** Also called just before an action runs. The caller gives focus back to the item. */
  onClose: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState(at);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);

  // Moved back inside the window, before it is painted, when it would hang over an edge.
  useLayoutEffect(() => {
    const box = menu.current?.getBoundingClientRect();
    if (!box) return;
    setPlace({
      x: Math.max(EDGE, Math.min(at.x, window.innerWidth - box.width - EDGE)),
      y: Math.max(EDGE, Math.min(at.y, window.innerHeight - box.height - EDGE)),
    });
  }, [at]);

  const items = () =>
    Array.from(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);

  useEffect(() => {
    items()[0]?.focus({ preventScroll: true });
    const away = (event: Event) => {
      if (!menu.current?.contains(event.target as Node)) close.current();
    };
    const gone = () => close.current();
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('wheel', away, true);
    document.addEventListener('scroll', away, true);
    window.addEventListener('resize', gone);
    window.addEventListener('blur', gone);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('wheel', away, true);
      document.removeEventListener('scroll', away, true);
      window.removeEventListener('resize', gone);
      window.removeEventListener('blur', gone);
    };
  }, []);

  function onKeyDown(event: KeyboardEvent) {
    // The scene's own keys (Escape clears the selection, Delete deletes) are not for the menu.
    event.stopPropagation();
    const all = items();
    const current = all.indexOf(document.activeElement as HTMLElement);
    const to = {
      ArrowDown: (current + 1) % all.length,
      ArrowUp: (current - 1 + all.length) % all.length,
      Home: 0,
      End: all.length - 1,
    }[event.key];
    if (to !== undefined) {
      event.preventDefault();
      all[to]?.focus();
    } else if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      onClose();
    }
  }

  return createPortal(
    <div
      ref={menu}
      role="menu"
      aria-label={label}
      onKeyDown={onKeyDown}
      onContextMenu={(event) => event.preventDefault()}
      style={{ left: place.x, top: place.y }}
      className="fixed z-50 flex w-max max-w-[min(18rem,calc(100vw-1rem))] flex-col rounded-card border border-line bg-raise p-1.5 text-sm text-ink shadow-popover"
    >
      <p
        aria-hidden="true"
        className="line-clamp-2 px-2.5 py-1.5 text-[13px] break-words text-muted"
      >
        {heading}
      </p>
      {actions.map((action) => (
        <button
          key={action.label}
          type="button"
          role="menuitem"
          tabIndex={-1}
          onClick={() => {
            onClose();
            action.run();
          }}
          className={`min-h-9 rounded-control px-2.5 py-1.5 text-left font-semibold hover:bg-subtle ${
            action.danger ? 'mt-1 border-t border-line text-danger' : ''
          }`}
        >
          {action.label}
        </button>
      ))}
    </div>,
    document.body,
  );
}
