// Run with: node --test .agents/ideas/
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  dumpFlow,
  IDEAS_DIR,
  loadNodes,
  makeNode,
  nodeToText,
  parseForm,
  parseFrontmatter,
  parseIssue,
  parseNode,
  saveNode,
  slugify,
  validate,
} from './ideas.mjs';

const node = (fields) =>
  makeNode({ title: 'A title', kind: 'idea', parent: 'q1', created: '2026-12-05', updated: '2026-12-05', ...fields });
const question = makeNode({ id: 'q1', title: 'Root', kind: 'question', created: '2026-12-05', updated: '2026-12-05' });
const tree = (...nodes) => new Map([question, ...nodes].map((n) => [n.id, n]));

test('scalars that need it are quoted, plain ones are not', () => {
  assert.equal(dumpFlow('builds-on'), 'builds-on');
  assert.equal(dumpFlow('Plan C: only learn'), '"Plan C: only learn"');
  assert.equal(dumpFlow('yes'), '"yes"');
  assert.equal(dumpFlow('2026-12-05'), '"2026-12-05"');
  assert.equal(dumpFlow('a, b'), '"a, b"');
  assert.equal(dumpFlow(['RQ1', 'RQ2']), '[RQ1, RQ2]');
  assert.equal(dumpFlow({ rel: 'tests', to: 'k7m2', note: 'why: because' }), '{rel: tests, to: k7m2, note: "why: because"}');
});

test('frontmatter parses flow lists, flow maps, block lists, quotes and wrapped lines', () => {
  const data = parseFrontmatter(
    [
      'id: k7m2',
      "title: 'It''s quoted: really'",
      'summary: A long sentence that',
      '  wraps onto the next line.',
      'rq: [RQ1, RQ2]',
      'issue: 14',
      'verdict: null',
      'links:',
      '  - {rel: builds-on, to: a3f9, note: "x, y"}',
      'tags: []',
    ].join('\n'),
  );
  assert.equal(data.title, "It's quoted: really");
  assert.equal(data.summary, 'A long sentence that wraps onto the next line.');
  assert.deepEqual(data.rq, ['RQ1', 'RQ2']);
  assert.equal(data.issue, 14);
  assert.equal(data.verdict, null);
  assert.deepEqual(data.links, [{ rel: 'builds-on', to: 'a3f9', note: 'x, y' }]);
  assert.deepEqual(data.tags, []);
});

test('a node survives write then read unchanged', () => {
  const n = node({
    id: 'k7m2',
    title: 'Three customers: enough?',
    summary: 'One sentence, with a comma.',
    rq: ['RQ1'],
    owner: 'brian',
    links: [{ rel: 'related', to: 'q1', note: 'a "quoted" note' }],
    issue: 3,
    body: '## Claim\n\nSomething.',
  });
  const again = parseNode(nodeToText(n), '/x/k7m2-three.md');
  for (const key of ['id', 'title', 'summary', 'rq', 'owner', 'links', 'issue', 'created', 'body']) {
    assert.deepEqual(again[key], n[key], key);
  }
});

test('validate catches the rules from ideas/README.md', () => {
  const errors = validate(
    tree(
      node({ id: 'a1', status: 'active' }),
      node({ id: 'b2', parent: null }),
      node({ id: 'c3', title: 'x'.repeat(61) }),
      node({ id: 'd4', owner: 'nobody' }),
      node({ id: 'e5', links: [{ rel: 'likes', to: 'zz' }] }),
      node({ id: 'f6', parent: 'f6' }),
    ),
    ['brian'],
  ).join('\n');
  assert.match(errors, /a1: status 'active' needs an owner/);
  assert.match(errors, /b2: only questions can be roots/);
  assert.match(errors, /c3: title is 61 characters/);
  assert.match(errors, /d4: owner 'nobody'/);
  assert.match(errors, /e5: link rel 'likes'/);
  assert.match(errors, /e5: link target 'zz' does not exist/);
  assert.match(errors, /parent cycle through 'f6'/);
  assert.deepEqual(validate(tree(node({ id: 'ok1', owner: 'brian', status: 'active' })), ['brian']), []);
});

test('saveNode names the file <id>-<slug>.md and loadNodes reads it back', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ideas-'));
  const n = node({ id: 'k7m2', title: 'Three customers asking is enough' });
  const path = saveNode(n, dir);
  assert.match(path, /k7m2-three-customers-asking-is-enough\.md$/);
  writeFileSync(join(dir, 'broken.md'), 'no frontmatter');
  const { nodes, errors } = loadNodes(dir);
  assert.equal(nodes.get('k7m2').title, 'Three customers asking is enough');
  assert.match(errors[0], /broken\.md: missing YAML frontmatter/);
  assert.equal(slugify('  Hello, World!  '), 'hello-world');
});

test('the GitHub idea form is parsed into node fields', () => {
  const body = '### Kind\n\nhypothesis\n\n### Parent node ID\n\nrq2\n\n### Research question\n\nRQ2, RQ9\n\n' +
    '### What and why\n\nFewer words help. More detail.\n\n### How could we test it?\n\n_No response_\n\n' +
    '### Links to other nodes\n\nbuilds-on k7m2, contradicts a3f9';
  assert.equal(parseForm(body).test, undefined);
  const item = parseIssue({ number: 7, title: '[idea] Shorter pages', body, author: { login: 'someone' } });
  assert.equal(item.title, 'Shorter pages');
  assert.equal(item.kind, 'hypothesis');
  assert.equal(item.parent, 'rq2');
  assert.deepEqual(item.rq, ['RQ2']);
  assert.deepEqual(item.links, [{ rel: 'builds-on', to: 'k7m2' }, { rel: 'contradicts', to: 'a3f9' }]);
});

test('the committed tree is valid', () => {
  const { nodes, errors } = loadNodes(IDEAS_DIR);
  assert.deepEqual([...errors, ...validate(nodes)], []);
  assert.ok(readFileSync(join(IDEAS_DIR, 'README.md'), 'utf8').includes('npm run ideas'));
});
