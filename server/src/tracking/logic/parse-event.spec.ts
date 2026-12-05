import { describe, it } from 'vitest';
import { parseEvent } from './parse-event.js';

describe(parseEvent.name, () => {
  it.todo('accepts a valid event');
  it.todo('rejects an unknown type');
  it.todo('rejects a negative value');
  it.todo('requires positive value for buy and zero for other types');
});
