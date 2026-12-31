# Entries beside the map

There are no pages to read apart from the map. A developer, a plan, a
place or a category, the lists of places, categories, developers and
plans, and Tall are **entries** (`lib/entries.ts`): each a panel in the
sidebar on desktop, a drawer on phones (`EntryPanel`), at its own address
(`/utvikler/<navn>`, `/plan/<navn>`, `/sted/<navn>`, `/kategori/<navn>`,
`/steder`, `/kategorier`, `/utviklere`, `/planer`, `/tall`), which the
server renders with the panel open for search engines and link previews.
One opens from the search (its own rows under "Utviklere", "Planer",
"Kategorier" and "Oversikter"; a place with projects opens its entry as
the map goes there; with nothing typed, "Sist åpnet", on desktop "Flest
prosjekter", and the lists), from the list's foot ("Utforsk: Steder ·
Kategorier · …"), the welcome, and any link to it: a project's place,
category, developer and plans, an entry's shares and foot. An entry on
top has Søk in its header ("/" too): the search on a sheet of its own
over the panels, back to the entry by its arrow or Escape, a pick
opening in the entry's place. Back to an entry brings its scroll and
order back, and to a project its scroll; opened, focus goes to its heading. The panel paints first
and the map follows (its marks a deferred value, its fit after the
frame). Over the project it was opened from, it comes back to that project
as it closes; a project opened from it lies over it, and closing that
comes back to the entry. While a developer's, plan's, place's or
category's entry is open, the map shows its projects alone, framed (a
place: the place), and goes back to where it was as it closes, but stays
on a place one leaves for the list. Its panel, its projects first in
weight: the title (`panelTitle`) after its mark (a developer's logo, else
its initials on a tone, `DeveloperMark`: the logo on a square tile of its
own, white or its own ground, the same in both themes; a category's
icon); one muted line of what it is and what holds it (a city's county, a
subcategory's main), dots between, none for a list or Tall, whose title
says it; a place's "Følg Oslo" / "Følger Oslo" (`FollowPlace`, a
`keptButton` with a bell), for alerts of what's new there; how its projects stand (`StatusShare`: a bar shared out in the
statuses' colours, from proposed to done, and under it each one's dot, how
many and its name, two by two where narrow); its figures
(`FigurePlate`: two side by side, of three the first across both): what
they cost, a median change only where three or more have moved, fewer
said in words in a cell of their own ("Endringer: Budsjett +50 % for 1
av 2"); how its projects share out, quietly (`EntrySections`: columns as
the index's, a small muted heading, five names with their counts, then
"Vis alle 13", each a link to its entry; a main category by its
subcategories, a subcategory by what else its projects are, "Også i",
neither listing itself); its projects with their timelines
(`ProjectTimelines`), their heading, sort and axis staying at the top as
they scroll; and a quiet foot linking the lists.

**Lesemodus** (`reading-mode.tsx`) is the quicker, lighter way through
them, never the default: switched on from an entry's header
(`BookOpen`), a project's ⋯ menu, the account's card or the settings, it's a plain page. One
bar across the top (`data-reading-nav`, under a hairline): the mark and
name, the search (its results over whatever is open), then "Vis kartet",
Lagret, Varsler, the settings and the account; no card under the sheet,
no blurs (headers on the surface), no shadows or rounded sheet. Under it
the list or the open panel, in a column down the window, 48rem wide,
every line's text and marks on its edges, washes reaching past them: the
logo and the account's name, the heading and the first chip, the place's
and the sort's chevrons, the axis, the cards (`data-reading`,
globals.css); the map
is put away and comes back framed on what's open. It is instant: no
panel pops in or out, no sheet slides, nothing fades or eases
(`data-instant`, and `reducedMotion()` says so, `lib/media.ts`), the
panels' code loads as the page has. Only what a finger lets go of goes on
from there, away or back (`goesOn()`, `data-let-go`): a page pulled down,
a modal sheet, a photo. The same addresses, panels and
history. A panel is closed by going back: an arrow before its title in
place of the ✕. The keys that scroll a page scroll what's on top wherever
focus is, and so does a wheel over the bar and the headers. A header gets
a hairline under it once anything has
passed under it (`data-scrolled`, there being no blur to say so). An
entry has its trail over its lead ("Oversikt › Steder › Akershus"). The list is the projects' rows with timelines
(`ProjectTimelines`; its heading, filters, chips and axis staying at the
top) under an index (`WikiIndex`): the places,
categories, developers and plans with most projects, a column each of
names with their counts at the end (three on a narrow page), the list of
them all under each, Tall below; "Sted" filters the list. Rows
fold onto one line and figures sit three across where the column has
room (container queries, `@2xl`). The choice holds in the browser (a
cookie), so the server renders it so and the map isn't loaded until
asked for. "Nær meg", with no map to go to, narrows the list to the place
one is in, or from the search opens it; the settings leave out the list's
views and the legend. On phones, the dock stays over everything, a bar along
the screen's foot, with "Vis kartet" (`Map`) in it, and the panels are flat
pages over it: no grip, no rounded top, no shadow, the photo that leads a
project whole under its arrow and ⋯. The search rises as a page of its own.
The list scrolls and stays where it is (`fixed`). A page
pulled down from its top goes back, and what it parts from is the page it
goes back to, scrolled as it was: the list, or the entry or project it was
opened from, kept under it (`useTrail`). Logging in,
`/konto`, Personvern and Åpne data stay on a card (`AuthShell`).

## Components

- **An entry** (`EntryPanel`, see [Entries beside the map](#entries-beside-the-map)): its
  sections under `text-heading` heads over a hairline (`SectionHead`), a
  sort at the end of its projects' head (Status, Byggestart, Ferdig,
  Budsjett, Alfabetisk); its shares in quiet columns (two in the sidebar,
  three across a page): a share's row, the whole of it a link
  (`rowWashTight`), its name and how many in muted figures, what they cost
  on hover; past five, "Vis alle 13". A list's rows
  (Steder, Kategorier, Utviklere, Planer) on one line: mark, name, how
  many projects, what they cost; a county's cities and a main category's
  subcategories indented under it; past twenty, a field to filter them,
  and Utviklere and Planer a sort (Flest prosjekter, Størst budsjett,
  Alfabetisk). In the sidebar's width, Tall's tables leave
  out a row with nothing moved, main categories aside. Rows that are links take `rowWash` (`rowWashTight` with no
  hairlines between, as the index's).
- **Projects' timelines** (`phase-bars.tsx`): a programme's sections
  (`ProgrammeSections`) and an entry's projects (`ProjectTimelines`) as a
  small Gantt chart, each row a link washing as list rows do, its bar
  (`PhaseBar`) along one axis the rows share (`TimeAxis`): each stretch in
  its phase's colour, what lies ahead at 40%, a dot where it was done and
  a ring where it's due, today a hairline across it, each stretch naming
  itself on hover. A bar never says other than the status does: a step
  passed with no date is placed between those that have one (its tooltip
  leaves the year out), and one still ahead starts no sooner than now. An
  entry's
  project is a compact card (`rowWash`): the title (`text-item`) with its
  budget at the end, a muted line of its status's dot, when it's done and
  where, then its bar across the card; the axis over the list (under it
  too past eight), twenty years back and fifteen ahead at most. Cards off
  screen skip layout and paint
  (`content-visibility`); each card's row reaches as far as its wash, so
  the containment doesn't cut it, its hairline the card's own. The
  heading, sort and axis stick under the panel's header (`-top-1`: sticky
  offsets count inside the scroller's padding, which clears the header).
