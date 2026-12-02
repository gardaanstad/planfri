---
name: z-cleanup
description: Settle this T3 thread and remove the worktree and its branch, without committing or pushing.
disable-model-invocation: true
---

The user asked you to clean up this worktree. Don't commit, don't run `scripts/land.sh`, don't push.

1. Make sure nothing would be lost. Run `git status --short` and `git fetch origin <target> && git log --oneline origin/<target>..HEAD`, where the target is the branch named in `.land-branch` if the worktree has one, else main. If either shows anything, list it and ask whether to discard it; stop unless the user says yes.
2. Clean up as "Landing" in AGENTS.md says: settle your T3 thread, then remove your worktree and branch. If the worktree removal refuses because of changes the user agreed to discard, add `--force`.
3. Reply with one line: the branch that was removed.
