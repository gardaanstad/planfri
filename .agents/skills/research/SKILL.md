---
name: research
description: Research Norwegian infrastructure or building projects, current or historical, on the web (dates, phases, milestones, developer, budget, a quotable description), draw them from OpenStreetMap and Kartverket with the research script, and publish them on Planfri as "Agent", with no review first. One project ("$research dobbeltspor moss"), many ("$research Find any missing large infrastructure projects in Norway", "$research archive: railways opened 1990–2010"), cross-sections of streets and roads (gatesnitt, tverrprofil) added or corrected ("$research Go through projects with no cross section and add accurate cross sections"), map drawings of what's built (karttegning: an interchange, a square, crossings, trees) drawn from its plan ("$research draw the new interchange on E18 Lysaker"), or what waits in Forslag ("$research draw the queue's projects without a map", "$research review members' suggestions"). Use when the user writes `$research …` or `/research …`.
---

# Research for Planfri

Each project found goes to Planfri as "Agent", drawn: you name what its
line or area is made of (OpenStreetMap, the developer's map data, a plan
drawing) and the research script builds it, grades it and draws a preview
you look at. Everything you send, new or corrected, is **published at
once**; no moderator stands between, though they look over what went up and
can take it back. So nothing is left for one to settle: you decide, with
what the sources give.

**On the map and about right beats exact and unsent.** A drawing may be
approximate: a plan traced by eye, a line through the places it passes, a dot in the right
part of town. Use the best one there is to be had in reasonable time, and
send it. A project isn't dropped for want of an exact line, a budget or a
photo.

**Facts still come from pages.** Every value needs a page you opened this
session; a key left out costs nothing. Never fill a gap from memory. Where
sources disagree, pick the likelier (see step 3) and say so in the note.

`bun scripts/research.ts <command>`, always on the live site
(www.planfri.no), never the local database:

| Command | Does |
| --- | --- |
| `find <words> [--place <county or city>]` | Planfri's projects that match, with ids. `--without-sections`, words or none: the streets and roads that show no cross-section yet |
| `show <id> --out <file>` | One project as research JSON, every value with its page, written to a file to correct in place |
| `read <url>… [--links] [--grep <word,word>]` | Pages' text, verbatim. `--links`: subpages, and the plan documents and case files it links to on any site. `--grep`: only paragraphs (and links) holding a word (`byggestart,åpn,ferdig,kostnad,vedtatt`), for long pages |
| `nb <words> [--from <year>] [--to <year>] [--kind aviser\|bøker]` | The National Library's scans that hold the words (a name in `"quotes"`): newspapers, books, the Storting's papers, each with what it says and its page's address, which `read` opens |
| `osm <name> [--near <place>]` | What OpenStreetMap has by a name, each with its `drawing` |
| `layers <words>` | The developer's own map data: public map layers (ArcGIS) and Statens vegvesen's road projects (NVDB), each with its `drawing` |
| `plan <url\|file> [--page N] [--crop x0,y0,x1,y1] --out <png>` | A plan drawing (PDF of any size, or image) with a grid in its pixels, to read spots off. `--find <words>`: the pages that hold them; `--text [--page N]`: a page's text (PDFs `read` can't open); `--pages --out <png>`: small pictures of a dozen pages |
| `map <place>… [--km 1] --out <png>` | Kartverket's map around places with a grid in its pixels, for control points or tracing |
| `street <project id> [--at <place>]…` | A project's street as it lies today, stretch by stretch: its strips off OpenStreetMap with the widths Statens vegvesen has measured, and the streets that cross it. `--out <png>`: its line on the map with its distances marked, all of it or round the `--at` |
| `draw <file\|project id> [--at <place>] [--reach <m>] [--section] [--plan] [--air] [--map]` | A file's `mapDrawing` worked out and pictured from above over today's streets, or a project's as it stands, with what looks wrong in it; beside the plan drawing, an aerial photo or Kartverket's map. See [map-drawing.md](map-drawing.md) |
| `inks <url\|file> x,y… [--page N]` | The colours a plan drawing is drawn in at spots |
| `photos <url> [--out <jpg>]` | The pictures a page shows, each with its `url`, `source` and `credit` (a Wikipedia article's or Commons file's with author and licence), and a numbered sheet of them to look at |
| `logos [<developer>…] [--missing] [--site <url>] [--out <png>]` | The developers Planfri's projects name and which have a logo; for those named, finds their logos and draws them numbered on a sheet; see **Logos** |
| `logo <developer>=<number> …` | Puts the logos picked on Planfri, at once |
| `check <file>` | Checks the file, mends small slips in it, builds the drawing and prints its grade and preview |
| `suggest <file> [--note "…"] [--replace]` | Publishes it, if it passes |
| `feedback` | What moderators turned down lately, and why |
| `queue [--kind agent\|project\|correction\|update] [--undrawn]` | What waits in Forslag, members' and agents', with ids |
| `show <suggestion id> --out <file>` | One waiting: a new project or an agent's as research JSON to correct in place; a correction or tip as text |
| `review <suggestion id> "<text>"` | Your assessment of a member's, for the moderator who reviews it |
| `reject <suggestion id> "<why>"` | Turns it down |
| `approve <suggestion id>… [--distinct <project ids>]` | Publishes agents' own waiting in Forslag, as they stand |
| `finish` | Ends the run (see below) |

## Many projects

When the request names a kind of project rather than one:

1. Run `feedback`; don't send again what moderators turned down, for the
   reason they gave.
2. Search the web for candidates (all queries in one turn). Keep the ones
   that fit; name each by its established name.
3. `find` each on Planfri (several in one Bash call, joined by `;`). Drop
   those already there, unless the user asked to update them; then pass
   the id on.
4. Start one subagent per project, all in one message: `Agent` with
   `subagent_type: "general-purpose"`, `model: "opus"`, `effort: "medium"`,
   in the foreground. Prompt, nothing more:
   > Follow "One project" in .agents/skills/research/SKILL.md for: <name>
   > (<developer, place, if known>). <"New on Planfri." | "On Planfri as
   > <id>: correct only what's missing or wrong.">
5. Reply in the user's language with short lists, no process:
   **Publisert** (title — link, and a clause when its drawing is only
   approximate) and **Ikke sendt** (title — why: already on Planfri, not a
   project, …). Include the candidates dropped in step 3.
6. If projects went up, give their developers without one a logo (see
   **Logos**), all in one go. Then run `finish` last, after the reply is
   written.

Cross-sections for many ("go through projects without one") has its own
steps: see [cross-sections.md](cross-sections.md) § Many.

An archive (projects done long ago: "railways opened 1980–2010") is the
same, in batches of at most 12 subagents at a time. Their timeline ends
`completed` with `now`; the built line is in OpenStreetMap. See **Long ago**.

## One project

Done by you for a single project, or by a subagent. A subagent starts no
subagents and reads nothing else in the repository, but
[plan-drawing.md](plan-drawing.md), [cross-sections.md](cross-sections.md),
[map-drawing.md](map-drawing.md) or [queue.md](queue.md) when its project calls for it. Keep files in a folder of the scratchpad named for this
project alone (its suggestion or project id, else its title's slug):
subagents share one scratchpad, and a plain `e39.json` is another's file
overwritten.

1. `find` it on Planfri. If it's there, `show <id> --out <file>`: that
   file is what Planfri has. Research only what's missing, outdated or
   wrong, and change only that in the file; what you leave stands as it
   is and isn't checked again. If it isn't there, you'll write a new file.
   For a suggestion waiting in Forslag, `show <its id> --out <file>`
   instead, and the same holds.
2. Search once, all queries in one turn: the name, the developer's page,
   Wikipedia, recent news. Settle which project is meant. If the words fit
   several (stages of a corridor), take the best and say so in the note.
3. Read the pages that matter in one call: `read <url> … [--links]`, then
   subpages (`Framdrift`, `Historikk`) in one more. Prefer the developer,
   then public decisions (regjeringen.no, stortinget.no, the
   municipality), then Norwegian Wikipedia, then news. Never take dates or
   quotes from search snippets. When sources disagree, take the
   developer's newest. WebFetch only for what `read` can't (PDF,
   JavaScript pages), checking its quotes yourself.
4. Write the JSON (below) with a `drawing` (see **Drawing**) and
   `photos` (see **Photos**), and run `check <file>`. It mends small slips in the file itself (order,
   punctuation) and lists the rest, each with what to do; fix those and
   check again. Open the previews it prints (Read the PNG, and the photos'
   sheet).
5. `suggest <file> [--note "…"]`, once the preview shows the right thing
   in about the right place, whatever its grade. It's published, or refused
   with what to put right: put it right and send it again, giving way where
   you must (leave out a date that has passed, set `city` to where it lies,
   draw a dot). Never leave it at a refusal.
   (`--local` targets this worktree's dev server, for testing.)
6. Reply with one line: `Publisert: <title> — <url>[, <what to know>]` or
   `Ikke sendt: <title> — <why>`.
   Alone with the user, add an open consultation's deadline if any. Never
   repeat the JSON or sources.
7. Alone with the user, give a published project's developer a logo if it
   has none (see **Logos**), then run `finish` last. A subagent does
   neither.

`suggest` refuses a change that changes nothing, and one about a project
an older suggestion of the agent's still waits for; `--replace` sends yours
in its place, so only when yours holds all the waiting one had that you
still find right.

`finish` removes the run's worktree and branch (stopping its dev server) so
the thread can be settled; it keeps a main checkout or a worktree with
changes or commits of its own. Run nothing after it.

## Long ago

For what was built before the web, `nb '"<name>" åpning' --from <the year it
opened> --to <the same>` finds the papers of those days: the opening, what it
cost, who built it, when work began (search those years too, and the
Storting's papers: `nb '"<name>" stortinget'`). They date steps, events and
budgets better than Wikipedia; prefer them where the two differ, and give the
page's address as `source`. The text is read by machine: check a number or
date that looks odd against another paper, never quote it (no `body`, no
`description`), and never take its pictures. A paper from before the event
says what was planned, not what happened.

An event that says how it fared since (closed, rebuilt, doubled) belongs too.
The established name today is the title, and what it was called goes in an
event when it changed.

## The queue

Working on what waits in Forslag (`queue`, `review`, `reject`, `approve`,
or `suggest` on a suggestion's own file): read [queue.md](queue.md) first.
What you may change, publish or only comment on depends on whose suggestion
it is.

## Drawing

`drawing` names what the line or area is made of; never write coordinates
you didn't read off a source or a picture. Try, in order:

1. **OpenStreetMap**: `osm <name> [--near <place>]` lists what it has by
   that name, each with the `drawing` that takes it and any Planfri project
   along it. Try the project's name, then its line's or tunnel's
   (`Romeriksporten`). OSM's servers are often busy: a first lookup can
   take a minute; a lookup again is quick.
2. **The developer's map data**: `layers <words>` (the project's or the
   developer's name for it). Nye Veier's, Statens vegvesen's and Bane NOR's
   own layers that name the project are the best there is. Old sketches and alternatives sit there too: check the
   layer's date and that it is the chosen alignment.
3. **A plan drawing** (see below): the plankart, an overview map in the
   planbeskrivelse, a situasjonsplan for a building.
4. **Traced on the map** (`map`), from the sources' words, when no drawing
   shows it.
5. `sketch` between the places it passes, for a line nobody has drawn yet
   (a proposal, a corridor), with enough places that it bends where it
   should.
6. `dot`, for anything with no line or outline to be had. This always can
   be done, so every new project has a drawing.

Take the first that comes out about right, and stop there: half an hour on
a plan drawing that won't fit is worse than the sketch.

A building or site is an area: the building (`building`) once OSM has it;
before that its property (`plot`) when the project fills it, or the
plan's own field or footprint (`plan` with `fill` or `area`) when it is
part of a larger property or spans several.

| `drawing` | For |
| --- | --- |
| `{ "osm": "r3200969" }` | A relation as it is: a railway or road route, or an area (multipolygon). |
| `{ "osm": ["w1", "w2"] }` | Ways: a line through them, or a closed way's area. |
| `{ "name": "Follobanen", "kind": "rail" }` | Every way of that name (tunnel and bridge names too). `kind`: `rail`, `metro`, `tram`, `road`, `cycle`, `power`, `any`; from the category when left out. `"near": "<place>"` keeps to around it; `"status"`: `built`, `construction` or `proposed` when the name covers several. |
| `… "from": "Lysaker", "to": "Sandvika"` | With `osm` or `name`: only the stretch between them. |
| `{ "follow": "road", "via": ["Lysaker", "Ramstadsletta"], "ref": "E18" }` | Along the network through places in order, keeping to ways of `ref` (road number) or `name`. For a stretch of a longer line, or a line OSM has no name for. Name the title's ends in `via`. |
| `{ "layer": "<…/FeatureServer/0>", "where": "parsell = 'E16 Skaret-Høgkastet'" }` | A map layer's features, as `layers` lists them; `where` picks the project's (`layers --fields <layer>` shows the fields). |
| `{ "nvdb": 1017729339 }` | A road project in NVDB, as `layers` lists it. |
| `{ "plan": "<url>", … }` | Traced on a plan drawing put on the map; see [plan-drawing.md](plan-drawing.md). |
| `{ "map": "<png>", "line": [[x, y], …] }` | Traced on a `map` picture (`"area"` for corners). |
| `{ "building": "<address>" }` | The building on an address (OSM). |
| `{ "plot": "<address or number>" }` | The property (Kartverket): a site not yet built. By address, or by number from the plan's documents (`"4067/15, Larvik"`, `"3909-4067/15"`); a list joins several. |
| `{ "dot": "<address>" }` | A dot there, when neither fits. Also a place by name (`"Bodø lufthavn, Bodø"`) or `[lat, lng]` from a source: a district, harbour or site with no outline to be had yet. A dot grades `sure`; put it in the middle of what the sources describe, and check the preview. |
| `{ "sketch": ["Sandvika", "Hønefoss"] }` | Straight between places: a line not in OSM yet (a proposal). |

A place is a station, town or junction by name; add the municipality when
it's several (`"Ski, Nordre Follo"`), or give `[lat, lng]` from a source.
An address comes from a source, with postcode or place (`"Kirkegata 3,
1530 Moss"`); `check` looks it up in Kartverket's register.

Before tracing a plan drawing, read [plan-drawing.md](plan-drawing.md):
finding its page, placing it on the map and tracing it.

`check` prints what it found (each place as it read it, the
municipalities), a **grade** and what keeps it from `sure`. Any grade is
published; it tells you what to look at, and moderators where to look first:

- `sure`: wholly from OSM, a trusted developer's layer, NVDB (or a
  building, plot or dot on its address), carrying the project's name or
  number (by any word for its kind: «Nore I kraftstasjon» is «Nore I
  kraftverk»; or routed between the ends its title names), of its category's
  kind, as built as its phase, in its `city`, and not where a project
  Planfri has lies.
- `likely`: about right. Look at what it says: often quickly fixed by
  naming it (`name`, `ref`), trimming it (`from`, `to`), or picking the
  right relation; if not, send it.
- `rough`: a sketch, or a drawing that fits the map badly. Send it when
  there's nothing better. It doesn't replace a drawing a project has.

What `check` refuses a drawing for is a mistake to mend, never its grade: a
shape that can't be drawn, one that lies elsewhere than `city` says, or one
where a project on Planfri lies.

The preview shows the drawing in red on Kartverket's map, Planfri's
projects in grey, a long line's ends (A, B) up close. It's right when it
runs where the sources say, ends where the title says, and its length
matches theirs, near enough.

When `check` says a new project lies where one on Planfri does, `show` that
one. The same project: send your changes to it instead. Another (the bridge
from 1957 beside the one planned, the tunnel an upgrade rebuilds, a second
stage on the same site): say so with its id in `distinct`, and send it.

A project on Planfri without a drawing (`show` says "not drawn"): add
`drawing` to its file. One it has is replaced by yours, so draw a project
anew only when its line is wrong or yours is plainly closer to the sources;
say in the note what was wrong. Its cross-sections move along.

## Photos

Give each project photos when there are good ones free to use: a new
project's with it, a project on Planfri's when it has none or only poor
ones. `photos` is a list, the cover first. Every photo has its `source`
(the page it's on) and `credit`; a project with no photo worth showing
gets none.

1. `photos <url> --out <jpg>` for the developer's project page, its news
   about the project, the municipality's, and the Norwegian Wikipedia
   article (in one Bash call, joined by `;`). Read the sheets it prints.
   Commons has more than the article shows: `photos` also takes a category
   (`https://commons.wikimedia.org/wiki/Category:<name>`) and a search
   (`"https://commons.wikimedia.org/w/index.php?search=<words>"`).
2. Pick, copying `url`, `source` and `credit` from its list as they stand,
   and `date` when it gives one.
3. `check` refuses a photo `photos` didn't find on its `source` today, one
   without a credit, one not free to use, and one too small; it draws them
   in order on one sheet. Look at it: the cover first, each showing the
   project. `suggest` copies them to Planfri.

**Where from**: the developer's or the municipality's own pages, and
Wikimedia Commons (a free licence, which `photos` shows). Never news
sites, picture agencies (NTB, Scanpix), stock, social media, Google Maps
or Street View: they aren't free to use, and `check` refuses them.

**The cover** shows the project finished:

- **Not completed yet** (proposed, planned, under construction): the
  developer's or architect's illustration of it finished (a
  visualisering), even when photos of the works exist; those go after it.
  With no illustration to be had, a photo of the works where they show the
  project taking shape (the tunnel face, the bridge's towers), else the
  place it'll be, as the developer shows it.
- **Completed**: a photo of the finished thing in use, seen whole or from
  where people meet it (a station's platforms, a bridge across its fjord,
  the road with traffic); the illustration only when no such photo is to
  be had.
- Landscape, at least 1200 pixels wide (`check` holds it to that), sharp,
  in daylight where there's a choice.
- Never a map, plan drawing, diagram or chart (the map shows where it
  is), a logo, a document's page, a portrait or people posing (a ground
  breaking, a ribbon cut), a picture with text laid over it, or a
  collage. Not another project's photo, nor a general picture of the
  town.

**Further photos**, up to four, each showing something the others don't:
the works under way, another phase (before, done), another part (a
station, a portal, the interior), another angle. No near copies.

**Credit** as the page names it (`Foto: Trond Isaksen / Bane NOR` →
`"Trond Isaksen / Bane NOR"`); a Commons file's author and licence, as
`photos` gives them (`"Ola Nordmann / CC BY-SA 4.0"`); when the page names
no one, its owner (`"Bane NOR"`). `alt` is a few words in Norwegian on
what a further photo shows (`"Sørportalen ved Ski"`); the cover's is the
title.

On a project from `show`, `photos` lists what it has: add yours, and put
yours first only when the cover is poor by the above (say why in the
note). Photos left out of the list stay where they were; research never
takes one away.

## Cross-sections

`crossSections` shows a street or road cut across, strip by strip, today's
and the planned: for projects drawn as a line. A wrong one looks as sure as
a right one, so before adding or correcting any, read
[cross-sections.md](cross-sections.md). `mapDrawing` draws what a section
can't show, a new square, a junction, an interchange, on the map itself; how
and when is in [map-drawing.md](map-drawing.md).

## The note

**The note** is for the moderator who looks it over: Norwegian, at most two short lines, no
links (they belong in the sources), only what they must know: what you
left out and why, a conflict and your pick, how rough an approximate
drawing is, other projects the words could mean, a cancellation. Usually
none.

## Logos

Planfri marks each developer with its logo, else its initials. Agents add
them, and they show at once, with no moderator. `logos --missing` lists the
developers without one; before finding or picking any, read
[logos.md](logos.md).

## Fields

All keys are optional but `planfri`.

| Key | Value |
| --- | --- |
| `planfri` | `2`. |
| `project` | The id of the project on Planfri it changes; `show` writes it. None for a new project. |
| `suggestion` | The id of the suggestion waiting in Forslag it updates; `show` writes it. |
| `programme` | `true` only when asked for a whole programme (InterCity Vestfoldbanen); it then has `sections` and no timeline. |
| `title` | Established name, ≤100 characters. Sections by their ends (`Sandbukta – Moss – Såstad`), named projects by name (`Fornebubanen`). No "Nytt dobbeltspor" or "Prosjekt" prefix. |
| `categories` | The most specific names below; a main only when no subcategory fits. Several only when it truly is several things. |
| `city` | `Oslo`, `Bergen`, `Trondheim` or `Stavanger` when within it, else its county below. |
| `district` | In a city its bydel or area (`Bjørvika`); else the municipality (`Moss`) or a line's ends (`Sandvika - Hønefoss`). Never a repeat of `city`. |
| `timeline` | The project's way, in order, as steps: `{ "phase", "date"?, "source"?, "now"? }`. See **Timeline**. |
| `events` | ≤8 milestones the steps don't cover, oldest first: `{ "date", "title", "body"?, "source" }`. Title in Bokmål, sentence case, ≤50 characters, no date (`Reguleringsplan vedtatt`, `Kontrakt signert med Implenia`); never a phase's start. `source`: the most specific page that dates it. `body`: one to three sentences verbatim from it, when it adds to the title. A step back or a restart is a step in `timeline`, not an event. |
| `consultations` | Høringer open now or closed in the past year, oldest first: `{ "title", "opened"?, "deadline", "by", "url", "body"? }`. `title` as the consulting body names it; `opened` `"YYYY-MM-DD"` or `"YYYY-MM"`; `deadline` `"YYYY-MM-DD"` (none stated: leave it out); `by` who consults; `url` the documents' page; `body` a verbatim quote. |
| `sources` | The pages facts are from: `{ "description", "budget", "developer", "plans" }`. A budget needs its page. A step's, event's or estimate's page is its own `source`. |
| `description` | **Never your own words** (but the estimate line below). One to three paragraphs verbatim from one page, the developer's or else Wikipedia, in Norwegian, ending at a sentence or paragraph; split by `\n\n`, then the source as its own paragraph: `(Fra Bane NOR)`, `(Fra Wikipedia)`. None in Norwegian: leave it out. |
| `developer` | The byggherre as commonly named (`Bane NOR`, `Statens vegvesen`, `Nye Veier`, `Oslo kommune`); in a joint project, the lead. |
| `budget` | `"4,2 mrd."` or `"850 mill."`: the developer's latest kostnadsramme or styringsramme, else the sum granted, its page in `sources.budget`. With none, an estimate may stand, unsourced: `"Est. 53,2 mrd. kr"`, with the description's last paragraph one line after `(Fra …)` (or the whole description): `Budsjettet er et anslag basert på …`. |
| `plans` | The plans that fund or start it, by name: `["NTP 2025–2036"]`, `["KVU Oslonavet"]`; their page in `sources.plans`. |
| `estimates` | Earlier stated figures, oldest first: `{ "budget": [{ "value": "2,9 mrd.", "date": "2017", "source" }], "completed": [{ "value": "2025", "date": "2017", "source" }] }`. The current one goes in `budget` or the `completed` step ahead. |
| `website` | The project's page at the developer, `https://`. Not news or Wikipedia. |
| `partOf` | The programme it's a stage of, as the developer names it. |
| `sections` | Only with `programme`: its sections in order along the route. |
| `related` | A few projects it hangs together with, named by a source. |
| `drawing` | What its line or area is made of; see **Drawing**. A new project always has one, but a programme never (its sections are drawn). |
| `distinct` | Ids of projects on Planfri lying where it does that you've looked at and are others: `["prosjekt-1a2b3c4d"]`. See **Drawing**. |
| `crossSections` | A street's or road's sections, today's and planned: `{ "name", "at", "toward", "before", "after", "source" }`. See [cross-sections.md](cross-sections.md). |
| `mapDrawing` | The place from above, over today's streets: `{ "source", "roads", "areas", "lines", "things", "stamps", … }`. See [map-drawing.md](map-drawing.md). |
| `photos` | The project's photos, the cover first: `{ "url", "source", "credit", "date"?, "alt"? }`. `url` the picture, as `photos` lists it; `source` the page it's on; `credit` whom it credits; `date` when it was taken or published (`"YYYY"`, `"YYYY-MM"` or `"YYYY-MM-DD"`); `alt` what it shows. See **Photos**. |
| `shape` | Only without a `drawing`: `"line"` for routes (roads, rail, tunnels, bridges, power lines), `"area"` for buildings, sites and districts. |

`check` and `suggest` check that every new source is a page you `read`
today and that quotes stand word for word in it.

### Timeline

`timeline` lists every step the project took and those planned ahead, in
the order they come. Each step:

- `phase`: `proposed` (idea, study, first proposal), `planned` (formal
  planning begun: planprogram, kommunedelplan, reguleringsplan or KVU),
  `construction` (byggestart: main works begun), `completed` (in use), or
  `shelved` (a proposal set aside: stopped, put on ice, "lagt på is", no
  one taking it further for now).
- `date`: when it began; `completed`'s when it was or is to be done.
  `"YYYY"` or `"YYYY-MM"` (a month only when given). A range takes its
  later year; vague wording leaves the date out, but not the step.
- `source`: the page that dates it. Every dated step has one; an undated
  step none.
- `now: true` on the step it's in now, and on no other.

The way it took decides the steps:

- Leave out a phase it never had: `proposed` when it had no proposal of
  its own (a rehabilitation, a stage of a decided programme) or you found
  none; `planned` only for upkeep straight to construction. Never the one
  it's in.
- A phase that came again is a step of its own, where it came: planned
  from 2010, shelved in 2015, planned again from 2022 is `planned`,
  `shelved`, `planned`. So is building halted and planned anew
  (`construction`, `planned`, `construction`), or a project done and
  rebuilt.
- Ahead of where it is, the steps as now planned: `construction` and
  `completed` with their dates when the developer gives them, undated
  when not. A proposal (`proposed` now) has no `completed` date; a shelved
  one has nothing ahead.
- Dated steps come in date order.

On a project from `show`, `timeline` replaces its timeline: edit the steps
in the file (move `now`, add a step, redate one with its new source), and
keep those that stand. `events` lists those it has, each by its `id`: to
correct one, change it in the file and keep the `id`, with the `source`
that says so and a `body` from that page (or none: what you leave out of
it goes). Add new ones without an `id`. Events left out of the list stay.

Categories (main: subcategories):

- `Samferdsel`: `Vei`, `Jernbane`, `T-bane`, `Sporvei`, `Kollektiv`,
  `Sykkel og gange`, `Havn`, `Luftfart`
- `Byutvikling`: `Byutviklingsområde`, `Bolig`, `Næring`,
  `Byrom og park`, `Skole`, `Helse`, `Kultur og idrett`, `Forvaltning`
- `Annet`: `Kraftproduksjon`, `Strømnett`, `Fjernvarme`, `CO₂-lagring`,
  `Drikkevann`, `Avløp`, `Overvann`

Counties (since 2024; Oslo is a city): `Akershus`, `Østfold`, `Buskerud`,
`Vestfold`, `Telemark`, `Agder`, `Rogaland`, `Vestland`,
`Møre og Romsdal`, `Trøndelag`, `Innlandet`, `Nordland`, `Troms`,
`Finnmark`.

Example, made up: proposed in 1998, planned from 2012, set aside in 2015,
planned again from 2019, under construction since 2021, due in 2030.

```json
{
  "planfri": 2,
  "title": "Nordby – Sørby",
  "categories": ["Jernbane"],
  "city": "Østfold",
  "district": "Nordby - Sørby",
  "timeline": [
    { "phase": "proposed", "date": "1998", "source": "https://no.wikipedia.org/wiki/Nordbybanen" },
    { "phase": "planned", "date": "2012", "source": "https://www.banenor.no/prosjekter/nordby-sorby/historikk/" },
    { "phase": "shelved", "date": "2015-03", "source": "https://www.regjeringen.no/no/aktuelt/nordbybanen-utsettes/" },
    { "phase": "planned", "date": "2019", "source": "https://www.banenor.no/prosjekter/nordby-sorby/historikk/" },
    { "phase": "construction", "date": "2021-06", "source": "https://www.banenor.no/nyheter/byggestart-nordby-sorby/", "now": true },
    { "phase": "completed", "date": "2030", "source": "https://www.banenor.no/prosjekter/nordby-sorby/" }
  ],
  "events": [
    { "date": "2019-03", "title": "Reguleringsplan vedtatt", "body": "Bystyret vedtok reguleringsplanen 14. mars.", "source": "https://www.nordby.kommune.no/vedtak/dobbeltspor/" }
  ],
  "sources": { "description": "https://www.banenor.no/prosjekter/nordby-sorby/", "budget": "https://www.banenor.no/nyheter/kostnad/" },
  "description": "Første avsnitt, ordrett.\n\n(Fra Bane NOR)",
  "developer": "Bane NOR",
  "budget": "4,2 mrd.",
  "plans": ["NTP 2025–2036"],
  "estimates": { "completed": [{ "value": "2028", "date": "2017", "source": "https://www.banenor.no/nyheter/kostnad/" }] },
  "website": "https://www.banenor.no/prosjekter/nordby-sorby/",
  "partOf": "InterCity Nordbanen",
  "photos": [
    { "url": "https://www.banenor.no/contentassets/…/nordby-anlegg.jpg", "source": "https://www.banenor.no/prosjekter/nordby-sorby/", "credit": "Trond Isaksen / Bane NOR", "date": "2024-05" },
    { "url": "https://upload.wikimedia.org/…/Sorby_stasjon.jpg", "source": "https://commons.wikimedia.org/wiki/File:Sorby_stasjon.jpg", "credit": "Ola Nordmann / CC BY-SA 4.0", "alt": "Sørby stasjon" }
  ],
  "drawing": { "follow": "rail", "via": ["Nordby", "Sørby"], "name": "Nordbybanen" }
}
```

## Keeping it in step

`readRawInput` (`app/lib/raw-input.ts`, `tests/logic/raw-input.test.ts`) reads
this format (and still the first version's, one date per phase with
`status` and `skip`, for research sent before); `projectResearch`
(`app/lib/research-json.ts`) writes a project in it for `show`, read back
unchanged; the spec also checks the category and county lists here.
`scripts/research.ts` checks the rules. Drawings are read and graded in
`app/lib/agent-drawing.ts` (`tests/logic/agent-drawing.test.ts`), fetched and
previewed in `scripts/research-map.ts`, plan drawings put on the map in
`scripts/research-plan.ts` with `app/lib/georef.ts`, and published by
`app/lib/server/agent-publish.ts` (`tests/suggestions.spec.ts`). Photos
are found and measured in `scripts/research-photos.ts`, read by
`readPhotos` in `raw-input.ts` and uploaded to `app/api/agent/uploads`.
The National Library's scans are searched and read in `scripts/research-nb.ts`.
Logos are found and drawn in `scripts/research-logos.ts` and set through
`app/api/agent/logos` (`app/lib/server/developer-logos.ts`).
Cross-sections are read and written in `app/lib/research-sections.ts`,
today's street read and all of them checked in `scripts/research-street.ts`,
its measured widths fitted in `app/lib/street-measured.ts`
(`tests/logic/research-sections.test.ts`).
Change them together.
