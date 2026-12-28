/**
 * Escape on an open select closes its list and nothing else. The styled lists (globals.css) open
 * inside the page, so the key also reaches the dialog or form around the select, which would close
 * on it. Listening on the window's capture phase comes before all of those; the browser still
 * closes the list, because the event's default is left alone. A browser that draws its own list
 * keeps the key to itself and has no `:open` on selects, so there is nothing to do there.
 */
export function keepEscapeInOpenSelect(): () => void {
  if (typeof CSS === 'undefined' || !CSS.supports?.('selector(select:open)')) return () => {};
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !(event.target instanceof Element)) return;
    if (event.target.closest('select')?.matches(':open')) event.stopPropagation();
  };
  window.addEventListener('keydown', onKeyDown, true);
  return () => window.removeEventListener('keydown', onKeyDown, true);
}
