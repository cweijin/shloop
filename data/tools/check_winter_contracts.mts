// Run with tsx and server/tsconfig.json to use the app's module and decorator settings.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';
import { currentTopic, type Topic } from '../../server/src/contracts/enquiry.js';
import { PackService } from '../../server/src/common/pack.service.js';

const selected = process.argv[2] ?? 'winter_demo';
assert.match(selected, /^winter(?:_[a-z0-9]+)?$/);
process.env.SHLOOP_PACK = selected;
const pack = new PackService().load();
const data = resolve(import.meta.dirname, '..');
const contractsDir = resolve(data, '../server/src/contracts');
// Exercise each shipped rule source, including the loader's fixture fallback.
for (const name of ['winter', selected, 'missing_pack_for_fixture_check']) {
  process.env.SHLOOP_PACK = name;
  assert.deepEqual(new PackService().load().rules.needsApproval, [], name + ' must allow automatic testing');
}
const source = [
  "import type { Store, Product, Policy, Rules, Patch } from './domain.js';",
  "import type { Message, CurrentTopic } from './enquiry.js';",
  "import type { ShopEvent } from './experiment.js';",
];

for (const [key, type] of Object.entries({
  store: 'Store', products: 'Product[]', policies: 'Policy[]', rules: 'Rules', messages: 'Message[]',
})) {
  const literal = readFileSync(resolve(data, 'packs', selected, key + '.json'), 'utf8');
  assert.deepEqual(pack[key as keyof typeof pack], JSON.parse(literal));
  source.push('(' + literal + ') satisfies ' + type + ';');
}
const replayPath = selected === 'winter' ? 'examples/winter/shop-events.json' : 'replay/' + selected + '/events.jsonl';
const eventText = readFileSync(resolve(data, replayPath), 'utf8');
if (selected === 'winter') {
  source.push('(' + eventText + ') satisfies ShopEvent[];');
} else {
  for (const event of eventText.trimEnd().split('\n')) source.push('(' + event + ') satisfies ShopEvent;');
}

const labelFile = ['winter', 'winter_demo'].includes(selected) ? 'message-labels.json' : 'labels.json';
const labels = JSON.parse(readFileSync(resolve(data, '_truth', selected, labelFile), 'utf8'));
assert.deepEqual(labels.map((l: {messageId: string}) => l.messageId).sort(), pack.messages.map(m => m.id).sort());
if (selected === 'winter_demo') {
  const previous = JSON.parse(readFileSync(resolve(data, '_truth', selected, 'labels.json'), 'utf8'));
  assert.deepEqual(previous.map((row: {topic: Topic}) => ({ ...row, topic: currentTopic(row.topic) })), labels);
}
for (const topic of new Set(labels.map((l: {topic: string}) => l.topic))) {
  source.push(JSON.stringify(topic) + ' satisfies CurrentTopic;');
}

for (const name of ['bundle-option.json', 'new-bundle.json']) {
  const patch = readFileSync(resolve(data, '_truth/winter_demo', name), 'utf8');
  source.push('(' + patch + ') satisfies Patch[];');
}

// Use a virtual file in the contracts directory so imports resolve against this checkout.
const file = resolve(contractsDir, 'winter-demo-check.mts');
const options = { module: ts.ModuleKind.NodeNext, strict: true, skipLibCheck: true, noEmit: true, types: [] };
const host = ts.createCompilerHost(options);
const read = host.readFile.bind(host);
const contents = source.join('\n');
host.readFile = path => path === file ? contents : read(path);
const diagnostics = ts.getPreEmitDiagnostics(ts.createProgram([file], options, host));
assert.deepEqual(diagnostics.map(d => ts.flattenDiagnosticMessageText(d.messageText, '\n')), []);
console.log('Demo loader, store, products, policies, rules, messages, events, topics and example patches passed.');
