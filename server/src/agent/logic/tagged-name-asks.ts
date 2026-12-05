import type { Message, ShopEvent, TagResult } from '../../contracts/index.js';
import { isRealBuyer } from '../buyer-source.js';

type TaggedMessage = { message: Message; tags: readonly TagResult[] };

/** Live tracking uses the ask ID as the message ID. Replays give the same turn separate IDs. */
export function taggedNameAsks(productId: string, events: readonly ShopEvent[], observations: ReadonlyMap<string, TaggedMessage>): Set<string> {
  const asks = events.filter(e => e.type === 'ask' && e.experimentId == null && e.arm == null && e.productId === productId);
  const matches = new Set<string>();
  const byTurn = new Map<string, string | null>();
  const turnKey = (at: string, text: string) => JSON.stringify([Date.parse(at), text]);
  const hasNameTag = (o: TaggedMessage) => isRealBuyer(o.message) &&
    o.tags.some(t => t.productId === productId && t.topic === 'product_name_misleading');
  for (const ask of asks) {
    const observation = observations.get(ask.id);
    if (observation && hasNameTag(observation)) matches.add(ask.id);
    if (!ask.text) continue;
    const key = turnKey(ask.at, ask.text);
    // An exact ID wins. A shared timestamp and wording cannot identify two different visits.
    byTurn.set(key, observation || byTurn.has(key) ? null : ask.id);
  }
  const replayMatches = new Set<string>();
  for (const observation of observations.values()) {
    const m = observation.message;
    if (m.productId !== productId || !isRealBuyer(m)) continue;
    const key = turnKey(m.at, m.text);
    const id = byTurn.get(key);
    if (!id) continue;
    if (replayMatches.has(id)) matches.delete(id);
    else if (hasNameTag(observation)) matches.add(id);
    replayMatches.add(id);
  }
  return matches;
}
