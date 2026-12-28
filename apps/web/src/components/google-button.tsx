'use client';

import type { GoogleProblem } from '@bible-artisan/contracts';
import { useQuery } from '@tanstack/react-query';
import { apiHref } from '@/lib/api-client';
import { fetchSignInOptions, SIGN_IN_OPTIONS_QUERY_KEY } from '@/lib/auth';

/** Why Google sent the browser back to the sign-in page (`?problem=`). */
const PROBLEMS: Record<GoogleProblem, string> = {
  cancelled: "You didn't finish signing in with Google.",
  failed: "Google sign-in didn't work. Try again.",
  existing:
    "There's already an account with that email. Sign in with its password, or choose “Forgot password?” to set one. Then you can connect Google in Settings.",
  unverified:
    "Google hasn't confirmed your email yet. Confirm it with Google, or create an account here with a password.",
  'two-step':
    'Your account uses two-step sign-in. Sign in with your email and password, then your code.',
  deleted: 'This account was deleted and can no longer sign in.',
  taken: "Google sign-in didn't work. Try again.",
};

export function googleProblem(problem: string | null): string | null {
  return problem !== null && Object.hasOwn(PROBLEMS, problem)
    ? PROBLEMS[problem as GoogleProblem]
    : null;
}

/** When asking fails, the password form still works, so nothing is said. */
function useGoogleOffered(): boolean {
  const options = useQuery({
    queryKey: SIGN_IN_OPTIONS_QUERY_KEY,
    queryFn: fetchSignInOptions,
    staleTime: Infinity,
  });
  return options.data?.google === true;
}

/** Beside a new password: pressing "Continue with Google" afterwards would open a new account. */
export function GoogleResetNote() {
  if (!useGoogleOffered()) return null;
  return (
    <p className="text-sm text-muted">
      This also disconnects Google, if you use it to sign in. You can connect it again in Settings.
    </p>
  );
}

/** "Continue with Google", when the server has it set up. A link: the browser itself goes there. */
export function GoogleButton({ next }: { next: string }) {
  if (!useGoogleOffered()) return null;
  return (
    <div className="flex flex-col gap-4">
      <p className="flex items-center gap-3 text-sm text-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">
        or
      </p>
      <a
        href={apiHref(`/v1/auth/google/start?${new URLSearchParams({ next }).toString()}`)}
        className="btn"
      >
        <GoogleLogo />
        Continue with Google
      </a>
    </div>
  );
}

/** Google's own logo, whose colors its branding rules fix. */
function GoogleLogo() {
  return (
    <svg viewBox="0 0 48 48" width={18} height={18} aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}
