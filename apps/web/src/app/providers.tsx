'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { keepEscapeInOpenSelect } from '@/lib/select-escape';
import { followTheme } from '@/lib/theme';

/** Server state lives in TanStack Query (PRD §26). Canvas/draft/pending-queue state gets a separate client store. */
export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: false } },
      }),
  );
  useEffect(() => keepEscapeInOpenSelect(), []);
  useEffect(() => followTheme(), []);
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
