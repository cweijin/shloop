---
name: flow-work
description: Take one or many issues or epics (#12 #15, epic#40, @me, label:x) and finish each one on its own branch and pull request, in dependency order. Use only when the user invokes $flow-work or explicitly asks to work on, implement or pick up tracked issues.
---

# Work on issues

Targets: whatever the user wrote after `$flow-work` (for example `epic#40 --mine`). No targets means `@me`.

`WF` below means `node .agents/flow/scripts/wf.mjs`, run from the repository root. If that file does not exist, use
`node ~/.agents/flow/scripts/wf.mjs` instead (personal install).

## 1. Build the schedule

1. Run `WF whoami`. If there is no `.agents/flow/workflow.json`, stop and point the user to `.agents/flow/CONFIG.md`.
2. Read every file in the config's `rules` list.
3. Run `WF waves <targets> --mine`. Pass the targets through as given. Leave out `--mine` only if the user asked to
   work on other people's issues. It returns:
   - `waves`: in order. Each wave holds `batches`, and the issues in one batch may run at the same time (their areas
     don't overlap and there are at most `maxParallel` of them). Each issue has `branch`, `base`, `area`, `verify`
     and `after` (dependencies inside this run). `resume: true` means you already claimed it.
   - `startsAfterMerge: true` on a wave means its issues need the earlier wave's PRs **merged** first
     (`dependencyMode: "wait"`).
   - `blocked` and `skipped`, each with a reason.

## 2. Confirm

Show the user a short table: wave, batch, issue, title, area, branch. Then list blocked and skipped issues with their
reasons. If nothing can start, say why and stop. Suggest `$flow-queue` or `$flow-handoff` when that helps.

Ask once to go ahead, unless the user passed `--yes`. This step claims issues and opens PRs on GitHub. Also ask
whether to run a batch's issues one after another here, or in parallel in separate Codex sessions.

## 3. Run it

Work through the waves in order, and through each wave's batches in order. You work on **one issue at a time** in
this session. Parallel work happens in separate Codex sessions, one per git worktree.

- **One after another (or a batch of one):** do the issues in this session, each following `issue-brief.md` (in this
  skill's folder). Before switching branches, check `git status`; if the working tree has uncommitted changes, ask
  the user first. Start each issue from its own `base`, never from the previous issue's branch (unless
  `dependencyMode` is `"stack"`).
- **In parallel:** do the first issue of the batch here. For each other issue:
  1. Fill in `issue-brief.md` with the issue's number, branch, base, area, verify command and the real `WF`
     command, and save it outside the repo as `${TMPDIR:-/tmp}/flow-brief-<number>.md`.
  2. Create a worktree next to the repo: `git fetch origin`, then
     `git worktree add ../<repo>-<number> -b <branch> origin/<base>` (if the branch already exists:
     `git worktree add ../<repo>-<number> <branch>`).
  3. Give the user one line per issue to run in a new terminal:
     `cd ../<repo>-<number> && codex "$(cat ${TMPDIR:-/tmp}/flow-brief-<number>.md)"`
  Then carry on with your own issue. Don't wait for theirs.
- **Next wave:**
  - `startsAfterMerge: true`: stop here. Report which PRs must be merged, and tell the user to run the same
    `$flow-work` command again afterwards. Already-claimed issues continue, and finished ones are skipped.
  - `dependencyMode: "stack"`: start the next wave with each issue's base set to the branch of the dependency it
    waits on. Say in the PR body that it is stacked on that PR.
- If an issue needs a handoff or its verify fails, report it and move on to the next issue. Don't loop on it.

## 4. Report

Finish with one table: issue, PR link (or the reason there is none, or "running in ../<repo>-<number>"), verify result,
scope check result, and anything handed off. Then name what the user should do next: review and merge the PRs, rerun
`$flow-work …` for the next wave, or answer an open question. Remind them to remove finished worktrees with
`git worktree remove ../<repo>-<number>`.

Never merge a PR, force-push, or push to the base branch.
