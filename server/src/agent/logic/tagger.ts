import { invalidResponse, modeOf, modelError, type ModelMode } from '../engines.js';
import { taggingPrompt } from '../prompts/tagging.js';
import type { LlmService } from '../../common/llm.service.js';
import { CURRENT_TOPICS, TOPICS, type CurrentTopic, type Message, type Product, type TagResult, type Topic } from '../../contracts/index.js';
import { careTerms } from './grounding.js';

const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const modelTopics = new Set<Topic | CurrentTopic>([...TOPICS, ...CURRENT_TOPICS]);

function messageProduct(message: Message, products: Product[]): Product | undefined {
  const explicit = products.find(p => p.id === message.productId);
  if (explicit) return explicit;
  const phrase = ' ' + words(message.text) + ' ';
  const scored = products.map(product => {
    const aliases = [product.name, product.id, product.facts.sku].filter(Boolean);
    if (aliases.some(alias => phrase.includes(' ' + words(alias) + ' '))) return { product, score: 100 + product.name.length };
    const terms = words(product.name).split(' ').filter(t => t.length >= 3 && !['the', 'and'].includes(t));
    return { product, score: terms.filter(t => phrase.includes(' ' + t + ' ')).length };
  }).sort((a, b) => b.score - a.score);
  if (!scored[0]?.score || scored[0].score === scored[1]?.score) return undefined;
  return scored[0].product;
}

const enquiry = /[?？]|\b(?:want|need|wonder\w*|unclear|confus\w*|deciding|can't tell|cannot tell|boleh|nak)\b|^(?:can|could|would|does|do|is|are|how|which|what|where|please)\b/i;
const contents = /\b(?:include[sd]?|inside|part of|termasuk|comes? (?:in|with)|also has|paying for .+ twice|cross .+ off my .+ list|do I need to order it too|is there .+ in (?:the|that|this))\b/i;
const colour = /\b(?:colou?rs?|shades?|warna|navy|charcoal)\b/i;
const split = /\b(?:one|second|first|both|two|plus|mixed|satu|and I want)\b/i;
const offer = /\b(?:combo|bundle (?:price|deal)|set (?:price|with)|harga set|ada pakej|multi.?buy|buy both|sold as a set|single listing for all|deal on)\b|\bwith\b.{1,85}\bin one pack\b|\b(?:buy|get|take|order)\b.{0,85}\btogether\b/i;
const description = /\b(?:warm(?:th|est|ing|er than)?|cold|layer\w*|fleece|fit|siz\w*|fabric|material|description|made of|thick\w*|thin|jaket|light inner|wear(?:ing)? .{0,45}(?:top|alone))\b/i;

// Read care methods in either the buyer's wording or the catalog's instructions.
const coldWash = /\b(?:cold (?:wash|cycle)|wash(?:ing)?(?: it)? (?:in )?cold(?: water)?)\b/i;
const careMethods = [
  coldWash,
  /\b(?:hot (?:wash|water|cycle)|wash(?:ing)?(?: it)? (?:in )?hot)\b/i,
  /\b(?:washing machine|machine wash(?:ing)?)\b/i,
  /\bair dry(?:ing)?\b/i,
  /\b(?:tumble dry(?:ing)?|dryer)\b/i,
  /\bhand wash(?:ing)?\b/i,
];

function keywordTopic(text: string, product: Product | undefined): Topic {
  if (!enquiry.test(text)) return 'none';
  if (/\b(?:deliver\w*|dispatch|shipping|returns?|refund\w*|exchange|pickup|pick up|collect|warranty|policy|same-day)\b/i.test(text)) return 'policy_misleading';
  if (/\b(?:swap|tukar|mix and match|substitute)\b/i.test(text)) return 'bundle_swap';
  if (product?.bundle && contents.test(text)) return 'product_name_misleading';
  if (product?.bundle && colour.test(text) && split.test(text)) return 'bundle_swap';
  if (offer.test(text)) return 'bundle_offer';
  if (/\b(?:name|called|title|misnamed|single or|one item or)\b/i.test(text)) return 'product_name_misleading';
  if (product?.bundle && /\b(?:one or two|how many (?:pairs|pieces|items))\b/i.test(text)) return 'product_name_misleading';
  if (!product && /\b(?:sell|stock|carry|looking for)\b/i.test(text)) return 'none';

  // The product name itself can contain a feature such as "fleece" or "layer".
  const question = ' ' + words(text) + ' ';
  const detail = product ? question.replace(' ' + words(product.name) + ' ', ' ') : question;
  const features = detail.replace(coldWash, ' ');
  if (description.test(features)) return 'product_description_misleading';
  if (careTerms.test(detail)) {
    const requested = careMethods.filter(method => method.test(detail));
    const instructions = words(product?.facts.care ?? '');
    if (!requested.length || requested.some(method => !method.test(instructions))) return 'product_description_misleading';
  }
  return 'none';
}

function keywordTag(message: Message, product: Product | undefined): TagResult {
  const topic = keywordTopic(message.text, product);
  return { messageId: message.id, customerId: message.customerId, topic, productId: product?.id ?? null,
    confidence: topic === 'none' ? 0.4 : 0.75 };
}

export function tagByKeywords(message: Message, products: Product[]): TagResult[] {
  return [keywordTag(message, messageProduct(message, products))];
}

export interface AgentModel extends Pick<LlmService, 'enabled'> {
  readonly agentRoutes?: boolean;
  readonly mode?: ModelMode;
  json<T>(system: string, input: string, options?: { route: 'decisions' | 'codex'; schema?: Record<string, unknown>; validate?: (value: T) => boolean | void }): Promise<T>;
}
export type ClassifiedTag = TagResult & { by: 'llm' | 'openai_decisions' | 'keywords' | 'keywords_after_error' | 'test_traffic' };

export async function tagMessage(message: Message, context: Message[], products: Product[], model: AgentModel): Promise<ClassifiedTag[]> {
  const mode = modeOf(model);
  const start = performance.now();
  const required = mode === 'required';
  if (required || (mode !== 'off' && model.enabled)) {
    try {
      if (required && !model.agentRoutes) throw Object.assign(new Error('Decisions unavailable'), { errorClass: 'unavailable' });
      const turn = (m: Message) => ({ text: m.text, productId: m.productId });
      type Answer = { topic: Topic | CurrentTopic; productId: string | null; confidence: number };
      const explicit = products.find(p => p.id === message.productId);
      const validate = (v: Answer) => {
        if (!v || !modelTopics.has(v.topic) ||
            !(v.productId === null || products.some(p => p.id === v.productId)) || (explicit && explicit.id !== v.productId) ||
            !Number.isFinite(v.confidence) || v.confidence < 0 || v.confidence > 1) invalidResponse();
      };
      const answer = await model.json<Answer>(taggingPrompt, JSON.stringify({ earlier: context.map(turn), latest: turn(message),
        catalog: products.map(p => ({ id: p.id, name: p.name, sku: p.facts.sku })) }),
      model.agentRoutes ? { route: 'decisions', ...(required && { validate }) } : undefined);
      validate(answer);
      // The option planner consumes the older topic until #71 migrates its triggers.
      const topic = answer.topic === 'option_add' ? 'bundle_swap' : answer.topic;
      return [{ messageId: message.id, customerId: message.customerId, topic, productId: answer.productId,
        confidence: answer.confidence, by: model.agentRoutes ? 'openai_decisions' : 'llm' }];
    } catch (error) {
      if (required) throw modelError('tagging', start, error);
    }
  }
  let product = messageProduct(message, products);
  if (!product && keywordTopic(message.text, undefined) !== 'policy_misleading') {
    for (let i = context.length - 1; i >= 0 && !product; i--) product = messageProduct(context[i], products);
  }
  return [{ ...keywordTag(message, product), by: mode !== 'off' && model.enabled ? 'keywords_after_error' : 'keywords' }];
}
