/** Whether the user asked their system for less movement (false where it can't be known). */
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    (window.matchMedia('(prefers-reduced-motion: reduce)')?.matches ?? false)
  );
}
