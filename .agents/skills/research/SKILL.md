---
name: research
description: Research a Norwegian infrastructure or building project on the web (dates, phases, milestones, developer, budget, a quotable description) and send it to Planfri's Forslag as "Agent", for a moderator to draw on the map and add. Use when the user writes `$research <project>` or `/research <project>`, e.g. "$research dobbeltspor moss".
---

# Research a project for Planfri

The user names a project loosely ("dobbeltspor moss", "e39 rogfast"). Find
what Planfri's project form holds, from pages you read in this session,
and send it to Planfri, where it waits in Forslag as "Agent". A moderator
draws it on the map and saves; you never deal with the map.

**Accuracy beats completeness.** A wrong date or invented text ends up on
the site; a key left out costs nothing. Every value needs a page you
opened. Never fill a gap from memory.

Work alone and in few rounds: no subagents, nothing else from this
repository to read.

## Workflow

1. **Look on Planfri** first: `bun scripts/research.ts find <words>`
   (`--place <county or city>` to narrow it) lists matching projects with
   their ids. If the project is there, `show <id>` prints what Planfri
   has, with its sources: research only what's missing, outdated or wrong,
   and send just those keys as a change.
2. **Search** the web once, all queries in one turn: the name, the developer's
   project page, Wikipedia, recent news. Settle which project is meant and
   its established name. If the words fit several (stages of a corridor),
   take the best match and name the others in the note. Ask only when no
   choice is clearly best.
3. **Read** the pages that matter, all in one call:
   `bun scripts/research.ts read <url> <url> … [--links]`. It prints each
   page's text verbatim, so quotes and dates can be copied from it.
   `--links` lists a page's subpages (`Framdrift`, `Historikk`); read the
   ones holding dates, and the vedtak or news behind each event, in one
   more call. Prefer the developer's pages, then public decisions
   (regjeringen.no, stortinget.no, the municipality), then Norwegian
   Wikipedia, then news. Never take dates or quotes from search snippets.
   When sources disagree, take the developer's newest. Use WebFetch only
   for what `read` couldn't (a PDF, a JavaScript page), and then check its
   quotes yourself.
4. **Write** the JSON (fields below) to a file in your scratchpad.
5. **Send** it: `bun scripts/research.ts suggest <file> --note "…"`, with
   `--project <id>` for a project already on Planfri (one by the same
   title is matched without it). Only the keys you give change. It checks
   the JSON first and sends nothing until it passes: fix what it lists and
   run it again. (`--local` on any command uses this worktree's dev
   server, for testing.)
6. **Reply** in the user's language, in two to four lines: the project and
   developer, new or a change, an open consultation's deadline if any, and
   anything the user should know. Don't repeat the JSON or the sources.

The note is for the moderator, in Norwegian, one to three short lines:
what you left out and why, conflicts and what you chose, other projects
the words could mean, a cancellation or anything Planfri can't hold.
Leave it out when there's nothing to say.

## Fields

All keys are optional but `planfri` and `skip`.

| Key | Value |
| --- | --- |
| `planfri` | `1`. |
| `programme` | `true` only when the user asked for a whole programme (InterCity Vestfoldbanen, E39 Ferjefri); it then has `sections` and no timeline. |
| `title` | Established name, ≤100 characters. Sections by their ends (`Sandbukta – Moss – Såstad`, `E18 Lysaker - Ramstadsletta`), named projects by name (`Fornebubanen`). No "Nytt dobbeltspor" or "Prosjekt" prefix. |
| `categories` | The most specific names from the list below; a main only when no subcategory fits. Several only when it truly is several things. |
| `city` | `Oslo`, `Bergen`, `Trondheim` or `Stavanger` when within that city, else its county from the list below. |
| `district` | In a city its bydel or area (`Bjørvika`); else the municipality (`Moss`), or a line's ends (`Sandvika - Hønefoss`). Never a repeat of `city`. |
| `status` | Now: `proposed` (idea or study), `planned` (formal planning, not built), `construction` (main works begun, or what the developer calls byggestart), `completed` (in use). |
| `timeline` | When each phase began, `"YYYY"` or `"YYYY-MM"` (a month only when the source gives one): `proposed` (first public proposal), `planned` (planprogram, kommunedelplan, reguleringsplan or KVU begun), `construction` (byggestart), `completed` (a year: opened, or when the developer now says it will). A range takes its later year; vague wording ("late 2020s") is left out. |
| `skip` | Phases it never had; `[]` when none. `proposed` when it had no proposal stage of its own (a rehabilitation, a stage of a decided programme) or you found none; `planned` only for upkeep that went straight to construction. Never `completed`, never the `status`. |
| `events` | ≤8 milestones the phases don't cover, oldest first: `{ "date", "title", "body"?, "source" }`. Titles in Bokmål, sentence case, ≤50 characters, no full stop or date: `Reguleringsplan vedtatt`, `Kontrakt signert med Implenia`, `Tunnelgjennombrudd`. Never a phase's start (`Byggestart`, `Åpning`). `source`: the most specific page that dates it. `body`: one to three sentences quoted verbatim from it, when it says more than the title. |
| `consultations` | Høringer open now or closed in the past year, oldest first: `{ "title", "opened"?, "deadline", "by", "url", "body"? }`. `title` as the consulting body names it (`Planprogram for Fornebubanen`); `opened` `"YYYY-MM-DD"` or `"YYYY-MM"`; `deadline` a day, `"YYYY-MM-DD"` (none stated: leave the consultation out); `by` who consults (`Oslo kommune`); `url` the page with the documents; `body` an optional verbatim quote. |
| `sources` | `{ "proposed", "planned", "construction", "completed", "description" }`: the page each dated phase and the description come from, exactly the ones dated. |
| `description` | **Never your own words.** One to three paragraphs quoted verbatim from one page, the developer's or else Wikipedia, in Norwegian. Stop at a sentence or paragraph end; don't change, merge or shorten sentences. Paragraphs split by `\n\n`, ending with the source as its own paragraph: `(Fra Bane NOR)`, `(Fra Wikipedia)`. None in Norwegian: leave it out. |
| `developer` | The byggherre as commonly named (`Bane NOR`, `Statens vegvesen`, `Nye Veier`, `Sporveien`, `Oslo kommune`); in a joint project, the lead. |
| `budget` | Kroner, as `"4,2 mrd."` or `"850 mill."`: the developer's latest kostnadsramme or styringsramme, else the sum granted. Never estimated or converted. |
| `estimates` | Earlier figures, oldest first: `{ "budget": [{ "value": "2,9 mrd.", "date": "2017", "source" }], "completed": [{ "value": "2025", "date": "2017", "source" }] }`. Only stated figures; the current one goes in `budget` or `timeline.completed`. |
| `website` | The project's page at the developer, `https://`. Not news or Wikipedia. |
| `partOf` | The programme it's a stage of, as the developer names it (`InterCity Vestfoldbanen`). |
| `sections` | Only with `programme`: its sections in order along the route, by established name. |
| `related` | A few projects it hangs together with but isn't part of, named by a source (`["Ny Moss stasjon"]`). |
| `shape` | `"line"` for routes (roads, rail, tunnels, bridges, power lines), `"area"` for buildings, sites and districts. |

Dates, quotes and links all come from pages you `read`; `suggest` checks
that each source is one, and that quotes stand word for word in it.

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

Example, for a made-up project:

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
  "consultations": [
    { "title": "Detaljregulering av Sørby stasjon", "opened": "2026-11-20", "deadline": "2027-01-15", "by": "Sørby kommune", "url": "https://www.sorby.kommune.no/horinger/sorby-stasjon/" }
  ],
  "sources": {
    "proposed": "https://no.wikipedia.org/wiki/Nordbybanen",
    "planned": "https://www.banenor.no/prosjekter/nordby-sorby/historikk/",
    "construction": "https://www.banenor.no/nyheter/byggestart-nordby-sorby/",
    "completed": "https://www.banenor.no/prosjekter/nordby-sorby/",
    "description": "https://www.banenor.no/prosjekter/nordby-sorby/"
  },
  "description": "Første avsnitt, ordrett.\n\nAndre avsnitt, ordrett.\n\n(Fra Bane NOR)",
  "developer": "Bane NOR",
  "budget": "4,2 mrd.",
  "estimates": { "budget": [{ "value": "2,9 mrd.", "date": "2017", "source": "https://www.banenor.no/nyheter/kostnad/" }] },
  "website": "https://www.banenor.no/prosjekter/nordby-sorby/",
  "partOf": "InterCity Nordbanen",
  "shape": "line"
}
```

## Keeping it in step

`readRawInput` in `app/lib/raw-input.ts` reads the format, covered by
`tests/raw-input.spec.ts`, which also checks the category and county lists
here. Change them together, with `scripts/research.ts` where it checks a
rule.
