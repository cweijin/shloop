# `.agents/flow/workflow.json`

This is the only file that differs between projects. Commit it, because worktrees and teammates read it from git.

| Key | Default | Meaning |
|---|---|---|
| `tracker` | `"github"` | Only GitHub (through `gh`) for now |
| `repo` | the repo `gh` sees | `"owner/name"`, to point at another repo |
| `rules` | `[]` | Docs every agent reads before planning or working (AGENTS.md, architecture) |
| `verify` | none | The command that must pass before a PR. Issues can override it in their `Verify:` line |
| `baseBranch` | `"main"` | Branches start here and PRs target it |
| `branch` | `"{member}/{issue}-{slug}"` | Branch name template. `check-scope` reads the member and issue back from it, so keep `{member}` and `{issue}` |
| `maxParallel` | `3` | The most issues run at the same time in one `$flow-work` |
| `dependencyMode` | `"wait"` | `"wait"`: an issue starts only after its dependencies are merged. `"stack"`: it may branch off the dependency's open PR (faster, but needs rebasing when that PR changes) |
| `shared` | `[]` | Globs anyone may edit without a handoff |
| `members.<key>.handle` | none | GitHub login, used to work out who you are |
| `members.<key>.areas` | none | Globs this person owns. `folder/` or `folder` means everything under it |
| `members.<key>.gatekeeper` | `[]` | Owned areas that others depend on (contracts, schemas). `$flow-plan` puts changes there first |

Ownership is shown on issues by the `owner:<key>` label. If an issue has no label, the owner is inferred from its `Area:`.

For testing you can set `FLOW_LOGIN=<github-login>` or `FLOW_MEMBER=<key>` to act as someone else.
