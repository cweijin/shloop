import type { NextConfig } from 'next';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const storeRoot = (process.env.SHLOOP_API || 'http://localhost:3000').replace(/\/+$/, '').replace(/\/api$/, '');
const apiBase = storeRoot + '/api';
const devOrigins = process.env.SHLOOP_DEV_ORIGINS?.split(',').map(host => host.trim()).filter(Boolean);

const config: NextConfig = {
  agentRules: false,
  devIndicators: false,
  ...(devOrigins?.length ? { allowedDevOrigins: devOrigins } : {}),
  experimental: { agentUpgrade: false },
  turbopack: { root },
  outputFileTracingRoot: root,
  env: { SHLOOP_SIMULATION_API: apiBase },
  async rewrites() {
    return [{ source: '/api/:path*', destination: apiBase + '/:path*' }];
  },
};
export default config;
