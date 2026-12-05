---
name: flow-plan
description: Turn a goal, a design doc or an existing issue into an epic plus small issues (one owner, one area, one PR each) with dependencies, acceptance criteria and a verify step, then create them on GitHub after the user approves. Use only when the user invokes $flow-plan or explicitly asks to break work into an epic and issues.
---

# Plan an epic

Input: whatever the user wrote after the skill name (for example `$flow-plan "goal"`).

`WF` below means `node .agents/flow/scripts/wf.mjs`, run from the repository root. If that file does not
exist, use `node ~/.agents/flow/scripts/wf.mjs` instead (personal install).

## 1. Learn the project

1. Run `WF whoami`. If it says there is no `.agents/flow/workflow.json`, stop and point the user to
   `.agents/flow/CONFIG.md`.
2. Read `.agents/flow/workflow.json` and every file in its `rules` list. They decide who owns what and the project's
   own rules (for example "contracts are add-only" or "only X edits folder Y"). Your plan must follow them.
3. Work out the input:
   - plain text: that is the goal.
   - a path: read the doc.
   - `#n`: read it with `gh issue view n --comments`. If it is already labelled `epic`, add issues to it
     (as with `--into`).
   - `--into epic#40`: add the new issues to that epic instead of creating a new one.
4. Read the code the goal touches until you know which areas change and in what order. Do not plan from file
   names alone.

## 2. Split the work

Follow these rules. They are what make the issues safe to run in parallel:

- **One issue = one owner = one area = one PR.** An area is the list of globs the issue may change. Keep it inside
  one member's `areas` from `workflow.json`. If a change needs two owners' folders, make it two issues.
- **Shared interfaces go first.** Changes to a gatekeeper area (contracts, schemas, shared types, API shapes) get their
  own issue, owned by the gatekeeper, and the issues that use them depend on it. Follow the project's rules for
  those areas (for example add-only).
- **Use as few dependencies as possible.** Only add `dependsOn` when an issue truly cannot start before another is merged.
  Prefer fakes, fixtures or stubs so owners can start at the same time. Say so in the issue's context.
- **Each issue must be enough on its own.** An agent will pick it up with only the issue and the repo. The context
  says what to change and why, names the files or functions to start from, and links the docs.
- **Acceptance criteria are things a test or command can check.** Prefer "a test in X covers Y" over "works well".
- **Size it so one person can review the PR in about 15 minutes.** Split anything bigger.
- Every issue gets a `verify` command. Use the project's `verify` from the config unless the issue needs more
  (for example a specific test file).

## 3. Write the plan file

Write the plan as JSON in a temp folder outside the repo (`${TMPDIR:-/tmp}`), in the format described in
`plan-format.md` (in this skill's folder). Read that file first.

Then check it: `WF create-plan <file> --dry-run`. Fix every error. Fix each warning, or tell the user why it is fine.

## 4. Get approval

Show the user:

- the epic title and a one-paragraph goal
- a table with one row per issue: key, title, owner, area, depends on
- the waves this creates: wave 1 = issues with no dependencies (these can all start in parallel), wave 2 = issues that
  only depend on wave 1, and so on
- any warning you kept, and any open question you could not settle from the code

Ask the user to approve or change it. **Create nothing until the user says yes.** If they ask for changes, edit the file,
run the dry run again, and show the plan again.

## 5. Create it

Run `WF create-plan <file>`. It creates any missing labels, the epic (unless `epic.number` is set), and the issues in
dependency order. Each issue gets `task`, `owner:<member>`, `status:ready` or `status:blocked`, and a
`## Workflow` block that the other flow skills read. It then links the issues to the epic as sub-issues, with a
checklist in the epic body as a fallback.

Report the epic link and each issue's number and title. If `unlinkedSubIssues` is not empty, say that those are linked
through the checklist only (the repo may not have sub-issues turned on).

End with the next step for each owner, for example: `brian: $flow-work epic#40 --mine`.
