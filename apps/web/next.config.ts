import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Development only: its usual corner, bottom left, is on top of Sign out.
  devIndicators: { position: 'bottom-right' },
};

export default nextConfig;
