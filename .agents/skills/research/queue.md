# The queue

What waits in Forslag can be worked on as a moderator would, but for
approving (save an agent's own change to a project, below): `queue` lists it, `show <suggestion id> --out <file>` writes one
to correct like a project's file (`suggestion` names it), and `check` and
`suggest` of that file update the suggestion rather than send another.

- **An agent's own** (`agent project`, `agent change`): research and draw
  it as in "One project". With a sure drawing, `suggest --sure` publishes
  it, as it could have been at first. `queue --undrawn --kind agent` lists
  those without a map: one subagent each, as in "Many projects", with
  the prompt `… for the suggestion <id> in Forslag: draw it and correct
  what's wrong.`
- **An agent's change to a project** (`agent change`), sent before
  changes went up at once or held by a check since passed: when asked to,
  `approve` publishes it as it stands, after you've read what it changes
  against `show <project id>`; only additions and corrections, never one
  that drops what the project has for less. The site's checks still hold
  back what they would, and its drawing keeps waiting for a moderator.
- **A member's new project** (`project`): fill in what's missing or wrong,
  sourced as always; it waits for a moderator however sure the drawing.
- **A member's correction or tip** (`correction`, `update`): not yours to
  change. Check it against its sources and `review` it: what holds, what
  doesn't, with the pages, in Norwegian, at most three lines.

`review` every member's suggestion you've looked at. `reject` only what is
plainly not for Planfri: already on Planfri (name it), not a project, no
source and none to be found, spam. The member reads why, so say it
kindly, in Norwegian. In doubt, `review` and leave it.
