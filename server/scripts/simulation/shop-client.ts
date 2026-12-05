import type { Arm, ShopEventInput } from '../../src/contracts/index.js';

// Keep visits (and twins) together under the server's default 100 KiB JSON body limit.
function requestChunks<T>(rows: T[][], twins: boolean): T[][] {
  const chunks: T[][] = [];
  let chunk: T[] = [], bytes = 0;
  const stride = twins ? 2 : 1;
  for (let i = 0; i < rows.length; i += stride) {
    const group = rows.slice(i, i + stride).flat();
    const size = Buffer.byteLength(JSON.stringify(group));
    if (chunk.length && bytes + size > 90_000) {
      chunks.push(chunk);
      chunk = [];
      bytes = 0;
    }
    chunk.push(...group);
    bytes += size;
  }
  if (chunk.length) chunks.push(chunk);
  return chunks;
}

export interface Arrival { buyerId: string; productId: string; pairId?: string }
export interface Assignment { buyerId: string; arm: Arm | null; experimentId: string | null }

export class ShopClient {
  private readonly url: string;
  constructor(base: string) {
    const url = new URL(base);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Expected an HTTP API address');
    this.url = url.href.replace(/\/+$/, '').replace(/\/api$/, '') + '/api';
  }
  async request<T>(path: string, body?: unknown): Promise<T> {
    const response = await fetch(this.url + path, body === undefined ? {} : {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(path + ' returned HTTP ' + response.status + ': ' + (await response.text()).slice(0, 240));
    return await response.json() as T;
  }

  async assign(arrivals: Arrival[], twins: boolean) {
    const byBuyer = new Map<string, Assignment>();
    for (const buyers of requestChunks(arrivals.map(arrival => [arrival]), twins)) {
      const { assignments } = await this.request<{ assignments: Assignment[] }>('/experiments/assign', { buyers });
      for (const a of assignments) byBuyer.set(a.buyerId, a);
    }
    return byBuyer;
  }

  async appendVisits(journeys: ShopEventInput[][], twins: boolean) {
    const totals = { visits: 0, buys: 0, asks: 0, skippedEvents: 0 };
    for (const events of requestChunks(journeys, twins)) {
      const result = await this.request<{ accepted: ShopEventInput[]; rejected: { index: number; error: string }[]; skipped: number }>(
        '/tracking/events?oncePerSession=true', events);
      if (result.rejected.length) throw new Error('Rejected shopper events: ' + JSON.stringify(result.rejected));
      totals.skippedEvents += result.skipped;
      for (const e of result.accepted) {
        if (e.type === 'view') totals.visits++;
        if (e.type === 'buy') totals.buys++;
        if (e.type === 'ask') totals.asks++;
      }
    }
    return totals;
  }
}
