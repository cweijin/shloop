import { describe, it } from 'vitest';
import { tagByKeywords } from './tagger.js';

describe(tagByKeywords.name, () => {
  it.todo('tags a warmth enquiry as product_description_misleading');
  it.todo('tags a request to swap bundle colours as bundle_swap');
  it.todo('tags small talk as none');
  it.todo('finds a named product when productId is null');
});
