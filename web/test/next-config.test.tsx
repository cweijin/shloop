import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

it('allows the configured development hostnames and ignores blank entries', async () => {
  vi.stubEnv('SHLOOP_DEV_ORIGINS', ' demo.local, ,review.local, ');
  expect((await import('../next.config')).default.allowedDevOrigins).toEqual(['demo.local', 'review.local']);
});

it('leaves the default development origins in effect when no hostnames are configured', async () => {
  vi.stubEnv('SHLOOP_DEV_ORIGINS', ' , ');
  expect((await import('../next.config')).default.allowedDevOrigins).toBeUndefined();
});
