import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';

it('checks every JSON fixture as a TypeScript literal against its contract', () => {
  const types = {
    'store-view': 'StoreView', rules: 'Rules', messages: 'Message[]', topics: 'TopicCount[]',
    proposal: '{ proposal: Proposal; verdict: Verdict }', experiment: 'Experiment[]',
    comparison: 'Comparison', 'shop-events': 'ShopEvent[]', overview: 'Overview',
  };
  const dir = resolve(import.meta.dirname, '../src/contracts');
  const checks = Object.entries(types).map(([file, type]) => {
    const json = readFileSync(resolve(dir, 'fixtures', file + '.json'), 'utf8');
    return '(' + json + ') satisfies ' + type + ';';
  });
  const source = [
    "import type { StoreView, Rules } from './domain.js';",
    "import type { Message, TopicCount, Proposal, Verdict } from './enquiry.js';",
    "import type { Experiment, Comparison, ShopEvent } from './experiment.js';",
    "import type { Overview } from './analytics.js';", ...checks,
  ].join('\n');
  const file = resolve(dir, 'check-fixtures.mts');
  const options = { module: ts.ModuleKind.NodeNext, strict: true, skipLibCheck: true, noEmit: true, types: [] };
  const host = ts.createCompilerHost(options);
  const read = host.readFile.bind(host);
  host.readFile = path => path === file ? source : read(path);
  const program = ts.createProgram([file], options, host);
  const errors = ts.getPreEmitDiagnostics(program).map(d => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
  expect(errors).toEqual([]);
});
