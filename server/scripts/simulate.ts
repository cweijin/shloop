import { parseArgs } from 'node:util';
import { randomUUID } from 'node:crypto';
import type { Arm, StoreView } from '../src/contracts/index.js';
import { simulateShopper, type Need } from '../src/abtest/logic/shopper.js';

const { values } = parseArgs({ options: {
  buyers: { type: 'string', default: '100' }, seed: { type: 'string', default: '1' },
  product: { type: 'string', default: 'thermal_top' }, forever: { type: 'boolean', default: false },
} });
const buyers = Number(values.buyers);
let seed = Number(values.seed);
if (!Number.isSafeInteger(buyers) || buyers < 1 || !Number.isSafeInteger(seed)) {
  throw new Error('Use --buyers with a positive integer and --seed with an integer');
}
function rand() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2 ** 32;
}

const needs: Need[] = [
  { id: 'warmth', keywords: ['warm', 'layering'], question: 'Is it warm enough for Japan in January?' },
  { id: 'size', keywords: ['size', 'fit'], question: 'Which size should I order?' },
  { id: 'material', keywords: ['cotton', 'wool', 'fleece'], question: 'What is it made of?' },
  { id: 'care', keywords: ['wash'], question: 'How should I wash it?' },
  { id: 'delivery', keywords: ['delivery'], question: 'How long does delivery take?' },
  { id: 'swap', keywords: ['swap', 'colour'], question: 'Can I swap the colour in the bundle?' },
];
const base = process.env.SHLOOP_API || 'http://localhost:3000';
async function api<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(base + '/api' + path, body === undefined ? {} : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(path + ' returned ' + res.status + ': ' + await res.text());
  return res.json() as Promise<T>;
}

const run = randomUUID().replaceAll('-', '_');
for (let n = 0; values.forever || n < buyers; n++) {
  const sessionId = 'sim_' + run + '_' + n;
  const assignment = await api<{ experimentId: string; arm: Arm } | null>('/experiments/assign', { sessionId });
  const path = assignment ? '/experiments/' + assignment.experimentId + '/store?arm=' + assignment.arm : '/store';
  const view = await api<StoreView>(path);
  const product = view.products.find(p => p.id === values.product);
  if (!product) throw new Error('Unknown product ' + values.product);
  const need = needs[Math.floor(rand() * needs.length)];
  const events = simulateShopper(sessionId, product, need, rand).map(event => ({
    ...event, sessionId, experimentId: assignment?.experimentId ?? null, arm: assignment?.arm ?? null,
  }));
  const result = await api<{ rejected: { index: number; error: string }[] }>('/tracking/events', events);
  if (result.rejected.length) throw new Error('Rejected events: ' + JSON.stringify(result.rejected));
}
