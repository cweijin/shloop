import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { PackService } from '../../common/pack.service.js';
import type { Message, Topic } from '../../contracts/index.js';
import { tagByKeywords, tagMessage, type AgentModel } from './tagger.js';

function loadPack(name: string) {
  vi.stubEnv('SHLOOP_PACK', name);
  try { return new PackService().load(); }
  finally { vi.unstubAllEnvs(); }
}
const pack = loadPack('winter');
const demo = loadPack('winter_demo');
const input = (text: string): Message => ({ ...pack.messages[0], text, productId: null });

it('tags the winter messages including the ordinary thank-you and delivery question', () => {
  const expected: Topic[] = ['product_description_misleading', 'product_description_misleading',
    'product_description_misleading', 'bundle_swap', 'product_description_misleading', 'policy_misleading',
    'product_description_misleading', 'product_description_misleading', 'none', 'product_description_misleading'];
  expect(pack.messages.map(m => tagByKeywords(m, pack.products)[0].topic)).toEqual(expected);
  expect(tagByKeywords(input('Is Thermal Crew Top the name for the whole set?'), pack.products)[0]).toMatchObject({
    productId: 'thermal_top', topic: 'product_name_misleading' });
  expect(tagByKeywords(input('Can I get the Thermal Crew Top and socks together?'), pack.products)[0].topic).toBe('bundle_offer');
});

it('uses the shared JSON client with conversation and catalog context and owns the returned message identity', async () => {
  const m = input('Is it warm?');
  const json = vi.fn().mockResolvedValue({ messageId: 'wrong', customerId: 'wrong', topic: 'product_description_misleading', productId: 'thermal_top', confidence: 0.95 });
  const prior = input('I was looking at the Thermal Crew Top.');
  expect(await tagMessage(m, [prior], pack.products, { enabled: true, json })).toEqual([{
    messageId: m.id, customerId: m.customerId, topic: 'product_description_misleading', productId: 'thermal_top', confidence: 0.95, by: 'llm' }]);
  const [system, payload] = json.mock.calls[0];
  expect(system).toContain('bundle_offer');
  expect(JSON.parse(payload)).toMatchObject({ latest: { text: m.text }, earlier: [{ text: prior.text }],
    catalog: expect.arrayContaining([expect.objectContaining({ id: 'thermal_top', name: 'Thermal Crew Top' })]) });
});

it.each([
  ['Can I choose the socks in the Thermal Duo?', 'thermal_duo', 'option_add', 'bundle_swap'],
  ['How long does delivery take?', null, 'none', 'none'],
] as const)('accepts the Decisions answer for "%s" in required mode', async (text, productId, topic, expected) => {
  const answer = { topic, productId, confidence: 0.9 };
  const json = vi.fn().mockResolvedValue(answer);
  const tags = await tagMessage({ ...input(text), productId }, [], pack.products, { enabled: true, agentRoutes: true, mode: 'required', json });
  expect(tags).toEqual([{ messageId: pack.messages[0].id, customerId: pack.messages[0].customerId,
    topic: expected, productId, confidence: 0.9, by: 'openai_decisions' }]);
  const options = json.mock.calls[0][2];
  expect(options.route).toBe('decisions');
  expect(() => options.validate(answer)).not.toThrow();
  expect(() => options.validate({ ...answer, topic: topic + ' ' })).toThrow();
});

it('falls back on an outage or an invalid topic, product, confidence, or product override', async () => {
  const m = { ...input('Is it warm?'), productId: 'thermal_top' };
  const valid = { topic: 'bundle_swap', productId: 'thermal_top', confidence: 0.9 };
  for (const answer of [null, {}, { ...valid, topic: 'other' }, { ...valid, productId: 'non_catalog' },
    { ...valid, productId: 'thermal_duo' }, { ...valid, confidence: 2 }, { ...valid, confidence: '0.9' }]) {
    const model = { enabled: true, json: vi.fn().mockResolvedValue(answer) };
    expect((await tagMessage(m, [], pack.products, model))[0]).toMatchObject({
      productId: 'thermal_top', topic: 'product_description_misleading', by: 'keywords_after_error' });
  }
  const unavailable = { enabled: true, json: vi.fn().mockRejectedValue(new Error('unavailable')) };
  expect((await tagMessage(input('Is it warm?'), [m], pack.products, unavailable))[0]).toMatchObject({
    productId: 'thermal_top', by: 'keywords_after_error' });
});

it('resolves a drying question using the most recent product named in the conversation', async () => {
  const offline: AgentModel = { enabled: false, json: vi.fn() };
  const earlier = [input('I was looking at Thermal Ankle Socks.'), input('Now I am considering the Thermal Crew Top.')];
  const tags = await tagMessage(input('Can I tumble-dry it?'), earlier, pack.products, offline);
  expect(tags[0]).toMatchObject({ topic: 'product_description_misleading', productId: 'thermal_top', by: 'keywords' });
  expect(tagByKeywords(input('Will this keep me dry in the rain?'), pack.products)[0].topic).toBe('none');
  expect(offline.json).not.toHaveBeenCalled();
});

it('keeps acknowledgements and missing merchandise out of actionable groups', () => {
  for (const text of ['Thanks! The fleece is lovely.', 'I like the colour of my Thermal Duo.',
    'Do you sell snow boots in kids sizes?']) {
    expect(tagByKeywords(input(text), demo.products)[0].topic).toBe('none');
  }
});

it('distinguishes routine pack and care questions from an unresolved feature', () => {
  const topic = (productId: string, text: string) => tagByKeywords({ ...input(text), productId }, demo.products)[0].topic;
  expect(topic('hand_warmers', 'How many pairs of hand warmers are in one pack?')).toBe('none');
  expect(topic('hand_warmers', 'Can I use a hand warmer a second day?')).toBe('none');
  expect(topic('hand_warmers', 'How long do these keep my hands warm?')).toBe('product_description_misleading');
  expect(topic('thermal_top', 'Can I wash it in cold water and air-dry it?')).toBe('none');
  expect(topic('thermal_top', 'Can I machine wash it in hot water?')).toBe('product_description_misleading');
  expect(topic('thermal_top', 'Can I air-dry or tumble-dry it?')).toBe('product_description_misleading');
  expect(topic('thermal_top', 'After a cold wash, is this warm enough for winter?')).toBe('product_description_misleading');
});

it('matches the labelled product and topic on at least 105 of the 133 winter messages', () => {
  const labels: { messageId: string; productId: string | null; topic: Topic }[] = JSON.parse(
    readFileSync(new URL('../../../../data/_truth/winter_demo/labels.json', import.meta.url), 'utf8'));
  const expected = new Map(labels.map(label => [label.messageId, label]));
  expect(labels).toHaveLength(133);
  expect(expected.size).toBe(133);
  expect(demo.messages.map(m => m.id).sort()).toEqual([...expected.keys()].sort());
  const correct = demo.messages.filter(message => {
    const [tag] = tagByKeywords(message, demo.products);
    const label = expected.get(message.id)!;
    return tag.productId === label.productId && tag.topic === label.topic;
  });
  expect(correct.length).toBeGreaterThanOrEqual(105);
});

it('finds all four recurring winter demo requests at the fifth distinct buyer', () => {
  const groups = new Map<string, { buyers: Set<string>; fifth?: string }>();
  for (const message of demo.messages) {
    const [tag] = tagByKeywords(message, demo.products);
    if (tag.topic === 'none') continue;
    const key = tag.productId + '/' + tag.topic;
    const group = groups.get(key) ?? { buyers: new Set<string>() };
    group.buyers.add(tag.customerId);
    if (!group.fifth && group.buyers.size === 5) group.fifth = message.id;
    groups.set(key, group);
  }
  const fired = Object.fromEntries([...groups].filter(([, g]) => g.fifth).map(([key, g]) => [key, [g.buyers.size, g.fifth]]));
  expect(fired).toEqual({
    'thermal_top/product_description_misleading': [11, 'message_057_01'],
    'head_to_toe/product_name_misleading': [11, 'message_020_01'],
    'thermal_duo/bundle_swap': [13, 'message_026_01'],
    'thermal_long_johns/bundle_offer': [7, 'message_066_01'],
  });
});
