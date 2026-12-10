---
name: research
description: Research Norwegian infrastructure or building projects on the web (dates, phases, milestones, developer, budget, a quotable description) and send them to Planfri's Forslag as "Agent", for a moderator to draw and add. One project ("$research dobbeltspor moss") or many ("$research Find any missing large infrastructure projects in Norway"). Use when the user writes `$research …` or `/research …`.
---

# Research for Planfri

Each project found goes to Planfri's Forslag as "Agent"; a moderator draws
it and saves. You never draw: a building or site with a street address
gets `address`, which puts a dot on the map, and the moderator approves it
as it is.

**Accuracy beats completeness.** Every value needs a page you opened this
session; a key left out costs nothing. Never fill a gap from memory.

All lookups are on the live site (www.planfri.no), never the local
database: `bun scripts/research.ts find <words> [--place <county|city>]`
lists matches with ids, `show <id>` prints one with its sources.

## Many projects

When the request names a kind of project rather than one:

1. Search the web for candidates (all queries in one turn). Keep the ones
   that fit; name each by its established name.
2. `find` each on Planfri (several in one Bash call). Drop those already
   there, unless the user asked to update them; then pass the id on.
3. Start one subagent per project, all in one message: `Agent` with
   `subagent_type: "general-purpose"`, `model: "opus"`, `effort: "medium"`,
   in the foreground. Prompt, nothing more:
   > Follow "One project" in .agents/skills/research/SKILL.md for: <name>
   > (<developer, place, if known>). <"New on Planfri." | "On Planfri as
   > <id>: send only what's missing or wrong.">
4. Reply in the user's language with two short lists, no process: **Sendt
   til Forslag** (title — new or change, one clause worth knowing) and
   **Ikke sendt** (title — why: already on Planfri, too little sourced,
   not a project, …). Include the candidates dropped in step 2.
5. Run `bun scripts/research.ts finish` last, after the reply is written
   (see below).

## One project

Done by you for a single project, or by a subagent. A subagent starts no
subagents and reads nothing else in the repository.

1. `find` it on Planfri. If there, `show <id>`: research only what's
   missing, outdated or wrong, and send only those keys. Its steps are
   under "Faser" and in `timeline` in its front matter, in order.
2. Search once, all queries in one turn: the name, the developer's page,
   Wikipedia, recent news. Settle which project is meant. If the words fit
   several (stages of a corridor), take the best and say so in the note.
3. Read the pages that matter in one call:
   `bun scripts/research.ts read <url> … [--links]` (verbatim text;
   `--links` lists subpages such as `Framdrift`, `Historikk`; read those in
   one more call). Prefer the developer, then public decisions
   (regjeringen.no, stortinget.no, the municipality), then Norwegian
   Wikipedia, then news. Never take dates or quotes from search snippets.
   When sources disagree, take the developer's newest. WebFetch only for
   what `read` can't (PDF, JavaScript pages), checking its quotes yourself.
4. Write the JSON (below) to a file in your scratchpad.
5. `bun scripts/research.ts suggest <file> [--project <id>] [--note "…"]`.
   It checks first and sends nothing until it passes; fix what it lists.
   (`--local` targets this worktree's dev server, for testing.)
6. Reply with one line: `Sendt: <title> — ny|endring <id>[, <what to know>]`
   or `Ikke sendt: <title> — <why>`. Alone with the user, add an open
   consultation's deadline if any. Never repeat the JSON or sources.
7. Alone with the user, run `bun scripts/research.ts finish` last. A
   subagent never does.

`finish` removes the run's worktree and branch (stopping its dev server) so
the thread can be settled; it keeps a main checkout or a worktree with
changes or commits of its own. Run nothing after it.

**The note** is for the moderator: Norwegian, at most two short lines, no
links (they belong in `sources`), only what they must know: what you left
out and why, a conflict and your pick, other projects the words could
mean, a cancellation. Usually none.

## Fields

All keys are optional but `planfri`.

| Key | Value |
| --- | --- |
| `planfri` | `2`. |
| `programme` | `true` only when asked for a whole programme (InterCity Vestfoldbanen); it then has `sections` and no timeline. |
| `title` | Established name, ≤100 characters. Sections by their ends (`Sandbukta – Moss – Såstad`), named projects by name (`Fornebubanen`). No "Nytt dobbeltspor" or "Prosjekt" prefix. |
| `categories` | The most specific names below; a main only when no subcategory fits. Several only when it truly is several things. |
| `city` | `Oslo`, `Bergen`, `Trondheim` or `Stavanger` when within it, else its county below. |
| `district` | In a city its bydel or area (`Bjørvika`); else the municipality (`Moss`) or a line's ends (`Sandvika - Hønefoss`). Never a repeat of `city`. |
| `timeline` | The project's way, in order, as steps: `{ "phase", "date"?, "source"?, "now"? }`. See **Timeline** below. |
| `events` | ≤8 milestones the steps don't cover, oldest first: `{ "date", "title", "body"?, "source" }`. Title in Bokmål, sentence case, ≤50 characters, no full stop or date (`Reguleringsplan vedtatt`, `Kontrakt signert med Implenia`); never a phase's start. `source`: the most specific page that dates it. `body`: one to three sentences verbatim from it, when it adds to the title. A step back or a restart is a step in `timeline`, not an event. |
| `consultations` | Høringer open now or closed in the past year, oldest first: `{ "title", "opened"?, "deadline", "by", "url", "body"? }`. `title` as the consulting body names it; `opened` `"YYYY-MM-DD"` or `"YYYY-MM"`; `deadline` `"YYYY-MM-DD"` (none stated: leave it out); `by` who consults; `url` the documents' page; `body` a verbatim quote. |
| `sources` | `{ "description" }`: the description's page. A step's page is its own `source`. |
| `description` | **Never your own words** (but the estimate line below). One to three paragraphs verbatim from one page, the developer's or else Wikipedia, in Norwegian, ending at a sentence or paragraph; split by `\n\n`, then the source as its own paragraph: `(Fra Bane NOR)`, `(Fra Wikipedia)`. None in Norwegian: leave it out. |
| `developer` | The byggherre as commonly named (`Bane NOR`, `Statens vegvesen`, `Nye Veier`, `Oslo kommune`); in a joint project, the lead. |
| `budget` | `"4,2 mrd."` or `"850 mill."`: the developer's latest kostnadsramme or styringsramme, else the sum granted. With none, an estimate may stand, unsourced: `"Est. 53,2 mrd. kr"`, with the description's last paragraph one line after `(Fra …)` (or the whole description): `Budsjettet er et anslag basert på …`. |
| `estimates` | Earlier stated figures, oldest first: `{ "budget": [{ "value": "2,9 mrd.", "date": "2017", "source" }], "completed": [{ "value": "2025", "date": "2017", "source" }] }`. The current one goes in `budget` or the `completed` step ahead. |
| `website` | The project's page at the developer, `https://`. Not news or Wikipedia. |
| `partOf` | The programme it's a stage of, as the developer names it. |
| `sections` | Only with `programme`: its sections in order along the route. |
| `related` | A few projects it hangs together with, named by a source. |
| `shape` | `"line"` for routes (roads, rail, tunnels, bridges, power lines), `"area"` for buildings, sites and districts. |
| `address` | A building or site on one address (an apartment block, a school, a hall): its street address as a source gives it, with postcode or place, `"Kirkegata 3, 1530 Moss"`. `check` looks it up in Kartverket's register and prints the spot; `suggest` sends it as a dot. Never a line, a district or a programme. One not found (a new address not yet given): leave it out. |

`suggest` checks that every source is a page you `read` and that quotes
stand word for word in it.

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
- Dated steps come in date order; one that doesn't, Planfri flags.

For a project already on Planfri, `timeline` replaces its timeline: send
every step (those `show` lists, with your changes), or leave it out.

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
  "sources": { "description": "https://www.banenor.no/prosjekter/nordby-sorby/" },
  "description": "Første avsnitt, ordrett.\n\n(Fra Bane NOR)\n\nBudsjettet er et anslag basert på kostnaden per km for Sørby – Vestby.",
  "developer": "Bane NOR",
  "budget": "Est. 4,2 mrd. kr",
  "estimates": { "completed": [{ "value": "2028", "date": "2017", "source": "https://www.banenor.no/nyheter/kostnad/" }] },
  "website": "https://www.banenor.no/prosjekter/nordby-sorby/",
  "partOf": "InterCity Nordbanen",
  "shape": "line"
}
```

## Keeping it in step

`readRawInput` (`app/lib/raw-input.ts`, `tests/raw-input.spec.ts`) reads
this format (and still the first version's, one date per phase with
`status` and `skip`, for research sent before); the spec also checks the
category and county lists here. `scripts/research.ts` checks the rules.
Change them together.
