import type { Product, StoreView } from '../../src/contracts/index.js';
import { visit } from '../../src/abtest/logic/shopper.js';
import { drawShopper, findProduct, shopperRandom, type Shopper } from '../../src/abtest/logic/simulation/demand.js';
import { contentsNeed, contentsOf } from '../../src/abtest/logic/simulation/set-contents.js';
import type { Mix } from '../../src/abtest/logic/simulation/profile.js';

import { ShopClient, type Arrival, type Assignment } from './shop-client.js';

export interface TrafficOptions { buyers: number; batch: number; seed: number; product?: string; experimentId?: string; twins: boolean; mix?: Mix }
interface Visitor { arrival: Arrival; shopper: Shopper }
interface PageJudgment { answered: boolean; by?: string; quote?: string | null }

function visitors(catalog: Product[], options: TrafficOptions, offset: number, count: number): Visitor[] {
  const fixed = options.product && findProduct(catalog, options.product);
  if (options.product && !fixed) throw new Error('Unknown landing product ' + options.product);
  if (!catalog.length) throw new Error('The store catalog is empty');
  const result: Visitor[] = [];
  for (let index = offset; index < offset + count; index++) {
    const rand = shopperRandom(options.seed, index);
    const landing = fixed || catalog[Math.floor(rand() * catalog.length)];
    const shopper = drawShopper(catalog, landing, rand, options.mix);
    const id = 'sim_' + String(options.seed).replace('-', 'neg_') + '_' + index;
    const arrival = { productId: landing.id, buyerId: id };
    if (options.twins) {
      for (const suffix of ['_left', '_right']) result.push({ shopper, arrival: { ...arrival, pairId: id, buyerId: id + suffix } });
    } else result.push({ arrival, shopper });
  }
  return result;
}

async function simulateBatch(client: ShopClient, live: StoreView, batch: Visitor[],
  byBuyer: Map<string, Assignment>, answers: Map<string, Promise<PageJudgment>>, hostedRequired: boolean) {
  const views = new Map<string, Promise<StoreView>>();
  return Promise.all(batch.map(async ({ shopper, arrival }) => {
    const assignment = byBuyer.get(arrival.buyerId);
    if (!assignment) throw new Error('Missing server assignment for ' + arrival.buyerId);
    const { experimentId, arm } = assignment;
    let view = live;
    if (experimentId && arm) {
      const path = '/experiments/' + encodeURIComponent(experimentId) + '/store?arm=' + arm;
      const cached = views.get(path) ?? client.request<StoreView>(path);
      views.set(path, cached);
      view = await cached;
    }
    const product = view.products.find(p => p.id === shopper.productId);
    if (!product) throw new Error('Landing product is missing from assigned page: ' + shopper.productId);
    // Both twins ask about the same item. Each page must support its answer with the actual assigned components.
    if (typeof shopper.need === 'object') {
      const need = contentsNeed(product, shopper.need.item, contentsOf(product, view.products));
      shopper = { ...shopper, need: { ...need, phrasing: Math.floor(shopper.dice.phrasing * 4) } };
    }
    let answered = true;
    if (shopper.need && shopper.dice.browse < shopper.browse) {
      const page = { name: product.name, description: product.description, need: shopper.need,
        ...(experimentId && { experimentId }) };
      const key = JSON.stringify(page);
      const answer = answers.get(key) ?? client.request<PageJudgment>('/experiments/page-answers', page);
      answers.set(key, answer);
      const judgment = await answer;
      if (typeof judgment.answered !== 'boolean' || (hostedRequired && (judgment.by !== 'codex_astra' ||
        (judgment.answered && (!judgment.quote?.trim() ||
          !(page.name.includes(judgment.quote) || page.description.includes(judgment.quote))))))) {
        throw new Error('Invalid page judgment from the server');
      }
      answered = judgment.answered;
    }
    return visit(arrival.buyerId, shopper, product, view.products, answered).map(event => ({
      ...event, experimentId, arm, ...(arrival.pairId && { pairId: arrival.pairId }),
    }));
  }));
}

export async function sendTraffic(client: ShopClient, options: TrafficOptions,
  shouldStop: () => boolean | Promise<boolean> = () => false, hostedRequired = process.env.SHLOOP_MODEL_MODE === 'required') {
  const totals = { visits: 0, buys: 0, asks: 0, skippedEvents: 0 };
  let demand: Product[] | undefined;
  const answers = new Map<string, Promise<PageJudgment>>();
  for (let offset = 0; offset < options.buyers && !await shouldStop(); offset += options.batch) {
    const live = await client.request<StoreView>('/store');
    demand ??= live.products; // treatment pages and promotions cannot change the wishes of this cohort
    const batch = visitors(demand, options, offset, Math.min(options.batch, options.buyers - offset));
    const byBuyer = await client.assign(batch.map(v => v.arrival), options.twins);
    if (options.experimentId && batch.some(v => byBuyer.get(v.arrival.buyerId)?.experimentId !== options.experimentId)) {
      throw new Error('Shopper assignment changed for experiment ' + options.experimentId);
    }
    const journeys = await simulateBatch(client, live, batch, byBuyer, answers, hostedRequired);
    const recorded = await client.appendVisits(journeys, options.twins);
    totals.visits += recorded.visits;
    totals.asks += recorded.asks;
    totals.buys += recorded.buys;
    totals.skippedEvents += recorded.skippedEvents;
  }
  return totals;
}
