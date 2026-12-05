import type { OptionGroup, Policy, Product, Rules, StoreView } from '../../contracts/index.js';

export function words(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

export const careTerms = /\b(?:wash\w*|care|dryers?|drying|(?:tumble|line|air|machine)[\s-]?dr(?:y|ying|ied)|launder\w*|clean\w*)\b/i;

const terms: Record<string, RegExp> = {
  warmth: /warm|layer|cold|jacket|fleece|winter|temperature|jaket/i,
  material: /material|made of|fabric|polyester|composition/i,
  care: careTerms,
  size: /siz(e|ing)|measure|fit|waist/i,
  colours: /colou?r|navy|charcoal/i,
  pack: /many|quantity|count|pairs?|pieces?|pack/i,
  height: /height|ankle|length/i,
};

export interface Detail { key: string; text: string }

export function matchingDetails(product: Product, questions: readonly string[]): Detail[] {
  const details = Object.entries(product.facts)
    .filter(([key, value]) => key !== 'sku' && value.trim())
    .map(([key, text]) => ({ key, text }));
  const size = product.options.find(group => /^(size|sizes)$/.test(group.id));
  if (size && !details.some(detail => /^siz/.test(detail.key))) {
    details.push({ key: 'size', text: size.values.map(value => value.label).join(', ') });
  }
  return details.map(detail => {
    const key = detail.key.toLowerCase();
    const score = questions.filter(q => terms[key]?.test(q) || words(q).includes(key)).length;
    return { detail, score };
  }).filter(row => row.score > 0).sort((a, b) => b.score - a.score).map(row => row.detail);
}

export function matchingPolicy(policies: Policy[], questions: readonly string[]): Policy | undefined {
  const aliases: Record<string, RegExp> = {
    delivery: /deliver|dispatch|ship|courier/i, pickup: /pickup|pick.?up|collect/i,
    returns: /return|refund|exchange/i, bundle_colours: /colou?r|pack.*second|navy|charcoal/i,
  };
  const ranked = policies.map(policy => {
    const tokens = words([policy.id, policy.title].join(' ')).filter(token => token.length > 2);
    const score = questions.filter(q => aliases[policy.id]?.test(q) || words(q).some(token => tokens.includes(token))).length;
    return { policy, score };
  }).filter(row => row.score).sort((a, b) => b.score - a.score);
  return ranked.length > 0 && ranked[0].score !== ranked[1]?.score ? ranked[0].policy : undefined;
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
