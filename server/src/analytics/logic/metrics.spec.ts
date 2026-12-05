import { describe, it } from 'vitest';
import { summarize } from './metrics.js';

describe(summarize.name, () => {
  it.todo('counts sessions, buyers and askers per arm');
  it.todo('divides buyers by sessions for CVR');
  it.todo('divides askers by sessions for question rate');
  it.todo('sums buy values for revenue');
  it.todo('ignores the other arm');
});
