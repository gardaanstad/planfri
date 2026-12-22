---
name: push
description: Commit this worktree's changes and land the branch with `bun run land`, on main or the long-lived branch it was made from (its .land-branch file).
disable-model-invocation: true
---

The user asked you to commit and push. Don't ask for confirmation.

1. Run `bun run land "<a message describing the change>"` with `run_in_background`, call `t3_background_wait` with its task ID (load it with ToolSearch first), which keeps the thread from showing as Done while it lands, and end your turn; you're called back when it exits. It commits, rebases, checks and pushes. Don't pass it a branch or edit `.land-branch` unless the user names another target.
2. On exit 1, do what its last lines say, then run it again, waiting the same way.
3. On exit 0, settle your T3 thread (`t3_thread_organize`, `action: "settle"`), which removes the worktree, and reply with one line: the SHA it landed at and the target, plus any test it called flaky.
