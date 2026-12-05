# Shloop: rules for anyone (human or agent) changing this repo

Plan, folders, signatures and owners: docs/SKELETON.md.

| Folder | Owner |
|---|---|
| server/src/contracts/, server/src/analytics/, data/ | Wei Jin |
| server/src/common/, tracking/, abtest/, server/scripts/, server/test/, main.ts, app.module.ts, package*.json, .github/ | Jing Min |
| server/src/store/, web/ | Wing Yi |
| server/src/agent/ | Brian |

- Stay in your folder. Cross-module needs go through server/src/contracts/ (types, EVENTS, StoreApi, AnalyticsApi,
  ShopEventStore). Never import another module's *.service.ts or logic/.
- Contracts are add-only: add fields, never rename or remove. Only Wei Jin edits contracts/.
- Don't change a logic/ signature from docs/SKELETON.md; ask its owner.
- Swap fakes in your own *.module.ts, never in app.module.ts.
- Logic lives in logic/ as pure functions with specs next to them; services and controllers stay thin.
- Server is ESM (NestJS 12): relative imports end in .js; JSON imports use `with { type: 'json' }`;
  use import.meta.dirname.
- Model calls only through server/src/common/llm.service.ts. Check llm.enabled and fall back to keywords/templates.
  Tests stub it; never call the network in tests. Never print or commit secrets (.env is git-ignored).
- A model never invents a price, discount or claim. Prices come from the catalog and rules.json only.
- Money is RM with 2 decimals. Dates are ISO strings. Ids are snake_case.
- Never load data/_truth/ into a prompt or the app.
- Dashboard: Next.js App Router, 'use client' pages, fetch only through web/lib/api.ts; never call the model or
  read data/ from web/.
- npm run verify must pass before you push. New dependency? Ask Jing Min (shared lockfile).
- Branches <name>/<thing>, small PRs, rebase on main at every checkpoint.

## How work is split and tracked

Work is tracked as GitHub issues with the flow skills (`.agents/flow/README.md`): `$flow-plan` (goal → epic +
issues), `$flow-queue` (what is ready for you), `$flow-work` (take issues, one branch and PR each),
`$flow-handoff` (a need in someone else's folder), `$flow-status` (epic progress).

- One issue = one owner = one area = one PR. Each issue ends with a `## Workflow` block (`Epic`, `Area`,
  `Depends-on`, `Verify`). Change only files inside its `Area`. Owners and areas are in `.agents/flow/workflow.json`.
- Need a change outside the area? Don't make it: `$flow-handoff` files an issue for the owner and blocks yours.
- Branches are `<member>/<issue>-<slug>`. PRs say `Closes #<issue>` and pass `npm run verify` and
  `node .agents/flow/scripts/wf.mjs check-scope`.

## The idea tree (`ideas/`)

Issues track the work; the idea tree records what we learned (loop designs, thresholds, prompts, A/B settings, what
happened and why some were dropped). Read it before proposing an approach and add to it with `$idea` or
`node .agents/ideas/ideas.mjs` (schema in `ideas/README.md`). Findings carry real numbers from real runs.
