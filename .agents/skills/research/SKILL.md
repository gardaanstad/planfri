---
name: research
description: Research Norwegian infrastructure or building projects on the web (dates, phases, milestones, developer, budget, a quotable description) and send them to Planfri's Forslag as "Agent", for a moderator to draw and add. One project ("$research dobbeltspor moss") or many ("$research Find any missing large infrastructure projects in Norway"). Use when the user writes `$research …` or `/research …`.
---

# Research for Planfri

Each project found goes to Planfri's Forslag as "Agent"; a moderator draws
it and saves. You never deal with the map.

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
   missing, outdated or wrong, and send only those keys.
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

All keys are optional but `planfri` and `skip`.

| Key | Value |
| --- | --- |
| `planfri` | `1`. |
| `programme` | `true` only when asked for a whole programme (InterCity Vestfoldbanen); it then has `sections` and no timeline. |
| `title` | Established name, ≤100 characters. Sections by their ends (`Sandbukta – Moss – Såstad`), named projects by name (`Fornebubanen`). No "Nytt dobbeltspor" or "Prosjekt" prefix. |
| `categories` | The most specific names below; a main only when no subcategory fits. Several only when it truly is several things. |
| `city` | `Oslo`, `Bergen`, `Trondheim` or `Stavanger` when within it, else its county below. |
| `district` | In a city its bydel or area (`Bjørvika`); else the municipality (`Moss`) or a line's ends (`Sandvika - Hønefoss`). Never a repeat of `city`. |
| `status` | Now: `proposed` (idea, study), `planned` (formal planning), `construction` (main works or byggestart begun), `completed` (in use). |
| `timeline` | When each phase began, `"YYYY"` or `"YYYY-MM"` (a month only when given): `proposed` (first proposal), `planned` (planprogram, kommunedelplan, reguleringsplan or KVU begun), `construction` (byggestart), `completed` (a year, done or as now planned). A range takes its later year; vague wording is left out. |
| `skip` | Phases it never had; `[]` when none. `proposed` when it had no proposal of its own (a rehabilitation, a stage of a decided programme) or you found none; `planned` only for upkeep straight to construction. Never `completed` or the `status`. |
| `events` | ≤8 milestones the phases don't cover, oldest first: `{ "date", "title", "body"?, "source" }`. Title in Bokmål, sentence case, ≤50 characters, no full stop or date (`Reguleringsplan vedtatt`, `Kontrakt signert med Implenia`); never a phase's start. `source`: the most specific page that dates it. `body`: one to three sentences verbatim from it, when it adds to the title. |
| `consultations` | Høringer open now or closed in the past year, oldest first: `{ "title", "opened"?, "deadline", "by", "url", "body"? }`. `title` as the consulting body names it; `opened` `"YYYY-MM-DD"` or `"YYYY-MM"`; `deadline` `"YYYY-MM-DD"` (none stated: leave it out); `by` who consults; `url` the documents' page; `body` a verbatim quote. |
| `sources` | `{ "proposed", "planned", "construction", "completed", "description" }`: the page for each dated phase and the description, exactly the ones dated. |
| `description` | **Never your own words** (but the estimate line below). One to three paragraphs verbatim from one page, the developer's or else Wikipedia, in Norwegian, ending at a sentence or paragraph; split by `\n\n`, then the source as its own paragraph: `(Fra Bane NOR)`, `(Fra Wikipedia)`. None in Norwegian: leave it out. |
| `developer` | The byggherre as commonly named (`Bane NOR`, `Statens vegvesen`, `Nye Veier`, `Oslo kommune`); in a joint project, the lead. |
| `budget` | `"4,2 mrd."` or `"850 mill."`: the developer's latest kostnadsramme or styringsramme, else the sum granted. With none, an estimate may stand, unsourced: `"Est. 53,2 mrd. kr"`, with the description's last paragraph one line after `(Fra …)` (or the whole description): `Budsjettet er et anslag basert på …`. |
| `estimates` | Earlier stated figures, oldest first: `{ "budget": [{ "value": "2,9 mrd.", "date": "2017", "source" }], "completed": [{ "value": "2025", "date": "2017", "source" }] }`. The current one goes in `budget` or `timeline.completed`. |
| `website` | The project's page at the developer, `https://`. Not news or Wikipedia. |
| `partOf` | The programme it's a stage of, as the developer names it. |
| `sections` | Only with `programme`: its sections in order along the route. |
| `related` | A few projects it hangs together with, named by a source. |
| `shape` | `"line"` for routes (roads, rail, tunnels, bridges, power lines), `"area"` for buildings, sites and districts. |

`suggest` checks that every source is a page you `read` and that quotes
stand word for word in it.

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

Example, made up:

```json
{
  "planfri": 1,
  "title": "Nordby – Sørby",
  "categories": ["Jernbane"],
  "city": "Østfold",
  "district": "Nordby - Sørby",
  "status": "construction",
  "timeline": { "proposed": "1998", "planned": "2015", "construction": "2021-06", "completed": "2030" },
  "skip": [],
  "events": [
    { "date": "2019-03", "title": "Reguleringsplan vedtatt", "body": "Bystyret vedtok reguleringsplanen 14. mars.", "source": "https://www.nordby.kommune.no/vedtak/dobbeltspor/" }
  ],
  "sources": {
    "proposed": "https://no.wikipedia.org/wiki/Nordbybanen",
    "planned": "https://www.banenor.no/prosjekter/nordby-sorby/historikk/",
    "construction": "https://www.banenor.no/nyheter/byggestart-nordby-sorby/",
    "completed": "https://www.banenor.no/prosjekter/nordby-sorby/",
    "description": "https://www.banenor.no/prosjekter/nordby-sorby/"
  },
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
this format; the spec also checks the category and county lists here.
`scripts/research.ts` checks the rules. Change them together.
