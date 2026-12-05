# flow: how we split work and run agents in parallel

This sets out how the team (and each person's Codex sessions) plan work into issues, take many issues at once, hand
off cross-folder needs, and track progress on GitHub. Ownership comes from `.agents/flow/workflow.json`, which mirrors
the owner table in `AGENTS.md`. Keep the two in step.

## Skills

In Codex, call a skill by typing `$<name>` followed by its arguments (or pick it from `/skills`).

| Skill | Who | What it does |
|---|---|---|
| `$flow-plan <goal \| doc \| #n>` | Anyone (usually the lead) | Goal → epic + issues, each with an area, owner, dependencies, acceptance criteria and a verify step. Shows the plan; creates nothing until you approve |
| `$flow-queue [targets]` | Everyone, daily | Your ready / in progress / in review / blocked issues, and what to run next |
| `$flow-work <targets>` | Each person | Claims the issues and runs them in dependency order, one branch and PR per issue. For parallel work it sets up a git worktree per issue and prints the `codex` command to start each one |
| `$flow-handoff #n <need>` | Anyone, or `$flow-work` itself | A change in someone else's folder becomes an issue for them, and `#n` waits on it |
| `$flow-status <epics> [--post]` | Lead | Progress per epic and per owner, the critical path, what is stuck |
| `$idea …` | Anyone | Add to or update the idea tree in `ideas/` |

`$flow-plan`, `$flow-work` and `$flow-status` run only when you call them (`agents/openai.yaml` in each skill turns
off implicit use).

### Targets (the same in every skill)

| Target | Means |
|---|---|
| `#12 #15` or `12 15` | Those issues (an issue labelled `epic` expands to its issues) |
| `epic#40 epic#41` | All issues under those epics |
| `@me`, `@wing-yi`, `@cweijin` | Issues labelled `owner:<member>` or assigned to that person |
| `owner:brian`, `label:bug` | By label |

Flags: `--mine` (only issues you own), `--all-ready` (only the first wave), `--yes` (skip the confirmation in `$flow-work`).

## How a day looks

```
lead:      $flow-plan "Merchant approves bundles from the dashboard"   → epic #40 + issues #41…#46
everyone:  $flow-queue                                                  → "Ready: #42 #44 · Blocked: #45 (waits on #41, wei-jin)"
each:      $flow-work epic#40 --mine                                    → #42 here, #44 in ../shloop-44 (second Codex session) → 2 PRs
agent:     needs a contracts field → $flow-handoff → #47 for wei-jin, #45 waits on it
lead:      $flow-status epic#40 --post                                  → progress comment on the epic
after merge: $flow-work epic#40 --mine                                  → the next wave starts
```

## Rules

1. **One issue = one owner = one area = one PR.** The issue's `Area:` lists the globs it may change.
2. **Dependencies are explicit**, as `Depends-on: #41`. An issue is ready when every dependency is closed.
3. **Parallel only where areas don't overlap.** Two issues in the same folder run one after the other.
4. **Cross-folder needs are handed off, never edited.** `node .agents/flow/scripts/wf.mjs check-scope` fails when a
   branch changed files outside its issue's area. Run it before every PR.
5. **GitHub holds the state.**

   | Status | Shown by |
   |---|---|
   | ready | `status:ready` |
   | in progress | assigned, `status:in-progress` |
   | in review | an open PR with `Closes #n` |
   | blocked | an open `Depends-on` |
   | done | closed |

Every issue ends with this block (written by `$flow-plan`, or by the "Task (flow)" issue template):

```markdown
## Workflow
Epic: #40
Area: server/src/agent/**
Depends-on: #41
Verify: npm run verify
```

## Files

```
.agents/flow/workflow.json            members, areas, verify command, rules docs (see CONFIG.md)
.agents/skills/flow-*/SKILL.md        the skills
.agents/flow/scripts/wf.mjs           the predictable steps (targets, waves, labels, claim, handoff, scope check)
.agents/flow/scripts/lib.mjs          pure logic, tested in .agents/flow/test/
.github/ISSUE_TEMPLATE/flow-task.yml  hand-written issues get the same Workflow block
```

`node .agents/flow/scripts/wf.mjs` with no arguments lists its commands. Run it from the repo root. Tests:
`node --test .agents/flow/test/`.

## Known limits

- `$flow-work` runs `git push` and `gh pr create`. If Codex asks for approval every time, approve them or run Codex
  with a mode that allows them for this repo.
- Requires `gh` signed in (`gh auth status`).
- Two areas count as overlapping when one folder contains the other. A false overlap only makes issues run one after
  another.
- Nothing stops an edit outside your area while you work; `check-scope` catches it at PR time.
