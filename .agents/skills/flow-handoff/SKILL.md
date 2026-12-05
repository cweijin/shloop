---
name: flow-handoff
description: When an issue needs a change outside its owner's area (another owner's folder, a shared contract, a new dependency), file an issue for that area's owner and mark the original issue blocked on it. Use when the user invokes $flow-handoff, or while working an issue that needs a change it must not make itself.
---

# Hand off a need to its owner

Input: whatever the user wrote after the skill name (for example `$flow-handoff #12 "needs a refundPolicy field on StoreView"`).

`WF` below means `node .agents/flow/scripts/wf.mjs`, run from the repository root. If that file does not
exist, use `node ~/.agents/flow/scripts/wf.mjs` instead (personal install).

1. Find the blocked issue. It is the `#n` in the input, or the issue of the current branch (`WF check-scope` prints
   the branch). Read it with `gh issue view n`.
2. Read `.agents/flow/workflow.json` and its `rules`. Find which files must change and who owns them (the member whose
   `areas` match). If the area is a gatekeeper area, follow the project's rules for it (for example "add fields,
   never rename or remove").
3. Write a handoff file in a temp folder outside the repo (`${TMPDIR:-/tmp}`). It is one JSON object in the flow plan format (`title`, `owner`, `area`,
   `context`, `acceptance`, optional `verify`; see `plan-format.md` in the flow-plan skill's folder):
   - Ask for the smallest change that unblocks the work, and say exactly what it is (the field, its type, the
     endpoint, the function signature).
   - Say why it is needed and what the blocked issue will do with it.
   - Suggest a fake, fixture or stub the blocked issue can use meanwhile, if there is one.
4. Run `WF handoff --from <n> <file> --dry-run`. Then show the user the new issue's title, owner, and body.
5. If the user started this skill, ask before creating the issue. If you got here from inside `$flow-work`, the user
   already approved that run, so go ahead.
6. Run `WF handoff --from <n> <file>`. It creates the issue (in the same epic), adds `Depends-on: #new` to the blocked
   issue, labels it `status:blocked`, and comments on it.
7. Report the new issue's link and owner. Tell the user that `$flow-work` will pick the blocked issue up again once
   the new one is closed.

Never make the change in the other owner's area yourself.
