import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Overview from '../app/page';
import Topics from '../app/topics/page';
import Suggestions from '../app/suggestions/page';
import Experiments from '../app/experiments/page';
import Detail from '../app/experiments/[id]/page';
import Products from '../app/products/page';
import Events from '../app/events/page';

vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'experiment_2' }) }));

describe('fixture dashboard', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_FIXTURES', '1');
    vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Unexpected network request'); }));
  });
  afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it.each([
    ['Overview', Overview, 'revenue'], ['Topics', Topics, 'thermal_top'],
    ['Suggestions', Suggestions, 'proposal_warmth'], ['Experiments', Experiments, 'experiment_2'],
    ['Experiment details', Detail, 'running'], ['Products', Products, 'fleece_leggings'], ['Events', Events, '[]'],
  ] as const)('renders %s without a server', async (title, Page, expected) => {
    const { container } = render(<Page />);
    expect(screen.getByRole('heading').textContent).toContain(title);
    await waitFor(() => expect(container.querySelector('pre')?.textContent).toContain(expected));
    expect(fetch).not.toHaveBeenCalled();
  });
});
