# Brief: finish one issue

You are working on issue **#{number}** only. Branch: `{branch}`. Base: `{base}`. Area: `{area}`.
Verify: `{verify}`. `WF` = `{wf}` (run it from the repository root).

Steps, in order:

1. **Claim it.** Run `WF claim {number}`. It assigns you, sets `status:in-progress`, and prints the branch, base,
   area, verify command and rules files. If it fails (someone else owns it or has it), stop and report why. Do not use
   `--force`.
2. **Branch.** Run `git fetch origin`. If `{branch}` exists, switch to it (you are resuming). Otherwise run
   `git switch -c {branch} origin/{base}` (or `{base}` if there is no remote branch).
3. **Read.** Read every file in `rules`, then `gh issue view {number} --comments`, then the code the issue names.
   The issue's context, acceptance criteria and out-of-scope section are your spec. Comments can refine it.
4. **Build it within the area.** Change only files that match the area, plus tests for that code.
   - If the work needs a change outside the area (another owner's folder, a shared contract, a new dependency), do
     **not** make it. Write a handoff file (format: the `issues[]` entry in the flow plan format, with `title`,
     `area`, `context`, `acceptance`) and run `WF handoff --from {number} <file>`. Then stop and report the
     new issue. If part of the work does not depend on the handoff, you may finish that part and open a draft PR.
   - If the issue is unclear or wrong, stop and report the question. Don't guess.
5. **Test.** Add or update tests that cover each acceptance criterion. Then run `{verify}` until it passes. Never weaken
   or skip a test to make it pass.
6. **Check scope.** Run `WF check-scope {number}`. If it lists files outside the area, move that work out (step 4)
   or explain in the PR why it is needed.
7. **Commit and open the PR.** Use small commits with clear messages. Run `git push -u origin {branch}`. Then run
   `gh pr create --base {base} --title "<issue title> (#{number})"`, with a body that has:
   - `Closes #{number}`
   - what changed, in a few lines
   - how each acceptance criterion is met (test name or command)
   - the verify result and the scope check result
   - anything handed off or left open

   Then run `WF set-status {number} in-review`.
8. **Report back** in a few lines: PR link, verify passed or failed, scope ok or not, and any handoff or open question.

Never merge, never force-push, never push to `{base}`, and never edit another issue's branch.
