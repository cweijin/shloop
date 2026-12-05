import type { Product } from '../../../contracts/index.js';

import { answersContents, isContentsNeed, type ContentsNeed } from './set-contents.js';

const needs = {
  size: {
    fact: /^(size(s|_chart)?|fit|sizing)$/i,
    answer: /\b(?:sizes?\s+(?:XS|S|M|L|XL|\d+)(?:\b|–)|between sizes|true to size|one (?:adult )?size|\d+(?:\.\d+)?\s*cm\b)/i,
    questions: ['The page doesn’t mention sizing. Which size should I get for {name}?', 'I can’t find a size guide on this page. How does {name} fit?', 'The description is unclear about fit. Does {name} run small?', 'What size should I take in {name}? I’m usually an M.'],
  },
  material: {
    fact: /^(material(s)?|composition|fib(?:re|er)s?|wool(?:_grade)?)$/i,
    answer: /\b(?:merino|wool|cotton|polyester|elastane|nylon|cashmere|silk|linen|acrylic|fleece|made (?:of|from) (?!premium\b|soft\b|fabric\b|material\b)\w+)/i,
    questions: ['The page doesn’t list the material. What is {name} made of?', 'I can’t find the fibre content in the description. What fabric is {name}?', 'Which fibres are in {name}? I don’t see that on the page.', 'What is {name} made of?'],
  },
  warmth: {
    fact: /^(warmth|temperature(?:_rating)?|weather|insulation)$/i,
    answer: /(?:[−–-]?\d+(?:\.\d+)?\s*°\s*[CF]\b|\b(?:windproof|waterproof|cold weather|warm(?:th)? grade|light base layer|mid[ -]layer|sub[ -]zero)\b)/i,
    questions: ['The description doesn’t say how warm {name} is. What weather is it for?', 'Is {name} warm enough on cold days? The page doesn’t say.', 'I can’t see a warmth rating on the page. When would I wear {name}?', 'How warm is {name}?'],
  },
  care: {
    fact: /^(care|wash(?:ing)?|storage|care_instructions)$/i,
    answer: /\b(?:machine[ -]wash(?:able)?|hand[ -]wash|wash (?:cold|warm|at|on)|tumble|air[ -]dry|dry[ -]clean|store flat|keeps for)\b/i,
    questions: ['Can {name} go in the washing machine? The page says nothing about washing.', 'I can’t find the care instructions on the page. How do I look after {name}?', 'The description doesn’t explain how to store or clean {name}. What should I do?', 'How should I care for {name}?'],
  },
  ingredients: {
    fact: /^(ingredients?|allergens?|dietary)$/i,
    answer: /\b(?:nuts?|peanuts?|almonds?|gelatin|gelatine|halal|milk|eggs?|dairy|gluten|butter|flour|soy|vegan)\b/i,
    questions: ['The page doesn’t list ingredients. Does {name} contain allergens?', 'I can’t find an ingredient list for {name} on the page. What goes into it?', 'The description doesn’t mention allergens. What is in {name}?', 'What are the ingredients in {name}?'],
  },
  lead_time: {
    fact: /^(lead[ _-]?time|order_notice|advance_notice)$/i,
    answer: /\b(?:pre[ -]?order|lead time|(?:order|book).{0,20}\d+\s*(?:days?|hours?)\s*(?:ahead|before|in advance)|\d+\s*(?:days?|hours?)[’']?\s+notice)\b/i,
    questions: ['The page doesn’t say when to order {name}. How much notice is needed?', 'I can’t see the lead time on this page. How far ahead should I order {name}?', 'The description doesn’t mention pre-orders. When should I book {name}?', 'How many days ahead should I order {name}?'],
  },
} as const;

type FactNeed = keyof typeof needs;
export type NeedId = FactNeed | ContentsNeed;
export function isNeedId(value: unknown): value is NeedId {
  return (typeof value === 'string' && Object.hasOwn(needs, value)) || isContentsNeed(value);
}
export function availableNeeds(product: Product): FactNeed[] {
  const facts = Object.entries(product.facts).filter(([, value]) => value.trim()).map(([key]) => key);
  return (Object.keys(needs) as FactNeed[]).filter(id => facts.some(key => needs[id].fact.test(key))
    || (id === 'size' && product.options.some(group => /^(size|sizes|sizing)$/i.test(group.id) && group.values.length)));
}
export function question(need: NeedId, name: string, phrasing: number): string {
  if (typeof need !== 'string') {
    const questions = [
      `Does ${name} include ${need.item}?`, `Is ${need.item} sold separately from ${name}?`,
      `Does ${need.item} come with ${name}?`, `Is ${need.item} included in ${name}?`,
    ];
    return questions[need.phrasing ?? Math.floor(phrasing * questions.length)];
  }
  return needs[need].questions[Math.floor(phrasing * 4)].replace('{name}', () => name);
}
export function keywordAnswer(name: string, description: string, need: NeedId): boolean {
  if (typeof need !== 'string') return answersContents(name, description, need);
  return needs[need].answer.test(name + '\n' + description);
}
export function keywordQuote(name: string, description: string, need: NeedId): string | null {
  if (typeof need === 'string') {
    const pattern = needs[need].answer;
    return name.match(pattern)?.[0] ?? description.match(pattern)?.[0] ?? null;
  }
  // A catalog-dependent inquiry may require a whole list, and conflicting fields invalidate the evidence.
  if (!keywordAnswer(name, description, need)) return null;
  return [name, description].find(field => field.trim() && keywordAnswer(field, '', need)) ?? null;
}
