import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Development only: its usual corner, bottom left, is on top of Sign out.
  devIndicators: { position: 'bottom-right' },
  // A published study is for the people its link was sent to: search engines are asked to leave it
  // out, and following a link from it doesn't say where the reader came from (ADR 0004).
  headers: () =>
    Promise.resolve([
      {
        source: '/p/:path*',
        headers: [
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
        ],
      },
    ]),
};

export default nextConfig;
