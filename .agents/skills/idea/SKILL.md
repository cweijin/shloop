---
name: idea
description: Add to, update, link or triage the team's idea tree (ideas/). Use when the user mentions a new idea, hypothesis, experiment or finding (a loop design, threshold, prompt or A/B setting to try, or a result); asks what has been tried; or wants to connect, park, drop or adopt ideas, including ideas proposed through the GitHub inbox.
---

# Work with the idea tree

The tree in `ideas/` is the team's shared research memory. Each node is one Markdown
file; the schema is in `ideas/README.md`. Always use the CLI: it validates the node,
generates the ID and keeps the format stable. Edit the Markdown body directly only when
writing prose.

`IDEAS` below means `node .agents/ideas/ideas.mjs` (same as `npm run ideas --`). Run it
from the repository root. If that file does not exist, use `node ~/.agents/ideas/ideas.mjs` (personal install).

**Before adding anything, search.** Run `IDEAS tree` and `grep -ril "<keyword>" ideas/`.

- If the idea already exists, add to that node: a finding, a link, or a sibling
  alternative. Don't create a duplicate.
- If it was dropped before, read why first and tell the user.

**Add.** Choose the kind:

- `question`: a new open question;
- `hypothesis`: a falsifiable claim; write its kill criterion in `## Test`;
- `idea`: an approach that isn't falsifiable yet;
- `experiment`: a concrete run setup (script, pack, shoppers per arm, what it compares);
- `finding`: a result.

Then:

```sh
IDEAS new hypothesis "Plain label" --summary "One sentence a newcomer gets." \
  --parent ID [--owner MEMBER] [--rq RQ2] [--component agent]
```

Write the **title** as a plain-language label of at most 60 characters, with no jargon or
symbols, e.g. "Three customers asking is enough to act on", not "SHLOOP_THRESHOLD=3
maximises recall". Write the **summary** as one ELI5 sentence. Open the body with
`**In technical terms:** …`, then fill in the sections the template creates. Mention
related nodes with `[[id]]`. Owners are the member keys in `.agents/flow/workflow.json`.

**Connect**, from the node that holds the link:

```sh
IDEAS link SRC REL DST --note "why"
```

The relation is one of: `tests`, `supports`, `contradicts`, `builds-on`, `supersedes`,
`blocked-by`, `related`.

**Change state.**

- `IDEAS set ID status=active owner=MEMBER` claims a node (about 2 active per person is
  a good load; park what you've stopped on).
- `IDEAS set ID status=parked` or `status=dropped`, then add one sentence in the body
  saying why. Never delete a node file.
- `IDEAS finding ID "dated result, with numbers"` then
  `IDEAS set ID status=tested verdict=supported|refuted|mixed|inconclusive`.
  Numbers come from real runs (A/B scripts, the simulator, tests); never invent them.

**Triage the inbox** (ideas humans proposed on GitHub):

1. `IDEAS inbox`, then `gh issue view N` for each item.
2. For each one, do one of the following:
   - adopt it: `IDEAS adopt N`, then put `Closes #N` in the PR;
   - fold it into an existing node, then comment on the issue and close it;
   - close it with a reason.

**Finish.** Run `IDEAS check`. Commit the `ideas/` changes on your branch: they go
through a PR like everything else.
