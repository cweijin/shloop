// Shared logic for the flow plugin. Everything here is plain functions so it can be tested without GitHub.
// The only side effects are in GitHub (gh CLI) and the git helpers at the bottom.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

// ---------------------------------------------------------------- config

export const CONFIG_PATH = '.agents/flow/workflow.json';

export const DEFAULTS = {
  tracker: 'github',
  repo: null, // "owner/name"; null = the repo gh sees in the current folder
  rules: [], // docs every agent reads first (AGENTS.md, architecture…)
  verify: null, // command that must pass before a PR (e.g. "npm run verify")
  baseBranch: 'main',
  branch: '{member}/{issue}-{slug}',
  maxParallel: 3,
  dependencyMode: 'wait', // "wait": start an issue only when its dependencies are merged; "stack": branch off the dependency's PR
  shared: [], // globs anyone may edit
  members: {}, // { key: { handle, areas: [globs], gatekeeper?: [globs] } }
};

export const STATUS_LABELS = {
  ready: 'status:ready',
  'in-progress': 'status:in-progress',
  'in-review': 'status:in-review',
  blocked: 'status:blocked',
};

export function loadConfig(root) {
  const file = join(root, CONFIG_PATH);
  if (!existsSync(file)) {
    throw new Error(`No ${CONFIG_PATH} in ${root}. See .agents/flow/CONFIG.md to create one.`);
  }
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  const cfg = { ...DEFAULTS, ...raw, root, file };
  for (const [key, m] of Object.entries(cfg.members)) {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(key)) throw new Error(`Member key "${key}" must be kebab-case`);
    m.areas = (m.areas ?? []).map(normGlob);
    m.gatekeeper = (m.gatekeeper ?? []).map(normGlob);
  }
  cfg.shared = cfg.shared.map(normGlob);
  return cfg;
}

export function memberByHandle(cfg, login) {
  if (!login) return null;
  const hit = Object.entries(cfg.members).find(([, m]) => m.handle?.toLowerCase() === login.toLowerCase());
  return hit ? hit[0] : null;
}

// ---------------------------------------------------------------- globs

const WILD = /[*?[]/;

export function normGlob(g) {
  let s = String(g).trim().replace(/^`|`$/g, '').replace(/^\.\//, '').replace(/^\//, '');
  if (s.endsWith('/')) s += '**';
  return s;
}

export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') {
          i++;
          re += '(?:.*/)?';
        } else re += '.*';
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

/** A glob with no wildcard is a file or a folder: it matches itself and anything under it. */
export function matches(path, glob) {
  const g = normGlob(glob);
  if (!WILD.test(g)) return path === g || path.startsWith(`${g}/`);
  return globToRegExp(g).test(path);
}

export function matchesAny(path, globs) {
  return globs.some((g) => matches(path, g));
}

function staticPrefix(glob) {
  const g = normGlob(glob);
  const i = g.search(WILD);
  return i === -1 ? g : g.slice(0, i);
}

/** Could two globs match the same file? Conservative: a false "yes" only makes work run one after another. */
export function overlaps(a, b) {
  const pa = staticPrefix(a);
  const pb = staticPrefix(b);
  return pa.startsWith(pb) || pb.startsWith(pa);
}

/** Members whose areas overlap every glob of an issue's area. */
export function ownersOfArea(cfg, area) {
  if (!area.length) return [];
  return Object.entries(cfg.members)
    .filter(([, m]) => area.every((g) => m.areas.some((a) => overlaps(a, g))))
    .map(([k]) => k);
}

export function ownerOfPath(cfg, path) {
  const hit = Object.entries(cfg.members).find(([, m]) => matchesAny(path, m.areas));
  return hit ? hit[0] : null;
}

// ---------------------------------------------------------------- issue bodies

export function workflowSection(body = '') {
  const lines = body.split(/\r?\n/);
  const start = lines.findIndex((l) => /^#{2,3}\s*Workflow\s*$/i.test(l.trim()));
  if (start === -1) return body;
  let end = lines.findIndex((l, i) => i > start && /^#{1,3}\s/.test(l));
  if (end === -1) end = lines.length;
  return lines.slice(start + 1, end).join('\n');
}

function field(section, name) {
  const re = new RegExp(`^\\s*[-*]?\\s*\\**${name}\\**\\s*:\\s*(.*)$`, 'im');
  const m = section.match(re);
  return m ? m[1].trim() : null;
}

function refs(text) {
  if (!text) return [];
  const out = new Set();
  for (const m of text.matchAll(/(?:#|\/issues\/)(\d+)/g)) out.add(Number(m[1]));
  return [...out];
}

/** Reads the machine-readable "## Workflow" block of an issue. */
export function parseMeta(body = '') {
  const sec = workflowSection(body);
  const area = field(sec, 'Area');
  const verify = field(sec, 'Verify');
  return {
    epic: refs(field(sec, 'Epic'))[0] ?? null,
    area: area && !/^(none|-|n\/a)$/i.test(area) ? area.split(',').map(normGlob).filter(Boolean) : [],
    dependsOn: refs(field(sec, 'Depends-on')),
    verify: verify ? verify.replace(/^`|`$/g, '') : null,
  };
}

/** Child issues listed in an epic body as "- [ ] #12". */
export function checklistRefs(body = '') {
  const out = [];
  for (const m of body.matchAll(/^\s*[-*]\s*\[[ xX]\]\s*#(\d+)/gm)) out.push(Number(m[1]));
  return out;
}

export function issueBody({ context = '', acceptance = [], outOfScope = '', epic, area = [], dependsOn = [], verify }) {
  const parts = [];
  if (context.trim()) parts.push(context.trim());
  if (acceptance.length) parts.push(`## Acceptance\n${acceptance.map((a) => `- [ ] ${a}`).join('\n')}`);
  if (outOfScope.trim()) parts.push(`## Out of scope\n${outOfScope.trim()}`);
  const wf = [];
  if (epic) wf.push(`Epic: #${epic}`);
  wf.push(`Area: ${area.length ? area.join(', ') : 'none'}`);
  wf.push(`Depends-on: ${dependsOn.length ? dependsOn.map((n) => `#${n}`).join(', ') : 'none'}`);
  if (verify) wf.push(`Verify: ${verify}`);
  parts.push(`## Workflow\n${wf.join('\n')}`);
  return `${parts.join('\n\n')}\n`;
}

/** Adds dependencies to an issue body's Workflow block (keeps everything else). */
export function addDependsOn(body = '', nums = []) {
  const meta = parseMeta(body);
  const all = [...new Set([...meta.dependsOn, ...nums])];
  const line = `Depends-on: ${all.map((n) => `#${n}`).join(', ')}`;
  if (/^\s*[-*]?\s*\**Depends-on\**\s*:.*$/im.test(body)) {
    return body.replace(/^\s*[-*]?\s*\**Depends-on\**\s*:.*$/im, line);
  }
  if (/^#{2,3}\s*Workflow\s*$/im.test(body)) return body.replace(/^(#{2,3}\s*Workflow\s*)$/im, `$1\n${line}`);
  return `${body.trimEnd()}\n\n## Workflow\n${line}\n`;
}

const START = '<!-- flow:issues:start -->';
const END = '<!-- flow:issues:end -->';

export function upsertChecklist(body = '', lines = []) {
  const have = new Set(checklistRefs(body));
  const add = lines.filter((l) => !have.has(Number(l.match(/#(\d+)/)?.[1])));
  if (!add.length) return body;
  if (body.includes(START) && body.includes(END)) return body.replace(END, `${add.join('\n')}\n${END}`);
  return `${body.trimEnd()}\n\n## Issues\n${START}\n${add.join('\n')}\n${END}\n`;
}

export function slugify(title, max = 40) {
  const s = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s.slice(0, max).replace(/-+$/, '') || 'work';
}

export function branchName(cfg, { member, issue, title }) {
  return cfg.branch.replace('{member}', member).replace('{issue}', String(issue)).replace('{slug}', slugify(title));
}

export function parseBranch(cfg, branch) {
  const esc = cfg.branch.replace(/[.+^$()|[\]\\]/g, '\\$&');
  const re = esc
    .replace('{member}', '(?<member>[a-z0-9-]+)')
    .replace('{issue}', '(?<issue>\\d+)')
    .replace('{slug}', '.*');
  const m = branch?.match(new RegExp(`^${re}$`));
  return m ? { member: m.groups.member ?? null, issue: m.groups.issue ? Number(m.groups.issue) : null } : null;
}

// ---------------------------------------------------------------- status and scheduling

const CLOSING = (n) => new RegExp(`\\b(close[sd]?|fix(e[sd])?|resolve[sd]?)\\s+#${n}\\b`, 'i');

export function prForIssue(prs, n) {
  return prs.find((p) => CLOSING(n).test(p.body ?? '') || new RegExp(`(^|/)${n}(-|$)`).test(p.headRefName)) ?? null;
}

/**
 * ctx: { cfg, me (login), issue(n) -> normalized issue, prs: [open PRs] }
 * Returns the issue with meta, owner, status, pr, openDeps.
 */
export function enrich(issue, ctx) {
  const meta = parseMeta(issue.body);
  const ownerLabel = issue.labels.find((l) => l.startsWith('owner:'))?.slice(6) ?? null;
  const areaOwners = ownersOfArea(ctx.cfg, meta.area);
  const owner = ownerLabel ?? areaOwners[0] ?? null;
  const pr = issue.state === 'open' ? prForIssue(ctx.prs, issue.number) : null;
  const openDeps = meta.dependsOn.filter((d) => d !== issue.number && ctx.issue(d)?.state === 'open');
  let status;
  if (issue.state === 'closed') status = 'done';
  else if (pr) status = 'in-review';
  else if (openDeps.length) status = 'blocked';
  else if (issue.assignees.length || issue.labels.includes(STATUS_LABELS['in-progress'])) status = 'in-progress';
  else status = 'ready';
  const isEpic = issue.labels.includes('epic');
  return { ...issue, ...meta, owner, ownerAmbiguous: !ownerLabel && areaOwners.length > 1, isEpic, pr, openDeps, status };
}

function conflict(a, b) {
  if (!a.area.length || !b.area.length) return true;
  return a.area.some((x) => b.area.some((y) => overlaps(x, y)));
}

/**
 * Orders issues into waves (by Depends-on) and each wave into batches that may run at the same time
 * (no overlapping areas, at most maxParallel).
 * opts: { cfg, me: { login, member }, mine: boolean, prs, ownerOf?(n) }
 */
export function schedule(items, opts) {
  const { cfg, me } = opts;
  const skipped = [];
  const cand = new Map();
  for (const it of items) {
    if (it.isEpic) skipped.push({ number: it.number, title: it.title, reason: 'is an epic (its issues are targeted instead)' });
    else if (it.status === 'done') skipped.push({ number: it.number, title: it.title, reason: 'closed' });
    else if (it.status === 'in-review') skipped.push({ number: it.number, title: it.title, reason: `has PR #${it.pr.number}` });
    else if (it.status === 'in-progress' && !it.assignees.some((a) => a.toLowerCase() === me.login?.toLowerCase()))
      skipped.push({ number: it.number, title: it.title, reason: `in progress by ${it.assignees.join(', ') || 'someone'}` });
    else if (opts.mine && it.owner && it.owner !== me.member)
      skipped.push({ number: it.number, title: it.title, reason: `owned by ${it.owner}` });
    else cand.set(it.number, { ...it, resume: it.status === 'in-progress' });
  }

  const blocked = new Map();
  const stackOn = new Map();
  for (const it of cand.values()) {
    const external = it.openDeps.filter((d) => !cand.has(d));
    if (!external.length) continue;
    if (cfg.dependencyMode === 'stack' && external.length === 1) {
      const pr = prForIssue(opts.prs, external[0]);
      const inSet = it.openDeps.filter((d) => cand.has(d));
      if (pr && !inSet.length) {
        stackOn.set(it.number, { issue: external[0], branch: pr.headRefName, pr: pr.number });
        continue;
      }
    }
    const who = (d) => opts.ownerOf?.(d);
    blocked.set(it.number, `waits on ${external.map((d) => `#${d}${who(d) ? ` (${who(d)})` : ''}`).join(', ')}`);
  }
  // A blocked dependency blocks everything after it.
  let changed = true;
  while (changed) {
    changed = false;
    for (const it of cand.values()) {
      if (blocked.has(it.number)) continue;
      const b = it.openDeps.find((d) => blocked.has(d));
      if (b) {
        blocked.set(it.number, `waits on #${b}, which is blocked`);
        changed = true;
      }
    }
  }

  const left = new Map([...cand].filter(([n]) => !blocked.has(n)));
  const placed = new Set();
  const waves = [];
  while (left.size) {
    const ready = [...left.values()].filter((it) => it.openDeps.every((d) => !cand.has(d) || placed.has(d)));
    if (!ready.length) {
      for (const it of left.values()) blocked.set(it.number, 'dependency cycle');
      break;
    }
    const n = waves.length + 1;
    const rows = ready.map((it) => {
      const parentsInSet = it.openDeps.filter((d) => cand.has(d));
      const member = it.owner ?? me.member ?? me.login ?? 'me';
      const row = {
        number: it.number,
        title: it.title,
        url: it.url,
        owner: it.owner,
        area: it.area,
        verify: it.verify ?? cfg.verify,
        resume: it.resume,
        branch: branchName(cfg, { member, issue: it.number, title: it.title }),
        base: cfg.baseBranch,
        after: parentsInSet,
      };
      const ext = stackOn.get(it.number);
      if (ext) row.base = ext.branch;
      if (parentsInSet.length && cfg.dependencyMode === 'stack' && parentsInSet.length === 1) {
        row.base = `(branch of #${parentsInSet[0]})`;
      }
      if (!it.area.length) row.warning = 'no Area: runs alone and cannot be scope-checked';
      return row;
    });
    const batches = [];
    for (const r of rows) {
      const b = batches.find((x) => x.length < cfg.maxParallel && x.every((o) => !conflict(o, r)));
      if (b) b.push(r);
      else batches.push([r]);
    }
    const needsMerge = cfg.dependencyMode === 'wait' && rows.some((r) => r.after.length);
    waves.push({ wave: n, startsAfterMerge: needsMerge, batches });
    for (const r of ready) {
      placed.add(r.number);
      left.delete(r.number);
    }
  }

  return {
    waves,
    blocked: [...blocked].map(([number, reason]) => ({ number, title: cand.get(number)?.title, reason })),
    skipped,
  };
}

// ---------------------------------------------------------------- shell, git, GitHub

export function sh(cmd, args, opts = {}) {
  return execFileSync(cmd, args, {
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
    ...opts,
  }).trim();
}

export function tryRun(cmd, args, opts) {
  try {
    return sh(cmd, args, opts);
  } catch {
    return null;
  }
}

export function repoRoot(from = process.cwd()) {
  let dir = from;
  while (dir && !existsSync(dir)) dir = dirname(dir);
  return tryRun('git', ['rev-parse', '--show-toplevel'], { cwd: dir });
}

export function currentBranch(root) {
  return tryRun('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root });
}

export function changedFiles(root, base) {
  const remoteBase = tryRun('git', ['rev-parse', '--verify', '--quiet', `origin/${base}`], { cwd: root }) ? `origin/${base}` : base;
  const mb = tryRun('git', ['merge-base', 'HEAD', remoteBase], { cwd: root }) ?? remoteBase;
  const lists = [
    tryRun('git', ['diff', '--name-only', `${mb}...HEAD`], { cwd: root }),
    tryRun('git', ['diff', '--name-only', 'HEAD'], { cwd: root }),
    tryRun('git', ['ls-files', '--others', '--exclude-standard'], { cwd: root }),
  ];
  return [...new Set(lists.flatMap((l) => (l ? l.split('\n') : [])).filter(Boolean))];
}

function normalizeIssue(raw) {
  return {
    number: raw.number,
    id: typeof raw.id === 'number' ? raw.id : null,
    title: raw.title,
    url: raw.url ?? raw.html_url,
    state: String(raw.state).toLowerCase(),
    labels: (raw.labels ?? []).map((l) => (typeof l === 'string' ? l : l.name)),
    assignees: (raw.assignees ?? []).map((a) => a.login),
    body: raw.body ?? '',
  };
}

const FIELDS = 'number,title,state,labels,assignees,body,url';

export class GitHub {
  constructor(cfg, cwd = cfg.root) {
    this.cwd = cwd;
    this.repo = cfg.repo ?? sh('gh', ['repo', 'view', '--json', 'nameWithOwner', '-q', '.nameWithOwner'], { cwd });
    this.cache = new Map();
    this._prs = null;
    this._login = undefined;
  }

  gh(args, opts = {}) {
    return sh('gh', args, { cwd: this.cwd, ...opts });
  }

  json(args) {
    const out = this.gh(args);
    return out ? JSON.parse(out) : null;
  }

  login() {
    if (this._login === undefined) this._login = tryRun('gh', ['api', 'user', '--jq', '.login'], { cwd: this.cwd });
    return this._login;
  }

  put(issue) {
    this.cache.set(issue.number, issue);
    return issue;
  }

  issue(n) {
    if (this.cache.has(n)) return this.cache.get(n);
    try {
      return this.put(normalizeIssue(this.json(['issue', 'view', String(n), '-R', this.repo, '--json', FIELDS])));
    } catch {
      this.cache.set(n, null);
      return null;
    }
  }

  list({ label, assignee, state = 'open' } = {}) {
    const args = ['issue', 'list', '-R', this.repo, '--state', state, '--limit', '500', '--json', FIELDS];
    if (label) args.push('--label', label);
    if (assignee) args.push('--assignee', assignee);
    return this.json(args).map((r) => this.put(normalizeIssue(r)));
  }

  subIssues(n) {
    try {
      const pages = this.json(['api', `repos/${this.repo}/issues/${n}/sub_issues?per_page=100`, '--paginate', '--slurp']);
      return pages.flat().map((r) => this.put(normalizeIssue(r)));
    } catch {
      return null;
    }
  }

  databaseId(n) {
    return Number(this.gh(['api', `repos/${this.repo}/issues/${n}`, '--jq', '.id']));
  }

  addSubIssue(epic, n) {
    try {
      this.gh(['api', '-X', 'POST', `repos/${this.repo}/issues/${epic}/sub_issues`, '-F', `sub_issue_id=${this.databaseId(n)}`]);
      return true;
    } catch {
      return false;
    }
  }

  prs() {
    if (!this._prs) {
      this._prs = this.json(['pr', 'list', '-R', this.repo, '--state', 'open', '--limit', '300', '--json', 'number,url,title,headRefName,body,isDraft']);
    }
    return this._prs;
  }

  create({ title, body, labels = [] }) {
    const args = ['issue', 'create', '-R', this.repo, '--title', title, '--body-file', '-'];
    for (const l of labels) args.push('--label', l);
    const url = this.gh(args, { input: body });
    const n = Number(url.match(/\/issues\/(\d+)/)?.[1]);
    this.cache.delete(n);
    return { number: n, url };
  }

  editBody(n, body) {
    this.gh(['issue', 'edit', String(n), '-R', this.repo, '--body-file', '-'], { input: body });
    this.cache.delete(n);
  }

  editLabels(n, { add = [], remove = [] }) {
    const args = ['issue', 'edit', String(n), '-R', this.repo];
    for (const l of add) args.push('--add-label', l);
    for (const l of remove) args.push('--remove-label', l);
    if (add.length || remove.length) this.gh(args);
    this.cache.delete(n);
  }

  labelNames() {
    return this.json(['label', 'list', '-R', this.repo, '--limit', '500', '--json', 'name']).map((l) => l.name);
  }
}
