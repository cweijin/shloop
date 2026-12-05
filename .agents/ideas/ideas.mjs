#!/usr/bin/env node
// `ideas`: read and grow the idea tree (ideas/*.md) from the command line, for humans and agents.
// Zero dependencies: Node >= 22 only. Ported from the CS4246 G13 idea tree (Python `collab.ideas`).
//
//   npm run ideas -- brief                     what is active, untested, new (start of session)
//   npm run ideas -- tree [ID]                 the tree, with status markers
//   npm run ideas -- list --status proposed    filter; add --json for machine-readable output
//   npm run ideas -- show ID                   one node, its children, links and run results
//   npm run ideas -- new hypothesis "Plain label" --summary "One plain sentence." --parent ID \
//                        [--owner NAME --rq RQ1 --component agent]
//   npm run ideas -- set ID status=active owner=jing-min
//   npm run ideas -- link ID contradicts OTHER_ID [--note "why"]
//   npm run ideas -- finding ID "Threshold 3 found 9/10 confusions vs 6/10 at 5 -> results/ID/"
//   npm run ideas -- check                     validate everything
//   npm run ideas -- inbox | adopt NUMBER      ideas proposed through the GitHub form
//   npm run ideas -- build [--open]            build the interactive map into state/idea-map/
//
// `node .agents/ideas/ideas.mjs <command>` does the same without npm's banner.

import { execFileSync } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = findRepoRoot();

/** The repo you run it from when that repo has an ideas/ folder; otherwise the repo this script sits in. */
function findRepoRoot() {
  try {
    const top = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (top && existsSync(join(top, 'ideas'))) return top;
  } catch {
    // not in a git repo
  }
  return resolve(HERE, '..', '..');
}

export const IDEAS_DIR = join(REPO_ROOT, 'ideas');
const RESULTS_DIR = join(REPO_ROOT, 'results');
const MAP_TEMPLATE = join(HERE, 'map.html');
const PLACEHOLDER = '/*__IDEA_DATA__*/null';

// ---------- schema (keep in sync with ideas/README.md) ----------

export const KINDS = ['question', 'hypothesis', 'idea', 'experiment', 'finding'];
export const STATUSES = ['proposed', 'active', 'tested', 'adopted', 'parked', 'dropped'];
export const VERDICTS = ['supported', 'refuted', 'mixed', 'inconclusive'];
export const RELS = ['tests', 'supports', 'contradicts', 'builds-on', 'supersedes', 'blocked-by', 'related'];
// The server modules, the dashboard, the dataset, plus cross-cutting buckets.
export const COMPONENTS = [
  'agent', 'abtest', 'analytics', 'store', 'tracking', 'contracts', 'common', 'web', 'data', 'demo', 'infra',
];
export const RQS = ['RQ1', 'RQ2', 'RQ3', 'RQ4'];
export const PRIORITIES = ['high', 'medium', 'low'];
export const TITLE_MAX = 60; // titles are plain-language labels shown on the map
export const SUMMARY_MAX = 280;
export const TEAM = loadTeam();

const FIELD_ORDER = [
  'id', 'title', 'summary', 'kind', 'status', 'verdict', 'parent', 'rq', 'owner', 'component', 'priority',
  'links', 'tags', 'code', 'results', 'issue', 'created', 'updated',
];
const LIST_FIELDS = ['rq', 'tags', 'code', 'results'];
const ALWAYS_KEEP = ['id', 'title', 'kind', 'status', 'parent', 'created', 'updated'];

export const BODY_TEMPLATES = {
  question: '## Question\n\n\n## Why it matters\n\n\n## Notes\n',
  hypothesis:
    '## Claim\n\nOne falsifiable sentence.\n\n## Why we think so\n\n\n' +
    '## Test\n\nWhat result would support it, and what would kill it.\n\n## Findings\n',
  idea: '## Idea\n\n\n## Why\n\n\n## How we could try it\n\n\n## Findings\n',
  experiment:
    '## Setup\n\nWhat changes, what it is compared against, how many runs or shoppers. ' +
    'Link the script or config.\n\n## Success criterion\n\n\n## Findings\n',
  finding: '## Result\n\nThe numbers, with links to results/ files.\n\n## Interpretation\n\n\n## Caveats\n',
};

const ID_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'; // no 0/o, 1/l/i
const ID_RE = /^[a-z][a-z0-9-]{1,40}$/;
const MARK = { proposed: '·', active: '▶', tested: '✓', adopted: '★', parked: '‖', dropped: '✗' };

/** Team handles come from .agents/flow/workflow.json (the flow config), so there is one list to maintain. */
function loadTeam() {
  try {
    const cfg = JSON.parse(readFileSync(join(REPO_ROOT, '.agents', 'flow', 'workflow.json'), 'utf8'));
    const members = Object.keys(cfg.members ?? {});
    if (members.length) return members;
  } catch {
    // fall through
  }
  return [];
}

const displayName = (handle) => handle.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');

// ---------- a tiny YAML subset: exactly what node frontmatter uses ----------
// Top level: `key: value` lines, plus block lists (`key:` then `  - item`). Values: plain or quoted scalars,
// flow lists `[a, b]` and flow maps `{rel: tests, to: k7m2}`. Strings we write that need quoting use JSON
// double quotes, which are valid YAML.

const RESERVED = /^(?:null|~|true|false|yes|no|on|off|y|n)$/i;
const NUMERIC = /^[-+]?(?:\d[\d_]*(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i;

function dumpScalar(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  const s = String(value);
  const plain =
    s.length > 0 &&
    /^[A-Za-z0-9_./][^,[\]{}#&*!|>'"%@`\n\r\t]*$/.test(s) &&
    !/[\s:]$/.test(s) &&
    !s.includes(': ') &&
    !s.includes(' #') &&
    !RESERVED.test(s) &&
    !NUMERIC.test(s) &&
    !/^\d{4}-\d\d-\d\d/.test(s);
  return plain ? s : JSON.stringify(s);
}

export function dumpFlow(value) {
  if (Array.isArray(value)) return `[${value.map(dumpFlow).join(', ')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value).map(([k, v]) => `${k}: ${dumpFlow(v)}`).join(', ')}}`;
  }
  return dumpScalar(value);
}

function resolvePlain(text) {
  const s = text.trim();
  if (s === '' || /^(?:null|~)$/i.test(s)) return null;
  if (/^true$/i.test(s)) return true;
  if (/^false$/i.test(s)) return false;
  if (/^[-+]?\d+$/.test(s)) return Number(s);
  if (/^[-+]?(?:\d+\.\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(s)) return Number(s);
  return s;
}

/** Parse one YAML value starting at `src[i]`; returns [value, nextIndex]. `inFlow` stops plain scalars at , ] }. */
function parseValue(src, i, inFlow, isKey = false) {
  while (src[i] === ' ') i++;
  const c = src[i];
  if (c === '[') {
    const out = [];
    i++;
    for (;;) {
      while (src[i] === ' ') i++;
      if (src[i] === ']') return [out, i + 1];
      if (i >= src.length) throw new Error('unclosed [');
      const [v, j] = parseValue(src, i, true);
      out.push(v);
      i = j;
      while (src[i] === ' ') i++;
      if (src[i] === ',') i++;
      else if (src[i] !== ']') throw new Error(`expected , or ] at "${src.slice(i, i + 10)}"`);
    }
  }
  if (c === '{') {
    const out = {};
    i++;
    for (;;) {
      while (src[i] === ' ') i++;
      if (src[i] === '}') return [out, i + 1];
      if (i >= src.length) throw new Error('unclosed {');
      const [k, j] = parseValue(src, i, true, true);
      i = j;
      while (src[i] === ' ') i++;
      if (src[i] !== ':') throw new Error(`expected : after key ${k}`);
      const [v, m] = parseValue(src, i + 1, true);
      out[String(k)] = v;
      i = m;
      while (src[i] === ' ') i++;
      if (src[i] === ',') i++;
      else if (src[i] !== '}') throw new Error(`expected , or } at "${src.slice(i, i + 10)}"`);
    }
  }
  if (c === '"') {
    let j = i + 1;
    while (j < src.length && src[j] !== '"') j += src[j] === '\\' ? 2 : 1;
    if (j >= src.length) throw new Error('unclosed "');
    return [JSON.parse(src.slice(i, j + 1)), j + 1];
  }
  if (c === "'") {
    let j = i + 1;
    let out = '';
    for (;;) {
      if (j >= src.length) throw new Error("unclosed '");
      if (src[j] === "'") {
        if (src[j + 1] === "'") {
          out += "'";
          j += 2;
          continue;
        }
        return [out, j + 1];
      }
      out += src[j++];
    }
  }
  let j = i;
  for (; j < src.length; j++) {
    const ch = src[j];
    if (inFlow && (ch === ',' || ch === ']' || ch === '}')) break;
    if (isKey && ch === ':' && (src[j + 1] === ' ' || src[j + 1] === undefined || ',}'.includes(src[j + 1]))) break;
    if (ch === '#' && src[j - 1] === ' ') break;
  }
  return [resolvePlain(src.slice(i, j)), j];
}

function parseInline(text) {
  const [value, end] = parseValue(text, 0, false);
  const rest = text.slice(end).trim();
  if (rest && !rest.startsWith('#')) throw new Error(`unexpected text after value: "${rest}"`);
  return value;
}

export function parseFrontmatter(text) {
  const data = {};
  const lines = text.split('\n');
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n];
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const m = line.match(/^([A-Za-z_][\w-]*):(?:\s+(.*))?$/);
    if (!m) throw new Error(`cannot read frontmatter line ${n + 1}: "${line}"`);
    const [, key, rest] = m;
    if (rest !== undefined && rest.trim() !== '') {
      // A long value may wrap onto indented continuation lines; YAML folds them with single spaces.
      let value = rest.trim();
      while (n + 1 < lines.length && /^\s+\S/.test(lines[n + 1]) && !/^\s*-(?:\s|$)/.test(lines[n + 1])) {
        value += ` ${lines[++n].trim()}`;
      }
      data[key] = parseInline(value);
      continue;
    }
    const items = [];
    while (n + 1 < lines.length && /^\s*-(?:\s|$)/.test(lines[n + 1])) {
      n++;
      items.push(parseInline(lines[n].replace(/^\s*-\s?/, '')));
    }
    data[key] = items.length ? items : null;
  }
  return data;
}

// ---------- nodes ----------

const asList = (v) => (v === null || v === undefined ? [] : Array.isArray(v) ? v : [v]);
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const rel = (p) => {
  const r = relative(REPO_ROOT, p);
  return r.startsWith('..') ? p : r;
};
export function slugify(text, maxLen = 48) {
  const slug = text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return slug.slice(0, maxLen).replace(/-+$/, '') || 'untitled';
}
export function newId(existing) {
  for (;;) {
    let id = ID_ALPHABET[randomInt(23)];
    for (let k = 0; k < 3; k++) id += ID_ALPHABET[randomInt(ID_ALPHABET.length)];
    if (!existing.has(id) && !['true', 'null', 'none'].includes(id)) return id;
  }
}

export function makeNode(fields) {
  return {
    id: '', title: '', kind: '', summary: '', status: 'proposed', verdict: null, parent: null, rq: [], owner: null,
    component: null, priority: null, links: [], tags: [], code: [], results: [], issue: null, created: '',
    updated: '', body: '', path: null, ...fields,
  };
}

export function frontmatter(node) {
  const out = {};
  for (const key of FIELD_ORDER) {
    const v = node[key];
    const empty = v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);
    if (ALWAYS_KEEP.includes(key) || !empty) out[key] = v ?? null;
  }
  return out;
}

export function nodeToText(node) {
  const lines = ['---'];
  for (const [key, value] of Object.entries(frontmatter(node))) {
    if (key === 'links' && value.length) {
      lines.push('links:', ...value.map((link) => `  - ${dumpFlow(link)}`));
    } else if (key === 'created' || key === 'updated') {
      lines.push(`${key}: ${value}`);
    } else {
      lines.push(`${key}: ${dumpFlow(value)}`);
    }
  }
  lines.push('---');
  return `${lines.join('\n')}\n\n${node.body.trim()}\n`;
}

export function saveNode(node, ideasDir = IDEAS_DIR) {
  if (!node.path) {
    let slug = slugify(node.title);
    if (slug.startsWith(`${node.id}-`)) slug = slug.slice(node.id.length + 1);
    node.path = join(ideasDir, `${node.id}-${slug}.md`);
  }
  writeFileSync(node.path, nodeToText(node));
  return node.path;
}

export function nodeToJson(node) {
  return { ...frontmatter(node), body: node.body, path: node.path ? rel(node.path) : null };
}

export function parseNode(text, path) {
  const name = path.split('/').pop();
  const m = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) throw new Error(`${name}: missing YAML frontmatter (--- ... ---)`);
  let data;
  try {
    data = parseFrontmatter(m[1]);
  } catch (err) {
    throw new Error(`${name}: ${err.message}`);
  }
  const unknown = Object.keys(data).filter((k) => !FIELD_ORDER.includes(k));
  if (unknown.length) throw new Error(`${name}: unknown field(s) ${JSON.stringify(unknown.sort())}`);
  for (const key of ['id', 'parent', 'owner', 'created', 'updated', 'title', 'summary', 'kind', 'status']) {
    if (data[key] !== null && data[key] !== undefined) data[key] = String(data[key]);
  }
  for (const key of LIST_FIELDS) data[key] = asList(data[key]).map(String);
  data.links = asList(data.links).map((link) => {
    if (!link || typeof link !== 'object' || Array.isArray(link)) throw new Error(`${name}: a link must be {rel, to}`);
    return Object.fromEntries(Object.entries(link).map(([k, v]) => [k, String(v)]));
  });
  if (data.issue !== null && data.issue !== undefined && typeof data.issue !== 'number') {
    throw new Error(`${name}: issue must be a number`);
  }
  if (!data.id || !data.title || !data.kind) throw new Error(`${name}: id, title and kind are required`);
  return makeNode({ ...data, summary: data.summary ?? '', status: data.status ?? 'proposed', body: m[2].trim(), path });
}

/** All nodes by id, plus parse errors (which `ideas check` reports). */
export function loadNodes(ideasDir = IDEAS_DIR) {
  const nodes = new Map();
  const errors = [];
  if (!existsSync(ideasDir)) return { nodes, errors };
  for (const file of readdirSync(ideasDir).filter((f) => f.endsWith('.md')).sort()) {
    if (file.toUpperCase() === 'README.MD' || file.startsWith('_')) continue;
    const path = join(ideasDir, file);
    let node;
    try {
      node = parseNode(readFileSync(path, 'utf8'), path);
    } catch (err) {
      errors.push(err.message);
      continue;
    }
    if (nodes.has(node.id)) {
      errors.push(`duplicate id '${node.id}': ${nodes.get(node.id).path.split('/').pop()} and ${file}`);
      continue;
    }
    nodes.set(node.id, node);
  }
  return { nodes, errors };
}

const isDate = (v) => /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

export function validate(nodes, team = TEAM) {
  const errors = [];
  for (const node of nodes.values()) {
    const where = node.path ? node.path.split('/').pop() : node.id;
    const bad = (msg) => errors.push(`${where}: ${msg}`);
    const oneOf = (name, value, allowed) => {
      if (!allowed.includes(value)) bad(`${name} '${value}' is not one of ${allowed.join(', ')}`);
    };
    if (!ID_RE.test(node.id)) bad(`id '${node.id}' must be lowercase letters/digits/dashes, starting with a letter`);
    if (node.path) {
      const stem = where.replace(/\.md$/, '');
      if (!(stem === node.id || stem.startsWith(`${node.id}-`))) bad(`filename must start with the id: ${node.id}-<slug>.md`);
    }
    if (!node.title.trim()) bad('title is empty');
    else if (node.title.length > TITLE_MAX) {
      bad(
        `title is ${node.title.length} characters; keep it a plain-language label of at most ${TITLE_MAX} ` +
          '(put the technical wording in the body)',
      );
    }
    if (node.summary.length > SUMMARY_MAX) bad(`summary is ${node.summary.length} characters; keep it to one sentence`);
    oneOf('kind', node.kind, KINDS);
    oneOf('status', node.status, STATUSES);
    if (node.verdict !== null) oneOf('verdict', node.verdict, VERDICTS);
    if (node.component !== null) oneOf('component', node.component, COMPONENTS);
    if (node.priority !== null) oneOf('priority', node.priority, PRIORITIES);
    if (node.owner !== null && team.length) oneOf('owner', node.owner, team);
    for (const rq of node.rq) oneOf('rq', rq, RQS);
    if (node.status === 'active' && !node.owner) bad("status 'active' needs an owner (who is working on it?)");
    if (node.parent !== null && !nodes.has(node.parent)) bad(`parent '${node.parent}' does not exist`);
    if (node.parent === null && node.kind !== 'question') bad('only questions can be roots; set a parent');
    for (const link of node.links) {
      const keys = Object.keys(link);
      if (keys.some((k) => !['rel', 'to', 'note'].includes(k)) || !link.rel || !link.to) {
        bad(`link ${JSON.stringify(link)} must have rel, to and optionally note`);
        continue;
      }
      oneOf('link rel', link.rel, RELS);
      if (!nodes.has(link.to)) bad(`link target '${link.to}' does not exist`);
      if (link.to === node.id) bad('links to itself');
    }
    for (const field of ['created', 'updated']) {
      if (!isDate(node[field])) bad(`${field} '${node[field]}' is not a YYYY-MM-DD date`);
    }
  }
  for (const start of nodes.keys()) {
    const seen = new Set();
    let current = start;
    while (current !== null && nodes.has(current)) {
      if (seen.has(current)) {
        errors.push(`parent cycle through '${start}'`);
        break;
      }
      seen.add(current);
      current = nodes.get(current).parent;
    }
  }
  return errors;
}

export const childrenOf = (nodes, id) => [...nodes.values()].filter((n) => n.parent === id);
export const inboundLinks = (nodes, id) =>
  [...nodes.values()].flatMap((n) => n.links.filter((l) => l.to === id).map((l) => [n, l]));

/** Run summaries (results/<idea>/*.json with run_id, seed, metrics...), grouped by idea id. */
export function loadResults(resultsDir = RESULTS_DIR) {
  const byIdea = {};
  if (!existsSync(resultsDir)) return byIdea;
  for (const dir of readdirSync(resultsDir, { withFileTypes: true }).filter((d) => d.isDirectory())) {
    for (const file of readdirSync(join(resultsDir, dir.name)).filter((f) => f.endsWith('.json')).sort()) {
      const path = join(resultsDir, dir.name, file);
      let record;
      try {
        record = JSON.parse(readFileSync(path, 'utf8'));
      } catch {
        continue;
      }
      if (!record || typeof record !== 'object' || Array.isArray(record)) continue;
      const idea = record.idea || dir.name;
      record.path = rel(path);
      (byIdea[idea] ??= []).push(record);
    }
  }
  return byIdea;
}

// ---------- GitHub inbox: issues opened with the "Propose an idea" form (label `idea`) ----------

const FORM_FIELDS = {
  Kind: 'kind',
  'Parent node ID': 'parent',
  'Research question': 'rq',
  'What and why': 'body',
  'How could we test it?': 'test',
  'Links to other nodes': 'links',
};
const ISSUE_JSON = 'number,title,body,author,createdAt,url';

function run(cmd, args, timeout = 20_000) {
  return execFileSync(cmd, args, { cwd: REPO_ROOT, encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'ignore'] });
}

export function repoSlug() {
  if (process.env.GITHUB_REPOSITORY) return process.env.GITHUB_REPOSITORY;
  try {
    const url = run('git', ['remote', 'get-url', 'origin'], 5000).trim();
    return url.match(/github\.com[:/](.+?)(?:\.git)?$/)?.[1] ?? null;
  } catch {
    return null;
  }
}

export function parseForm(body) {
  const result = {};
  for (const block of body.split(/^### /m).slice(1)) {
    const nl = block.indexOf('\n');
    const label = (nl < 0 ? block : block.slice(0, nl)).trim();
    const value = (nl < 0 ? '' : block.slice(nl + 1)).trim();
    const key = FORM_FIELDS[label];
    if (key && value && value !== '_No response_') result[key] = value;
  }
  return result;
}

export function parseIssue(issue) {
  const fields = parseForm(issue.body || '');
  const kind = (fields.kind || 'idea').trim().toLowerCase();
  const rq = (fields.rq || '').match(/RQ\d/g)?.filter((r) => RQS.includes(r)) ?? [];
  const links = [...(fields.links || '').matchAll(/([a-z-]+)\s+([a-z][a-z0-9-]+)/g)].map(([, r, to]) => ({ rel: r, to }));
  return {
    number: issue.number,
    url: issue.url,
    title: issue.title.replace(/^\[idea\]\s*/i, '').trim(),
    author: issue.author?.login ?? null,
    created: (issue.createdAt || '').slice(0, 10),
    kind: KINDS.includes(kind) ? kind : 'idea',
    parent: (fields.parent || '').trim() || null,
    rq,
    links,
    body: fields.body || '',
    test: fields.test || '',
  };
}

/** Open idea issues, parsed. null if gh is unavailable or not authenticated. */
function fetchInbox() {
  try {
    const out = run('gh', ['issue', 'list', '--label', 'idea', '--state', 'open', '--limit', '200', '--json', ISSUE_JSON]);
    return JSON.parse(out).map(parseIssue);
  } catch {
    return null;
  }
}

const fetchIssue = (number) => parseIssue(JSON.parse(run('gh', ['issue', 'view', String(number), '--json', ISSUE_JSON])));

// ---------- the interactive map ----------

export function buildSite(outDir, includeIssues = false) {
  const { nodes, errors } = loadNodes();
  const results = loadResults();
  let sha = null;
  try {
    sha = run('git', ['rev-parse', '--short', 'HEAD'], 5000).trim() || null;
  } catch {
    // not a git checkout
  }
  const keep = ['run_id', 'seed', 'git_sha', 'git_dirty', 'finished', 'user', 'path', 'metrics'];
  const d = new Date();
  const data = {
    generated: new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16),
    sha,
    repo: repoSlug(),
    nodes: [...nodes.values()].map((n) => ({
      ...nodeToJson(n),
      runs: (results[n.id] ?? []).map((r) => Object.fromEntries(keep.map((k) => [k, r[k] ?? null]))),
    })),
    inbox: (includeIssues ? fetchInbox() : null) ?? [],
    errors,
    schema: {
      kinds: KINDS, statuses: STATUSES, verdicts: VERDICTS, rels: RELS, components: COMPONENTS, rqs: RQS,
      team: TEAM, names: Object.fromEntries(TEAM.map((h) => [h, displayName(h)])),
    },
  };
  const html = readFileSync(MAP_TEMPLATE, 'utf8');
  if (!html.includes(PLACEHOLDER)) throw new Error(`map.html has no ${PLACEHOLDER} placeholder for the data`);
  const payload = JSON.stringify(data).replaceAll('</', '<\\/');
  mkdirSync(outDir, { recursive: true });
  const out = join(outDir, 'index.html');
  writeFileSync(out, html.replace(PLACEHOLDER, () => payload));
  writeFileSync(join(outDir, 'ideas.json'), JSON.stringify(data, null, 2));
  return out;
}

// ---------- command line ----------

class UsageError extends Error {}
const fail = (msg) => {
  throw new UsageError(msg);
};
const csv = (v) => (v || '').split(',').map((s) => s.trim()).filter(Boolean);

/** Minimal argv parser: positionals plus --flag value / --flag=value / boolean flags. */
function parseArgs(argv, booleans = []) {
  const pos = [];
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split(/=(.*)/s);
      if (v !== undefined) opts[k] = v;
      else if (booleans.includes(k)) opts[k] = true;
      else if (i + 1 < argv.length) opts[k] = argv[++i];
      else fail(`--${k} needs a value`);
    } else pos.push(a);
  }
  return { pos, opts };
}

function choice(name, value, allowed) {
  if (value !== undefined && value !== null && !allowed.includes(value)) {
    fail(`--${name} must be one of: ${allowed.join(', ')}`);
  }
  return value;
}

function load() {
  const { nodes, errors } = loadNodes();
  for (const e of errors) console.error(`error: ${e}`);
  return nodes;
}

function get(nodes, id) {
  if (!id) fail('which node? give its id (try: npm run ideas -- list)');
  if (!nodes.has(id)) fail(`no node with id '${id}' (try: npm run ideas -- list)`);
  return nodes.get(id);
}

function cmdBrief() {
  const nodes = [...load().values()];
  const counts = STATUSES.map((s) => `${nodes.filter((n) => n.status === s).length} ${s}`);
  console.log(`Idea tree: ${nodes.length} nodes · ${counts.join(' · ')}`);
  const active = nodes.filter((n) => n.status === 'active').sort((a, b) => (a.owner || '').localeCompare(b.owner || ''));
  if (active.length) {
    console.log('Active (someone is on it — coordinate before touching):');
    for (const n of active) console.log(`  ▶ ${n.id}  ${(n.owner || '').padEnd(9)} ${n.title}`);
    const per = {};
    for (const n of active) per[n.owner] = (per[n.owner] || 0) + 1;
    const over = Object.entries(per).filter(([, c]) => c > 2).map(([o, c]) => `${o} (${c})`);
    if (over.length) console.log(`More than 2 active; park any you've stopped on: ${over.join(', ')}`);
  }
  const noVerdict = nodes.filter((n) => n.status === 'tested' && !n.verdict);
  if (noVerdict.length) console.log(`Tested but no verdict yet: ${noVerdict.map((n) => n.id).join(', ')}`);
  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - 3);
  const cutoff = cutoffDate.toISOString().slice(0, 10);
  const recent = nodes
    .filter((n) => n.updated >= cutoff && n.status !== 'active')
    .sort((a, b) => b.updated.localeCompare(a.updated));
  if (recent.length) {
    console.log('Updated in the last 3 days:');
    for (const n of recent.slice(0, 8)) {
      console.log(`  ${MARK[n.status]} ${n.id}  ${n.status}${n.verdict ? ` (${n.verdict})` : ''}: ${n.title}`);
    }
  }
  const unexplained = nodes.filter((n) => !n.summary).map((n) => n.id);
  if (unexplained.length) console.log(`Missing a plain-language summary: ${unexplained.join(', ')}`);
  const proposed = nodes.filter((n) => n.status === 'proposed' && n.kind !== 'question');
  console.log(`${proposed.length} proposed ideas not yet tried (npm run ideas -- list --status proposed).`);
}

function cmdTree(argv) {
  const { pos, opts } = parseArgs(argv);
  const nodes = load();
  const hide = new Set(csv(opts.hide ?? 'dropped'));
  const roots = pos[0] ? [get(nodes, pos[0])] : [...nodes.values()].filter((n) => !n.parent);
  const walk = (node, prefix, last, top) => {
    const branch = top ? '' : last ? '└─ ' : '├─ ';
    const extra = [node.owner && `@${node.owner}`, node.verdict].filter(Boolean).join(' ');
    console.log(`${prefix}${branch}${MARK[node.status]} ${node.id} [${node.kind}] ${node.title}${extra ? `  (${extra})` : ''}`);
    const kids = childrenOf(nodes, node.id)
      .filter((c) => !hide.has(c.status))
      .sort((a, b) => a.kind.localeCompare(b.kind) || a.created.localeCompare(b.created));
    kids.forEach((child, i) => walk(child, prefix + (top ? '' : last ? '   ' : '│  '), i === kids.length - 1, false));
  };
  for (const root of roots.sort((a, b) => a.id.localeCompare(b.id))) walk(root, '', true, true);
  console.log('\n· proposed  ▶ active  ✓ tested  ★ adopted  ‖ parked  ✗ dropped (hidden by default)');
}

function cmdList(argv) {
  const { opts } = parseArgs(argv, ['json']);
  const nodes = load();
  const sel = [...nodes.values()].filter(
    (n) =>
      (!opts.status || n.status === opts.status) &&
      (!opts.kind || n.kind === opts.kind) &&
      (!opts.owner || n.owner === opts.owner) &&
      (!opts.rq || n.rq.includes(opts.rq.toUpperCase())) &&
      (!opts.component || n.component === opts.component),
  );
  if (opts.json) {
    console.log(JSON.stringify(sel.map(nodeToJson), null, 2));
    return;
  }
  sel.sort((a, b) => a.status.localeCompare(b.status) || a.id.localeCompare(b.id));
  for (const n of sel) {
    const owner = n.owner ? `@${n.owner}` : '';
    console.log(`${MARK[n.status]} ${n.id.padEnd(6)} ${n.kind.padEnd(10)} ${n.status.padEnd(8)} ${owner.padEnd(10)} ${n.title}`);
  }
}

function cmdShow(argv) {
  const nodes = load();
  const node = get(nodes, argv[0]);
  console.log(readFileSync(node.path, 'utf8').trimEnd());
  if (node.parent) console.log(`\nParent: ${node.parent} — ${nodes.get(node.parent)?.title ?? '?'}`);
  const kids = childrenOf(nodes, node.id);
  if (kids.length) {
    console.log('Children:');
    for (const c of kids) console.log(`  ${MARK[c.status]} ${c.id} [${c.kind}] ${c.title}`);
  }
  const inbound = inboundLinks(nodes, node.id);
  if (inbound.length) {
    console.log('Linked from:');
    for (const [other, link] of inbound) console.log(`  ${other.id} ${link.rel} this — ${other.title}`);
  }
  const runs = loadResults()[node.id] ?? [];
  if (runs.length) {
    console.log(`Runs (${runs.length}):`);
    for (const r of runs) {
      const metrics = Object.entries(r.metrics ?? {})
        .filter(([, v]) => typeof v === 'number')
        .map(([k, v]) => `${k}=${Number(v.toPrecision(3))}`)
        .join(', ');
      console.log(`  ${r.run_id} seed=${r.seed} sha=${String(r.git_sha).slice(0, 7)} ${metrics}`);
    }
  }
}

function cmdNew(argv) {
  const { pos, opts } = parseArgs(argv);
  const [kind, title] = pos;
  choice('kind', kind, KINDS);
  if (!kind || !title) fail('usage: new KIND "Plain label" --summary "One sentence." [--parent ID]');
  if (!opts.summary) fail('--summary is required: one sentence a non-expert understands');
  if (TEAM.length) choice('owner', opts.owner, TEAM);
  choice('component', opts.component, COMPONENTS);
  const status = choice('status', opts.status ?? 'proposed', STATUSES);
  const nodes = load();
  if (opts.parent) get(nodes, opts.parent);
  else if (kind !== 'question') fail('every node except a question needs --parent (find one with: npm run ideas -- tree)');
  if (status === 'active' && !opts.owner) fail('an active node needs --owner');
  if (title.length > TITLE_MAX) {
    fail(`title is ${title.length} characters; use a plain-language label of at most ${TITLE_MAX} and put the technical wording in --body`);
  }
  const parent = opts.parent ? nodes.get(opts.parent) : null;
  const node = makeNode({
    id: newId(new Set(nodes.keys())),
    title,
    summary: opts.summary,
    kind,
    status,
    parent: opts.parent ?? null,
    rq: csv((opts.rq || '').toUpperCase()).length ? csv(opts.rq.toUpperCase()) : (parent?.rq ?? []),
    owner: opts.owner ?? null,
    component: opts.component ?? parent?.component ?? null,
    tags: csv(opts.tags),
    created: today(),
    updated: today(),
    body: opts.body ?? BODY_TEMPLATES[kind],
  });
  const errors = validate(new Map([...nodes, [node.id, node]])).filter((e) => e.startsWith(`${node.id}:`));
  if (errors.length) fail(errors.join('\n'));
  console.log(`created ${node.id}: ${rel(saveNode(node))}`);
}

function cmdSet(argv) {
  const [id, ...assignments] = argv;
  if (!assignments.length) fail('usage: set ID key=value [key=value ...]');
  const nodes = load();
  const node = get(nodes, id);
  for (const a of assignments) {
    const eq = a.indexOf('=');
    if (eq < 0) fail(`expected key=value, got '${a}'`);
    const key = a.slice(0, eq);
    const value = a.slice(eq + 1);
    if (LIST_FIELDS.includes(key)) node[key] = csv(key === 'rq' ? value.toUpperCase() : value);
    else if (['status', 'verdict', 'owner', 'parent', 'component', 'priority', 'title'].includes(key)) node[key] = value || null;
    else if (key === 'summary') node.summary = value;
    else if (key === 'issue') {
      if (value && !/^\d+$/.test(value)) fail('issue must be a number');
      node.issue = value ? Number(value) : null;
    } else fail(`cannot set '${key}'`);
  }
  node.updated = today();
  const name = node.path.split('/').pop();
  const errors = validate(nodes).filter((e) => e.startsWith(`${name}:`) || e.includes(`'${node.id}'`));
  if (errors.length) fail(errors.join('\n'));
  saveNode(node);
  console.log(`updated ${node.id}: ${node.status}${node.verdict ? ` (${node.verdict})` : ''}`);
}

function cmdLink(argv) {
  const { pos, opts } = parseArgs(argv);
  const [source, relName, target] = pos;
  if (!target) fail(`usage: link SOURCE REL TARGET [--note "why"]; REL is one of: ${RELS.join(', ')}`);
  choice('rel', relName, RELS);
  const nodes = load();
  const src = get(nodes, source);
  get(nodes, target);
  if (source === target) fail('a node cannot link to itself');
  const link = { rel: relName, to: target };
  if (opts.note) link.note = opts.note;
  src.links.push(link);
  src.updated = today();
  saveNode(src);
  console.log(`${source} ${relName} ${target}`);
}

function cmdFinding(argv) {
  const [id, text] = argv;
  if (!text) fail('usage: finding ID "dated result, with numbers"');
  const nodes = load();
  const node = get(nodes, id);
  const entry = `- ${today()}: ${text}`;
  const at = node.body.indexOf('## Findings');
  if (at >= 0) {
    const head = node.body.slice(0, at);
    const tail = node.body.slice(at + '## Findings'.length);
    const split = tail.indexOf('\n## ');
    const section = split < 0 ? tail : tail.slice(0, split);
    const rest = split < 0 ? '' : tail.slice(split + 1);
    node.body = `${head}## Findings${section.trimEnd()}\n${entry}${rest ? `\n\n${rest}` : ''}`;
  } else {
    node.body = `${node.body.trimEnd()}\n\n## Findings\n\n${entry}`;
  }
  node.updated = today();
  saveNode(node);
  console.log(`added finding to ${node.id}`);
}

function cmdCheck() {
  const { nodes, errors } = loadNodes();
  errors.push(...validate(nodes));
  for (const e of errors) console.log(`error: ${e}`);
  if (errors.length) {
    console.log(`\n${errors.length} problem(s) in ideas/. Schema: ideas/README.md`);
    return 1;
  }
  console.log(`ideas: ${nodes.size} nodes OK`);
  return 0;
}

function cmdInbox() {
  const items = fetchInbox();
  if (items === null) fail('could not reach GitHub (is `gh auth status` OK?)');
  if (!items.length) console.log('inbox empty');
  for (const it of items) {
    console.log(`#${String(it.number).padEnd(4)} [${it.kind}] ${it.title}  (by ${it.author}, parent ${it.parent || '-'})`);
  }
  if (items.length) console.log('\nTriage: `npm run ideas -- adopt NUMBER` makes a node file; or comment and close.');
}

function cmdAdopt(argv) {
  const number = Number(argv[0]);
  if (!Number.isInteger(number)) fail('usage: adopt ISSUE_NUMBER');
  const nodes = load();
  let item;
  try {
    item = fetchIssue(number);
  } catch {
    fail(`could not read issue #${number} (is \`gh auth status\` OK?)`);
  }
  const parent = item.parent && nodes.has(item.parent) ? item.parent : null;
  if (item.parent && !parent) console.log(`warning: parent '${item.parent}' not found; set it with \`ideas set\``);
  let body = item.body || '';
  if (item.test) body += `\n\n## How we could test it\n\n${item.test}`;
  body += '\n\n## Findings\n';
  const node = makeNode({
    id: newId(new Set(nodes.keys())),
    title: item.title.slice(0, TITLE_MAX),
    summary: (item.body || '').trim().split(/(?<=[.!?])\s/)[0].slice(0, SUMMARY_MAX),
    kind: parent || item.kind === 'question' ? item.kind : 'question',
    parent,
    rq: item.rq,
    links: item.links.filter((l) => RELS.includes(l.rel) && nodes.has(l.to)),
    issue: item.number,
    created: today(),
    updated: today(),
    body: `_Proposed by @${item.author} in #${item.number}._\n\n${body.trim()}`,
  });
  console.log(`created ${node.id}: ${rel(saveNode(node))}`);
  console.log(`Put 'Closes #${item.number}' in the PR description so the issue closes on merge.`);
}

function cmdBuild(argv) {
  const { opts } = parseArgs(argv, ['issues', 'open']);
  const out = buildSite(resolve(REPO_ROOT, opts.out ?? 'state/idea-map'), Boolean(opts.issues));
  console.log(`built ${rel(out)}`);
  if (opts.open) {
    const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';
    try {
      execFileSync(opener, [pathToFileURL(out).href], { stdio: 'ignore' });
    } catch {
      console.log(`open it yourself: ${pathToFileURL(out).href}`);
    }
  }
}

const COMMANDS = {
  brief: cmdBrief, tree: cmdTree, list: cmdList, show: cmdShow, new: cmdNew, set: cmdSet, link: cmdLink,
  finding: cmdFinding, check: cmdCheck, inbox: cmdInbox, adopt: cmdAdopt, build: cmdBuild,
};

export function main(argv = process.argv.slice(2)) {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === '-h' || cmd === '--help' || !COMMANDS[cmd]) {
    const header = readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 18);
    console.log(header.map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
    return cmd && !['-h', '--help'].includes(cmd) ? 2 : 0;
  }
  try {
    return COMMANDS[cmd](rest) ?? 0;
  } catch (err) {
    if (err instanceof UsageError) {
      console.error(err.message);
      return 1;
    }
    throw err;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
