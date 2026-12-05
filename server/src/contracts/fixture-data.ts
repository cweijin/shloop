import view from './fixtures/store-view.json' with { type: 'json' };
import rules from './fixtures/rules.json' with { type: 'json' };
import messages from './fixtures/messages.json' with { type: 'json' };
import topics from './fixtures/topics.json' with { type: 'json' };
import proposal from './fixtures/proposal.json' with { type: 'json' };
import experiments from './fixtures/experiment.json' with { type: 'json' };
import comparison from './fixtures/comparison.json' with { type: 'json' };
import events from './fixtures/shop-events.json' with { type: 'json' };
import overview from './fixtures/overview.json' with { type: 'json' };
import type { StoreView, Rules } from './domain.js';
import type { Message, TopicCount, Proposal, Verdict } from './enquiry.js';
import type { Experiment, Comparison, ShopEvent } from './experiment.js';
import type { Overview } from './analytics.js';

// JSON imports widen string literals. The fixture contract test checks the literals themselves.
export const fixtures = {
  view: view as StoreView,
  rules: rules as Rules,
  messages: messages as Message[],
  topics: topics as TopicCount[],
  proposal: proposal as { proposal: Proposal; verdict: Verdict },
  experiments: experiments as Experiment[],
  comparison: comparison as Comparison,
  events: events as ShopEvent[],
  overview: overview satisfies Overview,
};
