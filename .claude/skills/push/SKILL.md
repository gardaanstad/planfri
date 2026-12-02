---
name: push
description: Commit this worktree's changes and land the branch with scripts/land.sh, on main or the long-lived branch it was made from (its .land-branch file).
disable-model-invocation: true
---

The user asked you to commit and push. Don't ask for confirmation.

The branch lands on main, unless the worktree has a `.land-branch` file: then it lands on the branch that file names (e.g. `industrial-redesign`). Call that branch the target. Don't pass `land.sh` a branch or edit `.land-branch` unless the user names another target.

1. If `git status --short` shows changes: run lint, typecheck and the specs that cover them (see "Testing" in AGENTS.md), fix any failures, then commit everything with a message describing the change. Nothing to commit and nothing ahead of `origin/<target>`: say so and stop.
2. Run `scripts/land.sh`. On exit 1, do what its last lines say, then run it again. Repeat until it exits 0.
3. Clean up as "Landing" in AGENTS.md says: settle your T3 thread, then remove your worktree and branch.
4. Reply with one line: the commit SHA it landed at and the target branch, plus any spec that failed and passed on a rerun (flaky). Nothing else.
