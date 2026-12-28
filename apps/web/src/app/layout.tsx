import type { Metadata } from 'next';
import { Inter, Literata } from 'next/font/google';
import type { ReactNode } from 'react';
import { THEME_SCRIPT } from '@/lib/theme';
import { Providers } from './providers';
import './globals.css';

// The interface is Inter; Scripture, and only it, is Literata (docs/design/design-system.md). Exposed as
// CSS variables that the theme's font stacks use.
const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
});
const literata = Literata({
  subsets: ['latin'],
  variable: '--font-literata',
  display: 'swap',
  style: ['normal', 'italic'],
});

export const metadata: Metadata = {
  title: 'Bible Artisan',
  description: 'A private workspace for following and resuming deep Bible study.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // The script below sets `data-theme` before React sees the page.
    <html lang="en" className={`${inter.variable} ${literata.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-dvh antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
