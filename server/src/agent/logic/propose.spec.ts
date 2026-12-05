import { describe, it } from 'vitest';
import { proposeFromTemplate } from './propose.js';

describe(proposeFromTemplate.name, () => {
  it.todo('uses product facts only to update a description gap');
  it.todo('uses add_option_group for bundle_swap');
  it.todo('prices a bundle from its items and maximum discount, rounded to two decimals');
  it.todo('uses only numbers from the catalog or rules');
});
