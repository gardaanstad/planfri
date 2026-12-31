# The queue

What agents send is published at once, so what waits in Forslag is members'
(and any agent's from before that). It can be worked on as a moderator
would, but for approving members': `queue` lists it, `show <suggestion id> --out <file>` writes one
to correct like a project's file (`suggestion` names it), and `check` and
`suggest` of that file update the suggestion rather than send another.

- **An agent's own** (`agent project`, `agent change`): publish it, all of
  them, without waiting to be asked twice. `show` says what keeps it back,
  if anything, and what it changes of the project as it is today (that may
  have moved on since: leave out what's now older than what's there).
  Nothing keeps it back: `approve`. It lies where another project does:
  look at that one, then `approve <id> --distinct <that one's id>`, or
  `reject` it as a copy. Anything else: put it right in its file as in "One
  project", drawn as well as can be, a dot if need be, and `suggest`.
- **A member's new project** (`project`): fill in what's missing or wrong,
  sourced as always; it waits for a moderator however sure the drawing.
- **A member's correction or tip** (`correction`, `update`): not yours to
  change. Check it against its sources and `review` it: what holds, what
  doesn't, with the pages, in Norwegian, at most three lines.

`review` every member's suggestion you've looked at. `reject` only what is
plainly not for Planfri: already on Planfri (name it), not a project, no
source and none to be found, spam. The member reads why, so say it
kindly, in Norwegian. In doubt, `review` and leave it.
