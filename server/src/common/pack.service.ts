import { Injectable } from '@nestjs/common';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fixtures } from '../contracts/fixture-data.js';
import type { Store, Product, Policy, Rules } from '../contracts/domain.js';
import type { Message } from '../contracts/enquiry.js';

interface Pack { store: Store; products: Product[]; policies: Policy[]; rules: Rules; messages: Message[] }

@Injectable()
export class PackService {
  load(): Pack {
    const name = process.env.SHLOOP_PACK || 'winter';
    if (!/^[a-z0-9][a-z0-9_-]*$/i.test(name)) throw new Error('Invalid SHLOOP_PACK name');
    const dir = resolve(import.meta.dirname, '../../../data/packs', name);
    const keys = ['store', 'products', 'policies', 'rules', 'messages'] as const;
    if (!keys.some(key => existsSync(resolve(dir, key + '.json')))) {
      const { store, products, policies } = fixtures.view;
      return structuredClone({ store, products, policies, rules: fixtures.rules, messages: fixtures.messages });
    }
    const read = <K extends keyof Pack>(key: K): Pack[K] =>
      JSON.parse(readFileSync(resolve(dir, key + '.json'), 'utf8'));
    return { store: read('store'), products: read('products'), policies: read('policies'),
      rules: read('rules'), messages: read('messages') };
  }
}
