---
name: nvm
description: Abandon this worktree - settle the T3 thread and remove the worktree and branch. No review, commit or push.
disable-model-invocation: true
---

Never mind: the user is dropping this work. Don't review, summarise, finish, test, commit or push it. Just clean up, fast.

1. Check nothing would be lost: `git status --short; t=$(cat .land-branch 2>/dev/null || echo main); git fetch -q origin "$t" && git log --oneline "origin/$t..HEAD"`. If either prints anything, list it in one line and ask whether to discard it; stop unless yes.
2. Settle your T3 thread with `t3_thread_organize` (`action: "settle"`), if available.
3. Remove worktree and branch (add `--force` to `worktree remove` only if the user agreed to discard changes): `branch=$(git branch --show-current); wt=$(git rev-parse --show-toplevel); main=$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)"); bun scripts/preview.ts stop; git -C "$main" worktree remove "$wt" && git -C "$main" branch -D "$branch"`
4. Reply with one line: the removed branch.
