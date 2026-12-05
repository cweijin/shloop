import type { Patch, StoreView } from '../../contracts/index.js';

const text = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const money = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

export function applyPatches(view: StoreView, patches: Patch[], versionId: string): StoreView {
  const next = structuredClone(view);
  for (const patch of structuredClone(patches)) {
    if (!patch || !text(patch.id) || !patch.payload) throw new Error('A patch needs an id and payload.');
    if (patch.type === 'add_bundle') {
      const bundle = patch.payload;
      if (
        patch.productId !== null ||
        !text(bundle.id) ||
        !text(bundle.name) ||
        typeof bundle.description !== 'string' ||
        !money(bundle.price) ||
        !Array.isArray(bundle.items) ||
        !bundle.items.length
      )
        throw new Error('Invalid bundle details.');
      if (next.products.some((item) => item.id === bundle.id)) throw new Error('Bundle id is already in use.');
      for (const item of bundle.items) {
        if (
          !item ||
          !Number.isSafeInteger(item.quantity) ||
          item.quantity <= 0 ||
          !next.products.some((p) => p.id === item.productId)
        )
          throw new Error('Every bundle item needs a catalog product and positive quantity.');
      }
      next.products.push({
        id: bundle.id,
        name: bundle.name,
        description: bundle.description,
        price: bundle.price,
        category: 'Bundles & Sets',
        options: [],
        faq: [],
        facts: {},
        bundle: { items: bundle.items },
      });
      continue;
    }

    const product = next.products.find((p) => p.id === patch.productId);
    if (!product) throw new Error('Unknown product: ' + patch.productId);
    switch (patch.type) {
      case 'update_content': {
        const { field, value } = patch.payload;
        if ((field !== 'name' && field !== 'description') || !text(value))
          throw new Error('Invalid content change.');
        product[field] = value;
        break;
      }
      case 'add_faq': {
        const faq = patch.payload;
        if (!text(faq.id) || !text(faq.q) || !text(faq.a) || product.faq.some((entry) => entry.id === faq.id))
          throw new Error('Expected a new FAQ with an id, question and answer.');
        product.faq.push(faq);
        break;
      }
      case 'add_option_group': {
        const group = patch.payload;
        if (
          !text(group.id) ||
          !text(group.label) ||
          typeof group.required !== 'boolean' ||
          !Array.isArray(group.values) ||
          !group.values.length ||
          group.values.some((v) => !v || !text(v.id) || !text(v.label) || !money(v.surcharge)) ||
          new Set(group.values.map((v) => v.id)).size !== group.values.length ||
          product.options.some((g) => g.id === group.id)
        )
          throw new Error('Expected a new option group with valid choices.');
        product.options.push(group);
        break;
      }
      default:
        throw new Error('Unknown patch type.');
    }
  }
  next.versionId = versionId;
  return next;
}
