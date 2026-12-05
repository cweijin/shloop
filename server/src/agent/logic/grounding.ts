import type { Arm, Diagnosis, OptionGroup, Policy, Product, Rules, StoreView, Trigger } from '../../contracts/index.js';

export function words(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

export const careTerms = /\b(?:wash\w*|care|dryers?|drying|(?:tumble|line|air|machine)[\s-]?dr(?:y|ying|ied)|launder\w*|clean\w*)\b/i;

const terms: Record<string, RegExp> = {
  warmth: /warm|layer|cold|jacket|fleece|winter|temperature|jaket|thickest thermal|light inner|only top|under (?:a|my) coat/i,
  material: /material|made (?:of|from)|fabric|fib(?:re|er)s?|polyester|composition/i,
  care: careTerms,
  size: /\b(?:sizes?|sizing|measurements?|measure|fits?|fitting|waist)\b/i,
  colours: /colou?r|navy|charcoal/i,
  pack: /\b(?:how many|quantity|count|pairs?|pieces?|pack)\b/i,
  height: /height|ankle|length/i,
};

export interface Detail { key: string; text: string }
export interface BuyerFacet { key: string; buyers: number; grounded: boolean }
export type FacetQuote = Diagnosis['evidence'][number] & {
  source?: 'buyer' | 'test'; customerId?: string; productId?: string | null; arm?: Arm; factKeys?: string[];
};

export function matchingFacetKeys(product: Product, quote: string): string[] {
  const aliases: Record<string, string> = { sizes: 'size', sizing: 'size', colors: 'colours', color: 'colours', colour: 'colours',
    materials: 'material' };
  const keys = Object.keys(product.facts).filter(key => product.facts[key]?.trim());
  // Wash temperature describes garment care. A separate question about warmth can still match.
  const question = quote.toLowerCase().replaceAll(product.name.toLowerCase(), ' ');
  const sizeSelector = product.options.some(group => /^(?:sizes?|sizing)$/.test(group.id) && group.values.length);
  const sizingQuestion = /[?？]|\b(?:need|want|unclear|wonder|unsure|can't tell)\b/.test(question) &&
    /\b(?:sizes?|sizing|measurements?|waist|fit me|how (?:does|will|would) .{0,30}fit|run[a-z]* (?:small|large|true))\b/.test(question);
  if (sizingQuestion && sizeSelector && !keys.some(key => /^(?:sizes?|sizing|fit)$/i.test(key))) keys.push('size');
  const weather = question.replace(/\b(?:cold|warm|hot)[\s-]+(?:water|wash(?:ing)?|cycle|rinse)\b|\b(?:wash(?:ed)?|rinse)\s+(?:(?:it|in|on|with|the|a)\s+)*(?:cold|warm|hot)\b/gi, ' ');
  return keys.filter(key => {
    const name = aliases[key.toLowerCase()] ?? key.toLowerCase();
    const text = name === 'warmth' ? weather : question;
    return name !== 'sku' && ((name === 'size' && sizingQuestion) || terms[name]?.test(text) || words(text).includes(key.toLowerCase()));
  });
}

export function rankedBuyerFacets(product: Product, evidence: readonly FacetQuote[]): BuyerFacet[] {
  const voters = new Map<string, Set<string>>();
  for (const row of evidence) {
    if (row.source === 'test') continue;
    for (const key of row.factKeys ?? matchingFacetKeys(product, row.quote)) {
      if (row.factKeys && (key === 'sku' || !Object.hasOwn(product.facts, key) || !product.facts[key]?.trim())) continue;
      const buyers = voters.get(key) ?? new Set<string>();
      // Legacy diagnoses retained one example per distinct triggering buyer and carried no customer ID.
      buyers.add(row.customerId ?? row.messageId);
      voters.set(key, buyers);
    }
  }
  return [...voters].map(([key, buyers]) => ({ key, buyers: buyers.size, grounded: Boolean(product.facts[key]?.trim()) }))
    .sort((a, b) => b.buyers - a.buyers || a.key.localeCompare(b.key));
}

export function buyerEvidence(diagnosis: Diagnosis, trigger: Trigger): FacetQuote[] {
  const ids = new Set(trigger.messageIds);
  const buyers = (diagnosis.evidence as FacetQuote[]).filter(e => e.source !== 'test' && !e.arm && e.quote.trim() &&
    (ids.has(e.messageId) || (trigger.topic === 'product_description_misleading' &&
      e.source === 'buyer' && e.customerId && e.productId === trigger.productId)));
  return buyers.some(e => ids.has(e.messageId)) ? buyers : [];
}

export function matchingDetails(product: Product, questions: readonly string[]): Detail[] {
  return rankedBuyerFacets(product, questions.map((quote, i) => ({ messageId: String(i), quote })))
    .filter(f => f.grounded).map(f => ({ key: f.key, text: product.facts[f.key] }));
}

export function matchingPolicy(policies: Policy[], questions: readonly string[]): Policy | undefined {
  const aliases: Record<string, RegExp> = {
    delivery: /deliver|dispatch|ship|courier/i, same_day: /\bsame[- ]day\b/i, pickup: /pickup|pick.?up|collect/i,
    returns: /return|refund|exchange/i, bundle_colours: /colou?r|pack.*second|navy|charcoal/i,
  };
  const cues = questions.map(question => {
    const ids = new Set(Object.keys(aliases).filter(id => aliases[id].test(question)));
    if (ids.has('same_day')) ids.delete('delivery');
    return { ids, tokens: words(question) };
  });
  const ranked = policies.map(policy => {
    const tokens = words([policy.id, policy.title].join(' ')).filter(token => token.length > 2);
    const explicit = cues.filter(cue => cue.ids.has(policy.id)).length;
    const fallback = cues.filter(cue => !cue.ids.size && cue.tokens.some(token => tokens.includes(token))).length;
    return { policy, explicit, fallback };
  }).filter(row => row.explicit || row.fallback).sort((a, b) => b.explicit - a.explicit || b.fallback - a.fallback);
  const [first, next] = ranked;
  return first && (!next || first.explicit !== next.explicit || first.fallback !== next.fallback) ? first.policy : undefined;
}

export const maxProductNameLength = 59;

export function excludedItemNote(product: Product): string | undefined {
  if (!product.bundle) return;
  // Only shorten a whole statement the merchant explicitly makes about this set.
  return product.facts.contents?.split(/[.!?;]/).map(s => s.trim()).find(s =>
    /^(?:the )?[\p{L}][\p{L} -]* (?:is |are )?sold separately$/iu.test(s))?.toLowerCase();
}

export function bundleContents(product: Product, store: StoreView): string | undefined {
  if (!product.bundle?.items.length) return;
  const parts: string[] = [];
  for (const item of product.bundle.items) {
    const component = store.products.find(p => p.id === item.productId);
    if (!component) return;
    parts.push(`${item.quantity} × ${component.name}`);
  }
  return parts.join(' + ');
}

// The deterministic checks implement these three house rules. Other clauses need explicit verification.
export function unverifiedSellerNotes(rules: Rules): string[] {
  const known = new Set([
    'use the listed prices',
    'the only thermal duo colour swap is the second top from charcoal to navy with zero surcharge',
    'describe layering without a temperature guarantee',
  ]);
  return [...new Set((rules.merchantNotes ?? '').split(/(?<=[.!?])\s+|\n+/).map(s => s.trim())
    .filter(s => s && !known.has(s.toLowerCase().replace(/[.!?]$/, ''))))];
}

export function packingChoice(product: Product, store: StoreView): OptionGroup | undefined {
  // A component's own colour choices alone do not authorize changing a bundle.
  const item = product.bundle?.items.find(line => line.quantity >= 2);
  const colours = store.products.find(p => p.id === item?.productId)?.options.find(g => /colou?r/i.test(g.id));
  if (!colours) return;
  const text = Object.values(product.facts).join(' ');
  const packing = store.policies.find(p => p.title.toLowerCase().includes(product.name.toLowerCase()) && /second top/i.test(p.text));
  if (!packing || !/second top/i.test(text) || !/same price|zero surcharge/i.test(packing.text)) return;
  if (!/first top stays charcoal/i.test(text) || !/default to charcoal/i.test(packing.text)) return;
  const values = ['charcoal', 'navy'].map(id => colours.values.find(v => v.id === id));
  if (!values.every(v => v && v.surcharge === 0 && text.toLowerCase().includes(v.id) && packing.text.toLowerCase().includes(v.id))) return;
  return { id: 'second_top_colour', label: 'Second top colour', required: false,
    values: values.map(v => ({ id: v!.id, label: v!.label, surcharge: 0 })) };
}

interface RequestedItem { product: Product; quantity: number }

const units: Record<string, number> = { a: 1, an: 1, one: 1, satu: 1, two: 2, both: 2, dua: 2,
  three: 3, tiga: 3, four: 4, empat: 4, five: 5, lima: 5, six: 6, enam: 6, seven: 7, eight: 8, nine: 9, ten: 10, dozen: 12 };
const quantityModifiers = new Set(['of', 'the', 'these', 'those', 'pair', 'unit', 'change', 'pasang', 'helai', 'x',
  'mid', 'calf', 'thermal']);
const packagingWords = new Set(['pack', 'set', 'bundle', 'box', 'bag', 'pair', 'unit', 'kit']);
function singular(token: string): string {
  return token.length > 3 && token.endsWith('s') ? token.slice(0, -1) : token;
}

function basketTokens(text: string): string[] {
  return words(text.replace(/\b(?:stoking|socks?)\s+(crew|ankle|knee)\b/gi, '$1 socks')).map(singular);
}

function quantityFor(tokens: string[], start: number, end: number): number {
  let i = start - 1;
  while (i >= 0 && quantityModifiers.has(tokens[i])) i--;
  const before = tokens[i] ?? '';
  const after = tokens[end] ?? '';
  if (/^x\d+$/.test(after)) return Number(after.slice(1));
  if (after === 'x' && /^\d+$/.test(tokens[end + 1])) return Number(tokens[end + 1]);
  if (/^\d+x?$/.test(before)) return Number(before.replace('x', ''));
  return units[before] ?? 1;
}

export function requestedBundleItems(triggerProductId: string | null, questions: readonly string[], store: StoreView): RequestedItem[] {
  const singles = store.products.filter(p => !p.bundle);
  // Match a full catalog name, ID, SKU or an unambiguous suffix such as "crew socks". A shared
  // modifier such as "fleece" or "crew" alone cannot add another catalog item to the basket.
  const owners = new Map<string, Set<Product>>();
  for (const product of singles) {
    const aliases = new Set<string>();
    for (const name of [product.name, product.id]) {
      const tokens = basketTokens(name);
      for (let i = 0; i < tokens.length; i++) aliases.add(tokens.slice(i).join(' '));
    }
    if (product.facts.sku) aliases.add(basketTokens(product.facts.sku).join(' '));
    for (const alias of aliases) {
      const products = owners.get(alias) ?? new Set<Product>();
      products.add(product);
      owners.set(alias, products);
    }
  }
  const aliases = [...owners].filter(([, products]) => products.size === 1)
    .filter(([name]) => !packagingWords.has(name))
    .map(([name, products]) => ({ words: name.split(' '), product: [...products][0] }))
    .sort((a, b) => b.words.length - a.words.length);
  const current = singles.find(p => p.id === triggerProductId);
  const groups = new Map<string, { items: RequestedItem[]; votes: number }>();
  for (const question of questions) {
    const excluded: string[] = [];
    const wanted = question.toLowerCase().replace(/\b(?:not(?: looking for)?|no|without|excluding|except(?: for)?|instead of|rather than|omit|skip|don['’]t (?:want|need)|tanpa|bukan|tak nak)\b.*?(?=[.!?;]|\b(?:but|just|tapi)\b|$)/g,
      clause => { excluded.push(clause); return ' '; });
    const tokens = basketTokens(wanted);
    const quantities = new Map<Product, number>();
    let conflicting = false;
    for (let i = 0; i < tokens.length; i++) {
      const match = aliases.find(alias => alias.words.every((word, j) => tokens[i + j] === word));
      if (!match) continue;
      const quantity = quantityFor(tokens, i, i + match.words.length);
      if (quantities.has(match.product) && quantities.get(match.product) !== quantity) conflicting = true;
      quantities.set(match.product, quantity);
      i += match.words.length - 1;
    }
    // An explicit basket takes precedence over the page it happened to be submitted from.
    if (current && !quantities.has(current) && excluded.length === 0 &&
        (/\b(?:this|these|it|them)\s+(?:together\s+)?(?:with|plus|and)\b/.test(wanted) ||
         (/bottom/i.test(current.category) && /\b(?:the |one |this )bottom\b/.test(wanted)))) {
      quantities.set(current, 1);
    }
    const items = [...quantities].map(([product, quantity]) => ({ product, quantity }));
    if (conflicting || items.some(line => !Number.isSafeInteger(line.quantity) || line.quantity <= 0) ||
        items.reduce((sum, line) => sum + line.quantity, 0) < 2) continue;
    items.sort((a, b) => a.product.id.localeCompare(b.product.id));
    const key = JSON.stringify(items.map(x => [x.product.id, x.quantity]));
    const row = groups.get(key) ?? { items, votes: 0 };
    row.votes++;
    groups.set(key, row);
  }
  const ranked = [...groups.values()].sort((a, b) => b.votes - a.votes);
  return ranked.length && ranked[0].votes !== ranked[1]?.votes ? ranked[0].items : [];
}

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function minimumBundlePrice(total: number, discountPct: number): number {
  const cents = Math.round(total * 100);
  if (!Number.isSafeInteger(cents) || cents < 0 || !Number.isFinite(discountPct) || discountPct < 0 || discountPct > 100) return Infinity;
  // Apply the decimal percentage exactly and discard fractional cents of discount.
  const [decimal, exponent = '0'] = String(discountPct).split('e');
  const [whole, fraction = ''] = decimal.split('.');
  const scale = fraction.length - Number(exponent);
  const numerator = BigInt(whole + fraction) * 10n ** BigInt(Math.max(0, -scale));
  const denominator = 100n * 10n ** BigInt(Math.max(0, scale));
  const discountCents = BigInt(cents) * numerator / denominator;
  return Number(BigInt(cents) - discountCents) / 100;
}
