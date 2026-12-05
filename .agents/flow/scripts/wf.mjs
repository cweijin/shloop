#!/usr/bin/env node
// flow CLI: the predictable steps of the workflow, so every agent does them the same way.
// Usage: node wf.mjs <command> [targets…] [--flags]
//
//   whoami                         who you are, your member key and areas
//   resolve  <targets> [--mine]    the issues the targets point at, with owner and status (JSON)
//   waves    <targets> [--mine]    what $flow-work would do: waves of parallel batches, blocked, skipped (JSON)
//   queue    [targets]             markdown list for a person: ready / in progress / in review / blocked
//   report   <targets>             markdown progress per epic, per owner
//   sync     <targets> [--dry-run] set status:* labels to the computed status
//   labels   [--dry-run]           create the labels the workflow uses
//   codeowners                     print a CODEOWNERS file from the members' areas
//   create-plan <plan.json> [--dry-run]                 create an epic and its issues
//   handoff --from <n> <plan.json> [--dry-run]           create an issue for another area and block <n> on it
//   claim <n>                      assign yourself, mark in progress, print branch/base/verify (JSON)
//   set-status <n> <ready|in-progress|in-review|blocked>
//   block <n> --on <m>[,<m>…]      add Depends-on to <n> and mark it blocked
//   check-scope [<n>] [--base b]   fail if this branch changed files outside the issue's Area
//
// Targets: #12 · 12 · epic#40 · @me · @<member|login> · owner:<member> · label:<name>   (default: @me)
import { readFileSync } from 'node:fs';
import {
  GitHub,
  STATUS_LABELS,
  addDependsOn,
  branchName,
  changedFiles,
  checklistRefs,
  currentBranch,
  enrich,
  issueBody,
  loadConfig,
  matchesAny,
  memberByHandle,
  ownerOfPath,
  ownersOfArea,
  parseBranch,
  parseMeta,
  repoRoot,
  schedule,
  upsertChecklist,
} from './lib.mjs';

const VALUED = new Set(['on', 'from', 'base']);

function parseArgs(argv) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=');
      if (v !== undefined) flags[k] = v;
      else if (VALUED.has(k)) flags[k] = argv[++i];
      else flags[k] = true;
    } else pos.push(...a.split(/\s+/).filter(Boolean));
  }
  return { pos, flags };
}

function fail(msg) {
  console.error(`flow: ${msg}`);
  process.exit(1);
}

const out = (x) => console.log(typeof x === 'string' ? x : JSON.stringify(x, null, 2));

function setup() {
  const root = repoRoot();
  if (!root) fail('not inside a git repository');
  const cfg = loadConfig(root);
  const gh = new GitHub(cfg, root);
  const login = process.env.FLOW_LOGIN || gh.login();
  const member = process.env.FLOW_MEMBER || memberByHandle(cfg, login);
  return { root, cfg, gh, me: { login, member } };
}

// ---------------------------------------------------------------- targets

function resolveTargets(env, tokens) {
  const { cfg, gh, me } = env;
  const found = new Map(); // number -> epic it came from (or null)
  const add = (issues, epic = null) => issues.forEach((i) => !found.has(i.number) && found.set(i.number, epic));
  const epicChildren = (n) => {
    const epic = gh.issue(n);
    if (!epic) fail(`epic #${n} not found`);
    const subs = gh.subIssues(n);
    const fromList = checklistRefs(epic.body).map((c) => gh.issue(c)).filter(Boolean);
    const all = new Map([...(subs ?? []), ...fromList].map((i) => [i.number, i]));
    return [...all.values()];
  };
  const owned = (memberKey, login) => {
    const list = [];
    if (memberKey) list.push(...gh.list({ label: `owner:${memberKey}` }));
    if (login) list.push(...gh.list({ assignee: login }));
    return list;
  };

  for (const t of tokens.length ? tokens : ['@me']) {
    let m;
    if ((m = t.match(/^epic[#:](\d+)$/i))) add(epicChildren(Number(m[1])), Number(m[1]));
    else if ((m = t.match(/^#?(\d+)$/)) || (m = t.match(/\/issues\/(\d+)/))) {
      const n = Number(m[1]);
      const issue = gh.issue(n);
      if (!issue) fail(`issue #${n} not found`);
      if (issue.labels.includes('epic')) add(epicChildren(n), n);
      else add([issue]);
    } else if (t === '@me') add(owned(me.member, me.login));
    else if ((m = t.match(/^@(.+)$/))) {
      const key = cfg.members[m[1]] ? m[1] : memberByHandle(cfg, m[1]);
      add(owned(key, key ? cfg.members[key].handle : m[1]));
    } else if ((m = t.match(/^owner:(.+)$/))) add(gh.list({ label: `owner:${m[1]}` }));
    else if ((m = t.match(/^label:(.+)$/))) add(gh.list({ label: m[1] }));
    else fail(`unknown target "${t}". Use #12, epic#40, @me, @name, owner:name or label:name`);
  }

  const ctx = { cfg, me: me.login, issue: (n) => gh.issue(n), prs: gh.prs() };
  return [...found].map(([n, epicFrom]) => {
    const it = enrich(gh.issue(n), ctx);
    return { ...it, epic: it.epic ?? epicFrom };
  });
}

function ownerOf(env) {
  const ctx = { cfg: env.cfg, me: env.me.login, issue: (n) => env.gh.issue(n), prs: env.gh.prs() };
  return (n) => {
    const i = env.gh.issue(n);
    return i ? enrich(i, ctx).owner : null;
  };
}

// ---------------------------------------------------------------- commands

function cmdResolve(env, { pos, flags }) {
  let items = resolveTargets(env, pos);
  if (flags.mine) items = items.filter((i) => !i.owner || i.owner === env.me.member);
  out(
    items.map(({ body, id, ...rest }) => ({
      ...rest,
      pr: rest.pr ? { number: rest.pr.number, url: rest.pr.url } : null,
    })),
  );
}

function cmdWaves(env, { pos, flags }) {
  const items = resolveTargets(env, pos);
  const plan = schedule(items, { cfg: env.cfg, me: env.me, mine: !!flags.mine, prs: env.gh.prs(), ownerOf: ownerOf(env) });
  if (flags['all-ready']) plan.waves = plan.waves.slice(0, 1);
  out({
    me: env.me,
    dependencyMode: env.cfg.dependencyMode,
    maxParallel: env.cfg.maxParallel,
    verify: env.cfg.verify,
    rules: env.cfg.rules,
    ...plan,
  });
}

const ORDER = ['ready', 'in-progress', 'in-review', 'blocked', 'done'];
const TITLES = { ready: 'Ready', 'in-progress': 'In progress', 'in-review': 'In review', blocked: 'Blocked', done: 'Done' };

function row(i) {
  const bits = [`#${i.number} ${i.title}`];
  if (i.owner) bits.push(`(${i.owner})`);
  if (i.pr) bits.push(`→ PR #${i.pr.number}`);
  if (i.status === 'blocked') bits.push(`→ waits on ${i.openDeps.map((d) => `#${d}`).join(', ')}`);
  if (i.status === 'in-progress' && i.assignees.length) bits.push(`→ ${i.assignees.join(', ')}`);
  return `- ${bits.join(' ')}`;
}

function cmdQueue(env, { pos }) {
  const items = resolveTargets(env, pos).filter((i) => !i.isEpic);
  const lines = [`**${env.me.member ?? env.me.login}**, ${pos.length ? pos.join(' ') : '@me'}: ${items.length} issue(s)`];
  for (const s of ORDER) {
    const group = items.filter((i) => i.status === s);
    if (!group.length) continue;
    if (s === 'done') {
      lines.push(`\n**Done:** ${group.length}`);
      continue;
    }
    lines.push(`\n**${TITLES[s]}** (${group.length})`, ...group.map(row));
  }
  const ready = items.filter((i) => i.status === 'ready');
  if (ready.length) lines.push(`\nNext: \`$flow-work ${ready.map((i) => `#${i.number}`).join(' ')}\``);
  const stale = items.filter((i) => i.status !== 'done' && STATUS_LABELS[i.status] && !i.labels.includes(STATUS_LABELS[i.status]));
  if (stale.length) lines.push(`\n_${stale.length} issue(s) have an out-of-date status label (fix with \`wf sync\`)._`);
  out(lines.join('\n'));
}

function cmdReport(env, { pos }) {
  const items = resolveTargets(env, pos).filter((i) => !i.isEpic);
  const groups = new Map();
  for (const i of items) {
    const k = i.epic ?? 0;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(i);
  }
  const lines = [];
  for (const [epic, list] of groups) {
    const done = list.filter((i) => i.status === 'done').length;
    const pct = Math.round((done / list.length) * 100);
    const bar = '█'.repeat(Math.round(pct / 10)) + '░'.repeat(10 - Math.round(pct / 10));
    const head = epic ? `### Epic #${epic} ${env.gh.issue(epic)?.title ?? ''}` : '### Other issues';
    lines.push(head, `${bar} ${done}/${list.length} done (${pct}%)`, '', '| Issue | Owner | Status | PR / waits on |', '|---|---|---|---|');
    for (const s of ORDER) {
      for (const i of list.filter((x) => x.status === s)) {
        const extra = i.pr ? `#${i.pr.number}` : i.openDeps.length ? i.openDeps.map((d) => `#${d}`).join(', ') : '';
        lines.push(`| #${i.number} ${i.title.replace(/\|/g, '/')} | ${i.owner ?? ''} | ${TITLES[i.status]} | ${extra} |`);
      }
    }
    const byOwner = {};
    for (const i of list) {
      const o = (byOwner[i.owner ?? 'unowned'] ??= { open: 0, done: 0, blocked: 0 });
      if (i.status === 'done') o.done++;
      else o.open++;
      if (i.status === 'blocked') o.blocked++;
    }
    lines.push('', Object.entries(byOwner).map(([o, c]) => `**${o}**: ${c.done} done, ${c.open} open${c.blocked ? ` (${c.blocked} blocked)` : ''}`).join(' · '), '');
  }
  out(lines.join('\n') || 'No issues.');
}

function setStatus(env, n, status, current) {
  const labels = current ?? env.gh.issue(n)?.labels ?? [];
  const want = STATUS_LABELS[status];
  const remove = Object.values(STATUS_LABELS).filter((l) => l !== want && labels.includes(l));
  const add = want && !labels.includes(want) ? [want] : [];
  env.gh.editLabels(n, { add, remove });
  return { add, remove };
}

function cmdSync(env, { pos, flags }) {
  const items = resolveTargets(env, pos).filter((i) => !i.isEpic && i.status !== 'done');
  const changes = [];
  for (const i of items) {
    const want = STATUS_LABELS[i.status];
    const wrong = Object.values(STATUS_LABELS).filter((l) => l !== want && i.labels.includes(l));
    if (i.labels.includes(want) && !wrong.length) continue;
    changes.push({ number: i.number, status: i.status, add: [want], remove: wrong });
    if (!flags['dry-run']) setStatus(env, i.number, i.status, i.labels);
  }
  out({ dryRun: !!flags['dry-run'], changes });
}

function wantedLabels(cfg) {
  const l = [
    { name: 'epic', color: '3e4b9e', description: 'A goal split into issues' },
    { name: 'task', color: 'c5def5', description: 'One area, one owner, one PR' },
    { name: STATUS_LABELS.ready, color: '0e8a16', description: 'Nothing blocks it' },
    { name: STATUS_LABELS['in-progress'], color: 'fbca04', description: 'Someone is on it' },
    { name: STATUS_LABELS['in-review'], color: '1d76db', description: 'Has a PR' },
    { name: STATUS_LABELS.blocked, color: 'b60205', description: 'Waits on another issue' },
  ];
  for (const k of Object.keys(cfg.members)) l.push({ name: `owner:${k}`, color: 'ededed', description: `Owned by ${k}` });
  return l;
}

function ensureLabels(env, dryRun) {
  const have = new Set(env.gh.labelNames());
  const missing = wantedLabels(env.cfg).filter((l) => !have.has(l.name));
  if (!dryRun) {
    for (const l of missing) env.gh.gh(['label', 'create', l.name, '-R', env.gh.repo, '--color', l.color, '--description', l.description]);
  }
  return missing.map((l) => l.name);
}

function cmdLabels(env, { flags }) {
  out({ dryRun: !!flags['dry-run'], created: ensureLabels(env, !!flags['dry-run']) });
}

function cmdCodeowners(env) {
  const lines = ['# Generated by flow from .agents/flow/workflow.json. Later lines win.'];
  for (const [, m] of Object.entries(env.cfg.members)) {
    for (const a of m.areas) lines.push(`/${a.replace(/\/\*\*$/, '/')} @${m.handle}`);
  }
  out(lines.join('\n'));
}

// ---------------------------------------------------------------- plans

function readJson(file) {
  if (!file) fail('missing plan file');
  return JSON.parse(readFileSync(file, 'utf8'));
}

function validatePlan(cfg, plan) {
  const errors = [];
  const warnings = [];
  const keys = new Set();
  for (const [idx, t] of (plan.issues ?? []).entries()) {
    const where = `issue ${t.key ?? idx}`;
    if (!t.key) errors.push(`${where}: needs a "key"`);
    if (keys.has(t.key)) errors.push(`${where}: duplicate key`);
    keys.add(t.key);
    if (!t.title) errors.push(`${where}: needs a "title"`);
    t.area = (t.area ?? []).map((a) => a.trim());
    if (!t.area.length) warnings.push(`${where}: no area, so it runs alone and cannot be scope-checked`);
    if (Object.keys(cfg.members).length) {
      if (t.owner && !cfg.members[t.owner]) errors.push(`${where}: owner "${t.owner}" is not in workflow.json`);
      const owners = ownersOfArea(cfg, t.area.map((a) => a));
      if (!t.owner && owners.length) t.owner = owners[0];
      if (t.owner && t.area.length && !owners.includes(t.owner))
        warnings.push(`${where}: area ${t.area.join(', ')} is not all inside ${t.owner}'s areas`);
    }
    if (!(t.acceptance ?? []).length) warnings.push(`${where}: no acceptance criteria`);
  }
  for (const t of plan.issues ?? []) {
    for (const d of t.dependsOn ?? []) {
      if (!String(d).startsWith('#') && !keys.has(d)) errors.push(`issue ${t.key}: depends on unknown key "${d}"`);
    }
  }
  // Order so every dependency is created first; a cycle is an error.
  const order = [];
  const state = {};
  const byKey = Object.fromEntries((plan.issues ?? []).map((t) => [t.key, t]));
  const visit = (k, path) => {
    if (state[k] === 2) return;
    if (state[k] === 1) {
      errors.push(`dependency cycle: ${[...path, k].join(' → ')}`);
      return;
    }
    state[k] = 1;
    for (const d of byKey[k]?.dependsOn ?? []) if (byKey[d]) visit(d, [...path, k]);
    state[k] = 2;
    order.push(byKey[k]);
  };
  for (const k of Object.keys(byKey)) visit(k, []);
  return { errors, warnings, order };
}

function createIssues(env, order, { epic, dryRun }) {
  const num = {};
  const created = [];
  let fake = 1;
  for (const t of order) {
    const dependsOn = (t.dependsOn ?? []).map((d) => (String(d).startsWith('#') ? Number(String(d).slice(1)) : num[d]));
    const body = issueBody({
      context: t.context ?? '',
      acceptance: t.acceptance ?? [],
      outOfScope: t.outOfScope ?? '',
      epic,
      area: t.area,
      dependsOn,
      verify: t.verify ?? env.cfg.verify,
    });
    const labels = ['task', dependsOn.length ? STATUS_LABELS.blocked : STATUS_LABELS.ready];
    if (t.owner) labels.push(`owner:${t.owner}`);
    if (dryRun) {
      num[t.key] = `new${fake++}`;
      created.push({ key: t.key, number: num[t.key], title: t.title, owner: t.owner ?? null, labels, dependsOn, body });
    } else {
      const { number, url } = env.gh.create({ title: t.title, body, labels });
      num[t.key] = number;
      created.push({ key: t.key, number, url, title: t.title, owner: t.owner ?? null, dependsOn });
    }
  }
  return created;
}

function linkToEpic(env, epic, created) {
  const unlinked = [];
  for (const c of created) if (!env.gh.addSubIssue(epic, c.number)) unlinked.push(c.number);
  const e = env.gh.issue(epic);
  const lines = created.map((c) => `- [ ] #${c.number}${c.owner ? ` (${c.owner})` : ''}`);
  env.gh.editBody(epic, upsertChecklist(e.body, lines));
  return unlinked;
}

function cmdCreatePlan(env, { pos, flags }) {
  const plan = readJson(pos[0]);
  const dryRun = !!flags['dry-run'];
  const { errors, warnings, order } = validatePlan(env.cfg, plan);
  if (errors.length) {
    out({ ok: false, errors, warnings });
    process.exit(1);
  }
  let epic = plan.epic?.number ?? null;
  let epicUrl = null;
  if (!dryRun) ensureLabels(env, false);
  if (!epic && plan.epic?.title) {
    if (dryRun) epic = 'newEpic';
    else ({ number: epic, url: epicUrl } = env.gh.create({ title: plan.epic.title, body: `${plan.epic.body ?? ''}\n`, labels: ['epic'] }));
  }
  const created = createIssues(env, order, { epic, dryRun });
  const unlinked = epic && !dryRun ? linkToEpic(env, epic, created) : [];
  out({ ok: true, dryRun, epic, epicUrl, created, warnings, unlinkedSubIssues: unlinked });
}

function cmdHandoff(env, { pos, flags }) {
  const from = Number(String(flags.from ?? '').replace('#', ''));
  if (!from) fail('handoff needs --from <issue>');
  const src = env.gh.issue(from);
  if (!src) fail(`issue #${from} not found`);
  const t = readJson(pos[0]);
  t.key = 'handoff';
  t.context = `${t.context ?? ''}\n\nNeeded by #${from} (${src.title}).`.trim();
  const { errors, warnings, order } = validatePlan(env.cfg, { issues: [t] });
  if (errors.length) {
    out({ ok: false, errors, warnings });
    process.exit(1);
  }
  const epic = parseMeta(src.body).epic;
  const dryRun = !!flags['dry-run'];
  if (!dryRun) ensureLabels(env, false);
  const [created] = createIssues(env, order, { epic, dryRun });
  if (!dryRun) {
    if (epic) linkToEpic(env, epic, [created]);
    env.gh.editBody(from, addDependsOn(src.body, [created.number]));
    setStatus(env, from, 'blocked', src.labels);
    env.gh.gh(['issue', 'comment', String(from), '-R', env.gh.repo, '--body', `Blocked on #${created.number}${created.owner ? ` (${created.owner})` : ''}: ${created.title}`]);
  }
  out({ ok: true, dryRun, from, epic, created, warnings });
}

// ---------------------------------------------------------------- issue state

function cmdClaim(env, { pos, flags }) {
  const n = Number(String(pos[0] ?? '').replace('#', ''));
  const issue = env.gh.issue(n);
  if (!issue) fail(`issue #${n} not found`);
  if (issue.state !== 'open') fail(`#${n} is closed`);
  const it = enrich(issue, { cfg: env.cfg, me: env.me.login, issue: (x) => env.gh.issue(x), prs: env.gh.prs() });
  if (it.owner && env.me.member && it.owner !== env.me.member && !flags.force)
    fail(`#${n} is owned by ${it.owner}, you are ${env.me.member}. Use --force only if they agreed.`);
  const others = issue.assignees.filter((a) => a.toLowerCase() !== env.me.login?.toLowerCase());
  if (others.length && !flags.force) fail(`#${n} is already assigned to ${others.join(', ')}`);
  if (!flags['dry-run']) {
    env.gh.gh(['issue', 'edit', String(n), '-R', env.gh.repo, '--add-assignee', '@me']);
    setStatus(env, n, 'in-progress', issue.labels);
  }
  out({
    number: n,
    title: issue.title,
    url: issue.url,
    owner: it.owner,
    area: it.area,
    dependsOn: it.dependsOn,
    openDeps: it.openDeps,
    verify: it.verify ?? env.cfg.verify,
    rules: env.cfg.rules,
    branch: branchName(env.cfg, { member: env.me.member ?? env.me.login, issue: n, title: issue.title }),
    base: flags.base ?? env.cfg.baseBranch,
  });
}

function cmdSetStatus(env, { pos }) {
  const n = Number(String(pos[0] ?? '').replace('#', ''));
  const s = pos[1];
  if (!STATUS_LABELS[s]) fail(`status must be one of ${Object.keys(STATUS_LABELS).join(', ')}`);
  out({ number: n, status: s, ...setStatus(env, n, s) });
}

function cmdBlock(env, { pos, flags }) {
  const n = Number(String(pos[0] ?? '').replace('#', ''));
  const on = String(flags.on ?? '').split(',').map((x) => Number(x.replace('#', ''))).filter(Boolean);
  if (!n || !on.length) fail('usage: block <n> --on <m>[,<m>]');
  const issue = env.gh.issue(n);
  env.gh.editBody(n, addDependsOn(issue.body, on));
  setStatus(env, n, 'blocked', issue.labels);
  out({ number: n, blockedOn: on });
}

function cmdCheckScope(env, { pos, flags }) {
  const branch = currentBranch(env.root);
  const parsed = parseBranch(env.cfg, branch);
  const n = Number(String(pos[0] ?? '').replace('#', '')) || parsed?.issue;
  let allowed = [];
  let source;
  if (n) {
    const issue = env.gh.issue(n);
    allowed = issue ? parseMeta(issue.body).area : [];
    source = `#${n} Area`;
  }
  if (!allowed.length) {
    const member = parsed?.member ?? env.me.member;
    allowed = env.cfg.members[member]?.areas ?? [];
    source = `${member}'s areas`;
  }
  if (!allowed.length) fail('nothing to check against: the issue has no Area and you have no areas in workflow.json');
  const files = changedFiles(env.root, flags.base ?? env.cfg.baseBranch);
  const outside = files.filter((f) => !matchesAny(f, [...allowed, ...env.cfg.shared]));
  out({
    ok: !outside.length,
    branch,
    checkedAgainst: source,
    allowed,
    changed: files.length,
    outside: outside.map((f) => ({ file: f, owner: ownerOfPath(env.cfg, f) })),
  });
  if (outside.length) process.exit(1);
}

// ---------------------------------------------------------------- main

const COMMANDS = {
  whoami: (env) => out({ ...env.me, repo: env.gh.repo, areas: env.cfg.members[env.me.member]?.areas ?? [], config: env.cfg.file }),
  resolve: cmdResolve,
  waves: cmdWaves,
  queue: cmdQueue,
  report: cmdReport,
  sync: cmdSync,
  labels: cmdLabels,
  codeowners: cmdCodeowners,
  'create-plan': cmdCreatePlan,
  handoff: cmdHandoff,
  claim: cmdClaim,
  'set-status': cmdSetStatus,
  block: cmdBlock,
  'check-scope': cmdCheckScope,
};

const [cmd, ...rest] = process.argv.slice(2);
if (!cmd || !COMMANDS[cmd]) {
  console.error(`usage: wf.mjs <${Object.keys(COMMANDS).join('|')}> …`);
  process.exit(cmd ? 1 : 0);
}
try {
  COMMANDS[cmd](setup(), parseArgs(rest));
} catch (e) {
  fail(e.stderr?.toString().trim() || e.message);
}
