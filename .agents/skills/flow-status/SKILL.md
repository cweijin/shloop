---
name: flow-status
description: Progress report for one or more epics (or any targets): done / in review / in progress / blocked per issue and per owner, with what is holding things up. Optionally post it as a comment on each epic. Use only when the user invokes $flow-status or asks how an epic is going.
---

# Epic status

Targets: whatever the user wrote after the skill name

`WF` below means `node .agents/flow/scripts/wf.mjs`, run from the repository root. If that file does not
exist, use `node ~/.agents/flow/scripts/wf.mjs` instead (personal install).

1. Run `WF report <targets>` (without `--post`). Show the markdown output as it is.
2. Add a short summary of your own, at most five lines:
   - the critical path: the chain of open issues that decides when the epic is done, and who owns each one
   - what is stuck: blocked longer than the rest, PRs waiting for review, issues in progress with no PR
   - a concrete next step for each person who has one (for example `brian: review PR #57`)
   To find PRs waiting for review and their age, use `gh pr view <n> --json reviewDecision,createdAt`. Keep it brief.
3. If the user passed `--post`: show the exact comment (the report plus your summary) and ask before posting. Then post
   one comment per epic with `gh issue comment <epic> --body-file <file>`.
