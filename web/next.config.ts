import type { NextConfig } from 'next';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const config: NextConfig = {
  agentRules: false,
  devIndicators: false,
  experimental: { agentUpgrade: false },
  turbopack: { root },
  outputFileTracingRoot: root,
  async rewrites() {
    return [{ source: '/api/:path*', destination: (process.env.SHLOOP_API || 'http://localhost:3000') + '/api/:path*' }];
  },
};
export default config;
