---
name: flow-queue
description: Show what is ready, in progress, in review and blocked for a person, an epic or a label, and what to run next. Use when the user invokes $flow-queue or asks what they (or someone) should work on, or what is blocked.
---

# Queue

Targets: whatever the user wrote after the skill name (none means `@me`: issues labelled with your `owner:` label or assigned to you)

`WF` below means `node .agents/flow/scripts/wf.mjs`, run from the repository root. If that file does not
exist, use `node ~/.agents/flow/scripts/wf.mjs` instead (personal install).

1. Run `WF queue <targets>` (without `--sync`). Show its markdown output to the user as it is.
2. Under it, add at most three lines of your own:
   - what to start next, and whether those issues can run in parallel (different areas)
   - blocked issues the user could unblock themselves, or whose blocker belongs to someone else (name the owner)
   - issues without an `Area:` or owner that need fixing before agents can take them
3. If the user passed `--sync`, or the output says status labels are out of date, run `WF sync <targets> --dry-run`.
   Show the changes and apply them with `WF sync <targets>` only if the user agrees.

This skill only reads, apart from the optional sync. Don't claim or change issues here.
