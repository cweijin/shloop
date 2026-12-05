import type OpenAI from 'openai';
import { decisionsModel } from './engine-config.js';
import { EngineFailure, type TokenUsage } from './engine-runner.js';
import { CURRENT_TOPICS, type CurrentTopic } from '../contracts/index.js';

interface Turn { text: string; productId: string | null }
interface CatalogEntry { id: string; name: string; sku?: string }

const meanings: Record<CurrentTopic, string> = {
  product_description_misleading: 'A product detail such as warmth, material, fit or care is unclear.',
  product_name_misleading: 'The name creates doubt about product identity, quantity or set contents.',
  option_add: 'The buyer wants a selectable option on an existing listing or bundle, such as choosing a component, colour or variant.',
  bundle_offer: 'The buyer wants a new combination or a price for buying products together.',
  none: 'No actionable issue. Includes routine questions answered by merchant policy, such as delivery, collection or returns, acknowledgements and ordinary chat.',
};

function isTurn(value: unknown): value is Turn {
  return !!value && typeof value === 'object' && 'text' in value && typeof value.text === 'string' &&
    'productId' in value && (value.productId === null || typeof value.productId === 'string');
}

function isCatalogEntry(value: unknown): value is CatalogEntry {
  return !!value && typeof value === 'object' &&
    'id' in value && typeof value.id === 'string' && !!value.id.trim() &&
    'name' in value && typeof value.name === 'string' &&
    (!('sku' in value) || typeof value.sku === 'string');
}

export async function classifyWithDecisions(client: OpenAI, instructions: string, user: string, meter?: (usage: TokenUsage) => void) {
  let input;
  try { input = JSON.parse(user); } catch { throw new EngineFailure('invalid_input', 'Invalid Decisions input'); }
  if (!isTurn(input?.latest) || !Array.isArray(input.earlier) || !input.earlier.every(isTurn) ||
      !Array.isArray(input.catalog) || !input.catalog.every(isCatalogEntry)) throw new EngineFailure('invalid_input', 'Invalid Decisions tag payload');
  const latest: Turn = input.latest;
  const earlier: Turn[] = input.earlier;
  const catalog: CatalogEntry[] = input.catalog;
  const ids = new Set(catalog.map(p => p.id));
  if (ids.size !== catalog.length) throw new EngineFailure('invalid_input', 'Decisions requires unique catalog IDs');
  const explicit = catalog.find(p => p.id === latest.productId);
  const questions: OpenAI.DecisionCreateParams['questions'] = [{ type: 'choice', name: 'topic',
    instructions: 'Choose the single best topic for the latest buyer message.',
    choices: CURRENT_TOPICS.map(value => ({ value, description: meanings[value] })) }];
  if (!explicit && catalog.length) {
    // The API permits 2–255 distinct choices. Boolean false cannot collide with a string SKU.
    if (catalog.length > 254) throw new EngineFailure('invalid_input', 'Catalog exceeds the Decisions product choice limit');
    questions.push({ type: 'choice', name: 'product',
      instructions: 'Choose the product the buyer means. Use false for an unknown, ambiguous or store-wide product.',
      choices: [...catalog.map(p => ({ value: p.id, description: [p.name, p.sku].filter(Boolean).join(' / ') })),
        { value: false, description: 'Unknown or store-wide.' }] });
  }
  const boundedTurn = (m: Turn, limit: number) => ({ text: m.text.slice(0, limit), productId: m.productId });
  const result = await client.decisions.create({ model: decisionsModel, questions,
    input: [{ role: 'developer', content: instructions }, { role: 'user', content: JSON.stringify({
      earlier: earlier.slice(-6).map(m => boundedTurn(m, 1500)),
      latest: boundedTurn(latest, 4000), ...(explicit && { product: { id: explicit.id, name: explicit.name, sku: explicit.sku } }),
    }) }] });
  if (result.usage) meter?.({ inputTokens: result.usage.input_tokens, outputTokens: result.usage.output_tokens,
    cachedInputTokens: result.usage.input_tokens_details?.cached_tokens ?? 0 });
  if (!Array.isArray(result.answers)) throw new EngineFailure('invalid_response', 'Missing Decisions answers');
  function answer(name: string) {
    const matches = result.answers.filter(a => a.name === name);
    const a = matches[0];
    if (matches.length !== 1 || a.type !== 'choice' || !Number.isFinite(a.confidence) || a.confidence < 0 || a.confidence > 1) {
      throw new EngineFailure('invalid_response', 'Missing or invalid Decisions choice');
    }
    return a;
  }
  const topicAnswer = answer('topic');
  const topic = CURRENT_TOPICS.find(t => t === topicAnswer.choice);
  if (!topic) throw new EngineFailure('invalid_response', 'Unknown Decisions topic');
  const productId = explicit?.id ?? (questions.length === 2 ? answer('product').choice : false);
  if (productId !== false && (typeof productId !== 'string' || !ids.has(productId))) throw new EngineFailure('invalid_response', 'Unknown Decisions product');
  return { topic, productId: productId === false ? null : productId, confidence: topicAnswer.confidence };
}
