// Run with: node --test test/
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addDependsOn,
  branchName,
  checklistRefs,
  enrich,
  issueBody,
  matches,
  overlaps,
  ownersOfArea,
  parseBranch,
  parseMeta,
  schedule,
  upsertChecklist,
} from '../scripts/lib.mjs';

const cfg = {
  ...{ baseBranch: 'main', branch: '{member}/{issue}-{slug}', maxParallel: 2, dependencyMode: 'wait', shared: [], verify: 'npm run verify' },
  members: {
    'wei-jin': { handle: 'cweijin', areas: ['server/src/contracts/**', 'server/src/analytics/**'], gatekeeper: [] },
    brian: { handle: 'brian', areas: ['server/src/agent/**'], gatekeeper: [] },
    'wing-yi': { handle: 'wingyi31', areas: ['web/**', 'server/src/store/**'], gatekeeper: [] },
  },
};

test('globs', () => {
  assert.ok(matches('server/src/agent/logic/x.ts', 'server/src/agent/**'));
  assert.ok(matches('server/src/agent/x.ts', 'server/src/agent'));
  assert.ok(matches('web/app/page.tsx', 'web/app/*.tsx'));
  assert.ok(!matches('web/app/a/page.tsx', 'web/app/*.tsx'));
  assert.ok(matches('a/b/c.spec.ts', '**/*.spec.ts'));
  assert.ok(!matches('server/src/agentx/a.ts', 'server/src/agent'));
  assert.ok(overlaps('web/**', 'web/app/proposals/**'));
  assert.ok(!overlaps('web/**', 'server/src/agent/**'));
  assert.deepEqual(ownersOfArea(cfg, ['web/app/proposals/**']), ['wing-yi']);
  assert.deepEqual(ownersOfArea(cfg, ['web/app/x/**', 'server/src/agent/**']), []);
});

test('issue body round trip', () => {
  const body = issueBody({ context: 'Do it', acceptance: ['a'], epic: 40, area: ['server/src/agent/**'], dependsOn: [41, 42], verify: 'npm test' });
  assert.deepEqual(parseMeta(body), { epic: 40, area: ['server/src/agent/**'], dependsOn: [41, 42], verify: 'npm test' });
  const more = addDependsOn(body, [50]);
  assert.deepEqual(parseMeta(more).dependsOn, [41, 42, 50]);
  assert.ok(more.startsWith('Do it'));
});

test('issue-form body (### headings) and none values', () => {
  const body = '### Context\n\nx\n\n### Workflow\n\nEpic: #\nArea: web/app/a/**, web/lib/api.ts\nDepends-on: none\nVerify: `npm run verify`\n';
  assert.deepEqual(parseMeta(body), { epic: null, area: ['web/app/a/**', 'web/lib/api.ts'], dependsOn: [], verify: 'npm run verify' });
  assert.deepEqual(parseMeta(addDependsOn(body, [7])).dependsOn, [7]);
});

test('Area lines in the context do not leak in', () => {
  const body = 'Area: should/not/count\n\n## Workflow\nArea: web/**\nDepends-on: none\n';
  assert.deepEqual(parseMeta(body).area, ['web/**']);
});

test('epic checklist', () => {
  const b1 = upsertChecklist('Goal', ['- [ ] #12 (brian)']);
  const b2 = upsertChecklist(b1, ['- [ ] #12 (brian)', '- [ ] #13']);
  assert.deepEqual(checklistRefs(b2), [12, 13]);
});

test('branch names', () => {
  const b = branchName(cfg, { member: 'wing-yi', issue: 42, title: 'Dashboard: Approve / reject buttons!' });
  assert.equal(b, 'wing-yi/42-dashboard-approve-reject-buttons');
  assert.deepEqual(parseBranch(cfg, b), { member: 'wing-yi', issue: 42 });
  assert.equal(parseBranch(cfg, 'main'), null);
});

// ---- scheduling
function world(defs, prs = []) {
  const issues = new Map(
    defs.map((d) => [
      d.n,
      {
        number: d.n,
        title: d.title ?? `Issue ${d.n}`,
        url: `u/${d.n}`,
        state: d.state ?? 'open',
        labels: d.labels ?? [],
        assignees: d.assignees ?? [],
        body: issueBody({ area: d.area ?? [], dependsOn: d.deps ?? [] }),
      },
    ]),
  );
  const ctx = { cfg, me: 'wingyi31', issue: (n) => issues.get(n), prs };
  return [...issues.values()].map((i) => enrich(i, ctx));
}

test('waves, batches, blocked and skipped', () => {
  const items = world([
    { n: 1, area: ['server/src/contracts/**'] }, // wave 1
    { n: 2, area: ['web/app/a/**'], deps: [1] }, // wave 2 (after merge)
    { n: 3, area: ['web/app/b/**'] }, // wave 1, parallel with 1
    { n: 4, area: ['web/app/b/**'] }, // wave 1, conflicts with 3 → next batch
    { n: 5, area: ['server/src/agent/**'], deps: [99] }, // external open dep → blocked
    { n: 99, area: ['server/src/agent/**'], assignees: ['brian'] }, // in progress by someone else → skipped
    { n: 6, state: 'closed' },
    { n: 7, area: ['server/src/store/**'], deps: [5] }, // blocked because 5 is blocked
    { n: 8, area: ['web/x/**'], labels: ['epic'] },
  ]);
  const plan = schedule(items, { cfg, me: { login: 'wingyi31', member: 'wing-yi' }, prs: [] });
  assert.deepEqual(plan.waves.map((w) => w.batches.map((b) => b.map((r) => r.number))), [[[1, 3], [4]], [[2]]]);
  assert.equal(plan.waves[1].startsAfterMerge, true);
  assert.deepEqual(plan.blocked.map((b) => b.number).sort(), [5, 7]);
  assert.deepEqual(plan.skipped.map((s) => s.number).sort(), [6, 8, 99]);
  assert.equal(plan.waves[0].batches[0][1].branch, 'wing-yi/3-issue-3');
});

test('--mine skips other owners', () => {
  const items = world([{ n: 1, area: ['server/src/contracts/**'] }, { n: 2, area: ['web/app/a/**'] }]);
  const plan = schedule(items, { cfg, me: { login: 'wingyi31', member: 'wing-yi' }, mine: true, prs: [] });
  assert.deepEqual(plan.waves[0].batches.flat().map((r) => r.number), [2]);
  assert.equal(plan.skipped[0].reason, 'owned by wei-jin');
});

test('in review, stacking and cycles', () => {
  const prs = [{ number: 70, headRefName: 'wei-jin/1-contract', body: 'Closes #1' }];
  const items = world(
    [
      { n: 1, area: ['server/src/contracts/**'] },
      { n: 2, area: ['web/app/a/**'], deps: [1] },
      { n: 3, area: ['web/app/c/**'], deps: [4] },
      { n: 4, area: ['web/app/d/**'], deps: [3] },
    ],
    prs,
  );
  assert.equal(items[0].status, 'in-review');
  const wait = schedule(items, { cfg, me: { login: 'wingyi31', member: 'wing-yi' }, prs });
  assert.ok(wait.blocked.find((b) => b.number === 2).reason.includes('#1'));
  assert.deepEqual(wait.blocked.filter((b) => b.reason === 'dependency cycle').map((b) => b.number).sort(), [3, 4]);
  const stack = schedule(items, { cfg: { ...cfg, dependencyMode: 'stack' }, me: { login: 'wingyi31', member: 'wing-yi' }, prs });
  assert.equal(stack.waves[0].batches[0][0].base, 'wei-jin/1-contract');
});
