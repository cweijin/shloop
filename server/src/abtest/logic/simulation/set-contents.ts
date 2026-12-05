import type { Product } from '../../../contracts/index.js';

interface Component { name: string; quantity: number }
export interface ContentsNeed { kind: 'set_contents'; item: string; contents: Component[]; excludedAs?: string; phrasing?: number }

export function isContentsNeed(value: unknown): value is ContentsNeed {
  if (!value || typeof value !== 'object') return false;
  const need = value as Partial<ContentsNeed>;
  return need.kind === 'set_contents' && typeof need.item === 'string' && !!need.item.trim() &&
    (need.phrasing === undefined || (Number.isInteger(need.phrasing) && need.phrasing >= 0 && need.phrasing < 4)) &&
    (need.excludedAs === undefined || (typeof need.excludedAs === 'string' && !!need.excludedAs.trim())) &&
    Array.isArray(need.contents) && need.contents.length > 0 && need.contents.every(part =>
      part && typeof part.name === 'string' && !!part.name.trim() && Number.isSafeInteger(part.quantity) && part.quantity > 0);
}

export function contentsOf(set: Product, products: Product[]): Component[] {
  return (set.bundle?.items ?? []).map(({ productId, quantity }) => {
    const item = products.find(p => p.id === productId);
    if (!item) throw new Error('Missing catalog component ' + productId);
    return { name: item.name, quantity };
  });
}

// Some catalogs explicitly exclude an item family, e.g. “Jacket sold separately.”
export function contentsNeed(set: Product, item: string, contents: Component[]): ContentsNeed {
  const matchesFamily = (name: string, family: string) => normalize(name) === family || normalize(name).endsWith(' ' + family);
  const families = normalize(set.facts.contents ?? '').split(/[.;!]/)
    .map(sentence => /^(?:the )?([\p{L} -]+?) (?:is |are )?sold separately$/u.exec(sentence.trim())?.[1]);
  const excludedAs = families.find(family => family && matchesFamily(item, family) &&
    !contents.some(c => matchesFamily(c.name, family)));
  return { kind: 'set_contents', item, contents, ...(excludedAs && { excludedAs }) };
}

export function drawContentsNeed(set: Product, products: Product[], ticket: number): ContentsNeed {
  const contents = contentsOf(set, products);
  const included = contents.map(c => c.name);
  const outside = products.filter(p => !p.bundle && !included.includes(p.name)).map(p => p.name);
  // First choose membership, so a large catalog cannot drown out questions about actual components.
  const half = outside.length ? ticket * 2 : ticket;
  const names = half < 1 ? included : outside;
  return contentsNeed(set, names[Math.floor((half % 1) * names.length)], contents);
}

const normalize = (text: string) => text.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ');
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// A listed component proves inclusion. Only a complete, accurate list also proves absence.
function manifestEvidence(clause: string, need: ContentsNeed): 'answers' | 'incomplete' | 'invalid' {
  const list = clause.replace(/^(?:(?:this (?:set|bundle) )?(?:includes|contains)|contents)[: ]+/, '');
  const lines = list.split(/\s*\+\s*/);
  const expected = new Map(need.contents.map(c => [normalize(c.name), c.quantity]));
  let mentionsItem = false;
  for (const line of lines) {
    const part = /^(?:(\d+)\s*[×x]\s+)?(.+)$/i.exec(line);
    if (!part || !expected.has(part[2]) || (part[1] && expected.get(part[2]) !== Number(part[1]))) return 'invalid';
    mentionsItem ||= part[2] === normalize(need.item);
    expected.delete(part[2]);
  }
  return !expected.size || mentionsItem ? 'answers' : 'incomplete';
}

export function answersContents(name: string, description: string, need: ContentsNeed): boolean {
  const names = [need.item, ...(need.excludedAs ? [need.excludedAs] : [])];
  const item = '(?:' + names.map(n => escape(normalize(n))).join('|') + ')';
  const included = need.contents.some(c => normalize(c.name) === normalize(need.item));
  const positive = new RegExp('(?:\\b(?:includes|contains|comes with) (?:the |a |an )?' + item +
    '(?![\\w-])|(?<![\\w-])' + item + ' (?:is )?included\\b)');
  const negative = new RegExp('(?:\\b(?:does not (?:include|contain)|never (?:includes|contains)|excludes|without) (?:the |a |an )?' + item +
    '(?![\\w-])|(?<![\\w-])' + item + ' (?:is )?(?:not included|sold separately)\\b)');
  let answered = false;
  const clauses = [name, description].flatMap(field => normalize(field).split(/[.!;]|\s+[—–|]\s+/));
  for (const part of clauses) {
    const clause = part.trim();
    if (clause.includes('?')) continue;
    if (clause.includes(' + ') || /\b\d+\s*[×x]\s+/i.test(clause)) {
      const evidence = manifestEvidence(clause, need);
      if (evidence === 'invalid') return false;
      answered ||= evidence === 'answers';
    }
    const no = negative.test(clause);
    const yes = positive.test(clause.replace(/never (?:includes|contains)/g, 'excludes'));
    if ((yes && !included) || (no && included)) return false;
    answered ||= yes || no;
  }
  return answered;
}
