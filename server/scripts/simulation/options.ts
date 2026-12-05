import { parseArgs } from 'node:util';
import { isPersona, type Mix } from '../../src/abtest/logic/simulation/profile.js';

function integer(option: string, raw: string, min: number) {
  const value = Number(raw);
  if (!raw.trim() || !Number.isSafeInteger(value) || value < min) throw new Error('Invalid --' + option + ': ' + raw);
  return value;
}

function readMix(raw: string): Mix {
  const mix: Mix = {};
  for (const part of raw.split(',')) {
    const [key, weight, extra] = part.split('=');
    const value = Number(weight);
    if (!isPersona(key) || Object.hasOwn(mix, key) || extra !== undefined || !weight?.trim()
      || !Number.isFinite(value) || value < 0) throw new Error('Invalid shopper mix entry ' + part);
    mix[key] = value;
  }
  if (!Object.values(mix).some(n => n > 0)) throw new Error('At least one shopper type needs positive weight');
  return mix;
}

export function readOptions(args: string[]) {
  const { values } = parseArgs({ args, options: {
    buyers: { type: 'string' }, seed: { type: 'string', default: '1' }, batch: { type: 'string', default: '25' },
    product: { type: 'string' }, experiment: { type: 'string' }, twins: { type: 'boolean', default: false }, mix: { type: 'string' },
    api: { type: 'string' }, forever: { type: 'boolean', default: false }, every: { type: 'string', default: '2' },
  } });
  const batch = integer('batch', values.batch, 1);
  const every = Number(values.every);
  if (!values.every.trim() || !Number.isFinite(every) || every <= 0) throw new Error('Expected positive seconds for --every');
  return { buyers: integer('buyers', values.buyers ?? (values.forever ? String(batch) : '100'), 1), batch,
    seed: integer('seed', values.seed, Number.MIN_SAFE_INTEGER), product: values.product, experimentId: values.experiment, twins: values.twins,
    mix: values.mix === undefined ? undefined : readMix(values.mix), forever: values.forever, every,
    api: values.api ?? process.env.SHLOOP_API ?? 'http://localhost:3000' };
}
