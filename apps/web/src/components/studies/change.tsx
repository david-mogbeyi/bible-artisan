import type { ReactNode } from 'react';

/** One line of what a step changed: something added, or something that now reads differently. */
export function Change({ sign, children }: { sign: '+' | '~'; children: ReactNode }) {
  return (
    <li className="flex items-baseline gap-2.5">
      <span
        aria-hidden="true"
        className={`w-5 shrink-0 rounded text-center leading-5 font-extrabold ${
          sign === '+' ? 'bg-accent-soft text-accent-hover' : 'bg-node-scripture-soft text-warning'
        }`}
      >
        {sign}
      </span>
      <span className="min-w-0 break-words">{children}</span>
    </li>
  );
}
