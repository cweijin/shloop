import { describe, it } from 'vitest';
import { simulateShopper } from './shopper.js';

describe(simulateShopper.name, () => {
  it.todo('buys probabilistically without asking when the description answers the need');
  it.todo('asks or leaves with an unclear:<need> reason when the need is unanswered');
  it.todo('returns the same events for the same seed');
});
