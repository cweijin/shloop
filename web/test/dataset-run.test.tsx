import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import DatasetRun from '../components/dataset-run';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it('starts the selected pack once, shows progress, and offers the verified output', async () => {
  vi.stubEnv('NEXT_PUBLIC_FIXTURES', '0');
  const datasets = ['winter_test', 'winter_train'];
  const running = { id: 'job', dataset: 'winter_train', phase: 'running', processed: 40, total: 738, detail: 'Tagging' };
  let run: typeof running | null = null;
  const fetch = vi.fn(async (_path: string, init: RequestInit) => {
    if (init.method === 'POST') run = running;
    return Response.json({ datasets, run });
  });
  vi.stubGlobal('fetch', fetch);
  render(<DatasetRun />);
  const picker = screen.getByRole('combobox', { name: 'Dataset' }) as HTMLSelectElement;
  await waitFor(() => expect(picker.disabled).toBe(false));
  expect(picker.value).toBe('winter_test');
  fireEvent.change(picker, { target: { value: 'winter_train' } });
  fireEvent.click(screen.getByRole('button', { name: 'Run tag + simulation' }));
  await screen.findByText('40 / 738 buyer turns tagged');
  expect(picker.disabled).toBe(true);
  expect(fetch.mock.calls.filter(([, init]) => init.method === 'POST')).toEqual([
    ['/api/dataset-runs', expect.objectContaining({ body: '{"dataset":"winter_train"}', headers: expect.objectContaining({ 'X-Shloop-Dataset-Run': 'start' }) })],
  ]);
  run = Object.assign({}, running, { phase: 'complete', processed: 738, hasResults: true });
  fireEvent(window, new Event('shloop:refresh'));
  expect((await screen.findByRole('link', { name: 'Download results' })).getAttribute('href')).toBe('/api/dataset-runs/job/results');
});
