# The idea tree

One Markdown file per node. Together they form a tree:
**research questions → hypotheses and ideas → experiments → findings**, with typed
cross-links. It is the team's shared memory of what was tried, what is being tried, and
what is waiting: which loop designs, thresholds, prompts and A/B settings worked, which
didn't, and why. People browse it on the interactive map; agents read it with
`npm run ideas -- …`.

Each node is its own file, so several agents can add nodes at the same time without merge
conflicts. IDs are short random strings (`k7m2`) rather than counters for the same reason.

The tool is `.agents/ideas/ideas.mjs` (Node only, no dependencies). `npm run ideas -- <command>`
and `node .agents/ideas/ideas.mjs <command>` do the same thing.

```sh
npm run ideas -- brief                    # active, recent, untested
npm run ideas -- tree                     # everything, as text
npm run ideas -- show ID                  # one node: body, children, links, run results
npm run ideas -- new hypothesis "Plain label" --summary "One plain sentence." --parent ID --owner HANDLE
npm run ideas -- set ID status=active owner=HANDLE         # claim it
npm run ideas -- finding ID "what happened, with numbers and the results/ path"
npm run ideas -- set ID status=tested verdict=refuted      # supported|refuted|mixed|inconclusive
npm run ideas -- link ID contradicts OTHER_ID --note "why"
npm run ideas -- check                    # validate every node
npm run ideas -- build --open             # interactive map in state/idea-map/ (add --issues for the inbox)
npm run ideas -- inbox / adopt N          # ideas proposed through the GitHub form
```

## A node

```markdown
---
id: k7m2
title: Three customers asking is enough to act on
summary: We expect the agent to catch most real page problems if it acts after three distinct customers ask, not five.
kind: hypothesis
status: active
verdict: null
parent: rq1
rq: [RQ1]
owner: brian
component: agent
priority: high
links:
  - {rel: builds-on, to: a3f9, note: optional reason}
tags: [threshold]
code: [server/src/agent/logic/trigger.ts]
results: [results/k7m2/]
issue: 14
created: 2026-12-05
updated: 2026-12-05
---

**In technical terms:** lowering SHLOOP_THRESHOLD from 5 to 3 raises recall of …

## Claim
...
## Findings
- 2026-12-05: Threshold 3 caught 9 of 10 seeded confusions vs 6 of 10 at 5; 2 false alarms (results/k7m2/).
```

The file is `ideas/<id>-<slug>.md`. `npm run ideas -- new` creates it with a body template
for its kind. Three layers, from simple to precise: the **title** (a label you can read at a
glance), the **summary** (one sentence anyone understands) and the **body** (the proper
technical description, starting with `**In technical terms:** …`). Mention another node in
the body with `[[id]]`, and the map turns it into a link.

## Fields

| Field | Values | Notes |
|---|---|---|
| `title` | at most 60 characters | A **plain-language label** shown on the map. Write it for someone who doesn't know the code: no jargon or symbols. |
| `summary` | one sentence, at most 280 characters | The ELI5 explanation, shown on hover and at the top of the node's panel. Required by `new`. |
| `kind` | `question`, `hypothesis`, `idea`, `experiment`, `finding` | Only questions may be roots. |
| `status` | `proposed`, `active`, `tested`, `adopted`, `parked`, `dropped` | See the lifecycle below. |
| `verdict` | `supported`, `refuted`, `mixed`, `inconclusive` | Set when tested. A refuted node stays in the tree. |
| `parent` | a node id | The tree spine. |
| `links` | list of `{rel, to, note?}` | Typed cross-links, stored on the source node only. |
| `rq` | `RQ1`–`RQ4` (below) | Inherited from the parent by `new`. |
| `owner` | a member key from `.agents/flow/workflow.json` | Required when `active`. Today: `jing-min`, `wei-jin`, `wing-yi`, `brian`. |
| `component` | `agent` `abtest` `analytics` `store` `tracking` `contracts` `common` `web` `data` `demo` `infra` | The module the work lives in. |
| `priority` | `high` `medium` `low` | Optional. |
| `code`, `results` | repo paths or URLs | Shown as links on the map. JSON run summaries in `results/<id>/*.json` (`run_id`, `seed`, `metrics`) appear on the node automatically. |
| `issue` | GitHub issue number | For example, the inbox issue it came from. |

**Research questions** (the root nodes `rq1`–`rq4`):

- **RQ1** Can the agent tell what shoppers are confused about? (tagging, counting, threshold, diagnosis)
- **RQ2** Do the agent's fixes actually help shoppers? (A/B outcomes: fewer asking, more buying)
- **RQ3** Can the shop fix itself safely with no one watching? (validation, merchant rules, guardrails)
- **RQ4** Do simulated shoppers act like real ones? (simulator fidelity)

Engineering work that serves none of them hangs under `build`.

**Link types:**

- `tests`: an experiment tests a hypothesis.
- `supports`, `contradicts`: evidence for or against.
- `builds-on`: needs or extends another node.
- `supersedes`: replaces an older idea.
- `blocked-by`: can't start until the other is done.
- `related`: anything else worth seeing.

## Lifecycle

```
proposed ──claim──▶ active ──run it──▶ tested (+ verdict) ──we use it──▶ adopted
    │                  │
    └──▶ parked  ◀─────┘   (not now; say why)
    └──▶ dropped           (no; say why — still visible, never deleted)
```

- **proposed:** ideated and not yet tried. Anyone can add one, so many are expected.
- **active:** someone is working on it now. Each person has at most 2.
- **tested:** there are results. Add a dated entry under `## Findings` and set `verdict`.
- **adopted:** part of the main loop or the demo's story.
- **parked / dropped:** not now / no. The body says why, so nobody re-tries it blindly.

## Taming the explosion

- **Add freely, activate deliberately.** New ideas go in as `proposed`. Moving one to
  `active` is your own call if it fits your folder and your 2-active limit.
- **Attach every idea to a parent.** An idea that doesn't serve a research question
  (or `build`) is out of scope. Park it.
- **Prefer siblings to rewrites.** A competing approach to the same question is a sibling
  node, not an edit to the existing one. Afterwards, `supersedes` records which one won.
- **Write down the kill criterion first.** A hypothesis says what result would refute it
  before anyone runs it.

## Contributing without git

On the map, **+ Propose idea** (or **+ Propose child** on any node) opens a GitHub form
(`.github/ISSUE_TEMPLATE/idea.yml`). The new idea shows up as a dashed *inbox* node when the
map is built with `--issues`, and someone's agent adopts it with
`npm run ideas -- adopt <issue number>`.
