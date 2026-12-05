import { describe, it } from 'vitest';
import { validateProposal } from './validate.js';

describe(validateProposal.name, () => {
  it.todo('fails a price below its floor');
  it.todo('fails a banned claim');
  it.todo('requires approval for a patch type in needsApproval');
  it.todo('passes a clean proposal');
  it.todo('lists every violation');
});
