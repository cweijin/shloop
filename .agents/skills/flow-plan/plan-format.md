# Plan file format

`wf create-plan <file>` reads this JSON:

```json
{
  "epic": {
    "title": "Merchant approves bundles from the dashboard",
    "body": "## Goal\nOne paragraph: what is true when this epic is done, and why.\n\n## Notes\nLinks, decisions, risks."
  },
  "issues": [
    {
      "key": "contract",
      "title": "Contracts: add ProposalApproval type and agent.proposal.approved event",
      "owner": "wei-jin",
      "area": ["server/src/contracts/**"],
      "dependsOn": [],
      "context": "Why this is needed, what to add, where to start (files, functions), links to docs.",
      "acceptance": [
        "ProposalApproval and EVENTS.agentProposalApproved exist in contracts/index.ts",
        "Only fields are added; nothing is renamed or removed",
        "A fixture contracts/fixtures/approval.json exists"
      ],
      "outOfScope": "The UI and the agent handler (#ui, #agent).",
      "verify": "npm run verify"
    },
    {
      "key": "agent",
      "title": "Agent: approve endpoint sends the proposal to A/B",
      "owner": "brian",
      "area": ["server/src/agent/**"],
      "dependsOn": ["contract"],
      "context": "…",
      "acceptance": ["…"]
    },
    {
      "key": "ui",
      "title": "Dashboard: approve / reject buttons on the proposals page",
      "owner": "wing-yi",
      "area": ["web/app/proposals/**", "web/components/Nav.tsx"],
      "dependsOn": ["contract"],
      "context": "Start against the fixture contracts/fixtures/approval.json so this does not wait for the agent issue.",
      "acceptance": ["…"]
    }
  ]
}
```

## Fields

| Field | Required | Notes |
|---|---|---|
| `epic.title` | yes, for a new epic | The issue is created with the `epic` label |
| `epic.body` | no | Goal, notes. A checklist of the issues is added under it |
| `epic.number` | instead of `title` | Adds the issues to an existing epic |
| `issues[].key` | yes | Short, unique within the file. Used only in `dependsOn` |
| `issues[].title` | yes | Start with the area, as in "Agent: …". It becomes the branch slug |
| `issues[].owner` | recommended | A member key from `workflow.json`. Left out, it is inferred from `area` |
| `issues[].area` | recommended | Globs this issue may change. A folder like `web/app/x` means everything under it. Without an area the issue runs alone and cannot be scope-checked |
| `issues[].dependsOn` | no | Keys from this file, or `"#123"` for existing issues |
| `issues[].context` | yes | Markdown. The brief an agent works from |
| `issues[].acceptance` | yes | A list of things a test or command can check |
| `issues[].outOfScope` | no | What not to do here, and where it is done instead |
| `issues[].verify` | no | Defaults to `verify` in `workflow.json` |

## What the created issue looks like

```markdown
<context>

## Acceptance
- [ ] …

## Out of scope
…

## Workflow
Epic: #40
Area: server/src/agent/**
Depends-on: #41
Verify: npm run verify
```

The `## Workflow` block is what `$flow-work`, `$flow-queue` and `$flow-status` read. People may edit it by hand.
Keep the four `Name: value` lines.
