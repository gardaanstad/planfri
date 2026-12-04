---
name: research
description: Research a Norwegian infrastructure or building project on the web (dates, phases, milestones, developer, project page, a quotable description) and answer with a Planfri raw-input JSON block to paste into the project editor's "Lim inn rådata", or send to Planfri's Forslag as "Agent" when asked. Use when the user writes `$research <project>` or `/research <project>`, e.g. "$research dobbeltspor moss".
---

# Research a project for Planfri

The user names a project, loosely ("dobbeltspor moss", "fornebubanen",
"e39 rogfast"). Find out everything Planfri's project form holds, from
sources you have actually read, and answer with one JSON block they copy
into the editor (Nytt prosjekt, or Rediger prosjekt, → "Lim inn rådata").

Or, when asked, send it to Planfri yourself (section 6).

Accuracy beats completeness. A key you leave out leaves the form as it is;
a wrong date or invented text ends up on the site. Never fill a gap from
memory or by guessing: every value needs a source you opened in this
session.

Work on your own, in few rounds: no subagents, no deep-research skill, and
nothing from this repository to read beyond this file. One round of
searches, then one `read` of the pages that matter, covers most projects.

## 1. Identify the project

- Search the web, all at once in one turn: the name, the developer's
  project page, Wikipedia, recent news. Work out which project is meant
  and its established name.
- If the words fit several projects (a corridor split into stages, a road
  with several contracts), pick the one that best matches, research that,
  and name the others in your notes so the user can ask for one instead.
  A stage of a larger programme names that programme in `partOf`.
  Ask first only when no choice is clearly best.

## 2. Sources

Read pages with the repository's reader, every URL in one call:

```sh
bun scripts/research.ts read <url> <url> … [--links]
```

It fetches them at once and prints each page's text as it stands (menus
and footers left out, Wikipedia as plain text), so dates and the
description can be copied straight from it. `--links` adds the page's
subpages with their names; a developer's `Framdrift`, `Historikk` or
`Om prosjektet` often holds the dates, so read those in the next call,
with the pages behind each event (a vedtak, a press release, a news story)
that you'll name as its source.
Use WebFetch only for what the reader reports as not read (a page drawn
by JavaScript, a PDF), and for a description only if it gives the text
verbatim.

Prefer, in order: the developer's own project page (Bane NOR, Statens
vegvesen, Nye Veier, Sporveien, Ruter, Bybanen Utbygging, the municipality
or county), public decisions (regjeringen.no, stortinget.no, Nasjonal
transportplan, municipal plan registers and case files), Norwegian
Wikipedia, then news (NRK, local papers). Open the pages; don't rely on
search snippets for dates or quotes. When sources disagree, prefer the
developer's newest statement, and say so in the notes.

Search again only for a field still missing that likely has an answer (a
byggestart, a vedtak); once the developer's page and Wikipedia are read,
one more round is plenty. A key left out is better than a long hunt.

## 3. Fields

All keys are optional except `planfri`. The parser, `readRawInput` in
`app/lib/raw-input.ts`, is the authority, but there's no need to read it:
`check` (section 4) runs it on your answer.

| Key | What to put |
| --- | --- |
| `planfri` | Always `1`, the format's version. |
| `programme` | `true` only when the user asked for a programme as a whole (InterCity Vestfoldbanen, E39 Ferjefri): it's made as a programme, with no timeline or drawing of its own, and lists its `sections`. Leave it out otherwise. |
| `title` | The project's established name, at most 100 characters, in Planfri's style: rail and road sections by their ends (`Sandbukta – Moss – Såstad`, `E18 Lysaker - Ramstadsletta` with the road number first), named projects by name (`Fornebubanen`, `E39 Rogfast`). No "Nytt dobbeltspor" or "Prosjekt" prefixes. |
| `categories` | The most specific names that fit, from the list below: a subcategory, a main only when none of its subcategories fits. Several only when the project substantially is several things (a station with a housing block). |
| `city` | Planfri's place: `Oslo`, `Bergen`, `Trondheim` or `Stavanger` when it lies within that city, otherwise its county, from the list below. |
| `district` | Within a city, the bydel or area (`Bjørvika`, `Frogner`); otherwise the municipality (`Moss`, `Stange`), or for a line across several, its ends (`Sandvika - Hønefoss`). Leave it out rather than repeat `city`. |
| `status` | The phase it's in now: `proposed` (an idea or study, no formal planning of its own yet), `planned` (formal planning, decided or financed, not built), `construction` (main construction has begun; preparatory works alone count only if the developer calls it byggestart), `completed` (open or in use). |
| `timeline` | When each phase began, `"YYYY"` or `"YYYY-MM"`: `proposed` (first publicly proposed: a report, a plan, a political proposal), `planned` (formal planning began: planprogram, kommunedelplan or reguleringsplan started, or a KVU for it), `construction` (byggestart). `completed` is a year, `"YYYY"`: when it opened, or when the developer currently says it will. Only dates with a source; a month only when the source gives one. Leave out what you can't find, never estimate. A range ("2029–2030") takes its later year; vague ("late 2020s") is left out. Future dates are fine for phases not yet reached. |
| `skip` | The phases the project never had, so they're left off its timeline; always include the key, `[]` when none. `proposed`: when there was no proposal stage of its own (a developer's own building, a rehabilitation or upgrade, a part of a larger already-planned programme), or when you found no sign of one. `planned`: only for upgrades and maintenance that went straight to construction without a planning process of their own. Never `completed`; if the project is cancelled or shelved, say so in the notes instead (Planfri has no status for it). Never skip the phase in `status`. |
| `events` | 0–8 milestones the phases don't already cover, each `{ "date": "YYYY" or "YYYY-MM", "title": "…", "body": "…", "source": "https://…" }`, oldest first: decisions and turning points like `KVU lagt fram`, `Kommunedelplan vedtatt`, `Reguleringsplan vedtatt`, `Stortinget vedtok finansiering`, `Kontrakt signert med Implenia`, `Tunnelgjennombrudd`, `Første del åpnet`, `Prosjektet utsatt`. Titles in Norwegian Bokmål, sentence case, at most about 50 characters, no full stop, no date in the title. Never a phase's start again (no `Byggestart`, `Åpning`), and only with a sourced date. `source` is the page that dates it, always given: the most specific one (the vedtak, the press release, the news story), not the project's front page when a better one exists. `body`, when the source tells what happened, is **a verbatim quote** from that page, in Norwegian, of one to three sentences (who decided what, the sum, the contractor), copied exactly as for the description, without a `(Fra …)` line; Planfri shows it under the event's title in Oppdateringer, with the source linked. Leave `body` out when the page only names the event, or says nothing a reader would want beyond the title. |
| `consultations` | Public consultations (høringer) on the project that are open now or closed within the past year: a planprogram, a reguleringsplan, a konsekvensutredning, a kommunedelplan or a KVU sent på høring or lagt ut til offentlig ettersyn. Each `{ "title": "…", "opened": "YYYY-MM-DD", "deadline": "YYYY-MM-DD", "by": "…", "url": "https://…", "body": "…" }`, oldest first. `title` names what is consulted on, as the consulting body does, in sentence case without a full stop (`Planprogram for Fornebubanen`, `Detaljregulering av Sandbukta stasjon`). `opened` is the day it was sent on høring (`"YYYY-MM"` when only the month is given; leave it out when unknown). `deadline` is the høringsfrist, always a day; a consultation without one stated is left out. `by` is who is consulting (`Oslo kommune`, `Statens vegvesen`, `Plan- og bygningsetaten`). `url` is the page where one reads the documents and sends input (the municipality's høring page, the plan register's case, the developer's page about it), `https://`, a page you read. `body`, as for events, is an optional verbatim quote of one or two sentences from that page saying what it is about. Look for them on the developer's project page (`Høring`, `Medvirkning`, `Si din mening`), the municipality's høringer and plan register, and recent news; give the deadline in your notes too, with how many days are left. |
| `sources` | Where each phase's date and the description are from: `{ "proposed": url, "planned": url, "construction": url, "completed": url, "description": url }`, each the `https://` page you read it on, the most specific one that says it. Every phase dated in `timeline` takes one (the same page may back several); a phase not dated takes none. `description` is the page the description quotes. Planfri links each from its phase in Oppdateringer and from the description's `(Fra …)`. |
| `description` | **Never write it yourself.** A verbatim quote, in Norwegian, of one to three paragraphs from one source that describes the project: preferably the developer's project page, otherwise Wikipedia. Copy the text exactly as it stands (you may stop at a paragraph or sentence end, and leave out paragraphs, but not change, merge, translate or shorten sentences). Paragraphs are separated by `\n\n`. End with the source as its own paragraph: `\n\n(Fra Bane NOR)`, `(Fra Statens vegvesen)`, `(Fra Wikipedia)`, `(Fra Oslo kommune)`. If no such text is found, or only in another language, **leave the key out** and say so in the notes. |
| `developer` | The byggherre as commonly named: `Bane NOR`, `Statens vegvesen`, `Nye Veier`, `Sporveien`, `Oslo kommune`, `Bybanen Utbygging`. A joint project takes the one leading it. |
| `budget` | What it's budgeted to cost, in Norwegian kroner, as the form takes it: `"4,2 mrd."`, `"850 mill."`. The developer's latest kostnadsramme or styringsramme, else the sum Stortinget or the council granted; say in the notes which, from which year, and where you read it. Leave it out when no source gives one, never estimate or convert currency. |
| `estimates` | Earlier figures, for tracking cost overruns and delays: `{ "budget": [ … ], "completed": [ … ] }`, each entry `{ "value": "2,9 mrd.", "date": "2017", "source": "https://…" }` with `value` the budget then (as `budget` takes it) or the year it was then due (`"2025"`), `date` the year or month it was given (`"2017"`, `"2017-06"`), and `source` the `https://` page that gives that figure. Only figures a source states, oldest first; the current one goes in `budget` or `timeline.completed`, not here. Leave a list out when no earlier figure is found. |
| `website` | The project's own page at the developer, `https://` only. Not news articles or Wikipedia. Leave it out if there's none. |
| `partOf` | The programme the project is a section of, when it is one: the larger whole the developer runs it under, such as `InterCity Vestfoldbanen`, `E39 Ferjefri` or a Nye Veier stretch. Its name as the developer gives it; Planfri matches it to a programme by title, and says when it has none by that name, so the user can create it first. Leave it out for a project that stands alone. |
| `sections` | Only when the user asked for a programme (the whole, not a stretch of it): its sections in order along the route, by their established names, e.g. `["Drammen – Kobbervikdalen", "Holm – Holmestrand – Nykirke"]`, and `"programme": true` before `title`. Planfri matches each to a project already on the site; one it doesn't have is reported, to be researched and added on its own. |
| `related` | Other projects it hangs together with but isn't part of, by their established names, e.g. a new station built for a new line: `["Ny Moss stasjon"]`. At most a few, each one a source names. Leave it out when none. |
| `shape` | How it will be drawn: `"line"` for anything along a route (roads, railways, metro and tram lines, cycle routes, tunnels, bridges, power lines), `"area"` for buildings, sites and districts. Ignored once something is drawn. |

The drawing itself (the map) is not part of the format: the user draws it.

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

## 4. Check

Before answering, write the JSON to a file in your scratchpad (or pipe
it) and run:

```sh
bun scripts/research.ts check <file>
```

It reads it as Planfri's editor will, and lists what Planfri can't use
and what breaks the rules above, among them a source that isn't a page
`read` fetched, and a description or an event's `body` that isn't word for
word in the page it names as its source. Fix what it lists and run it
again. A page that came through WebFetch can't be found there; check
quotes from that one against the page yourself, and say so in the notes.

## 5. Answer

Reply in the user's language, short:

1. One line naming the project you researched and its developer, and,
   when it has one, its open consultation and the deadline
   ("Planprogrammet er på høring til 15. januar 2027").
2. The JSON, pretty-printed with two spaces, in a fenced `json` block:
   valid JSON (double quotes, `\n` in strings, no comments, no trailing
   commas), nothing else in the block, keys in the order of the table.
3. Notes, as a short list, only where they help: what you left out and
   why, conflicts between sources and what you chose, other projects the
   words could have meant, anything Planfri can't hold (cancelled, merged).
4. Sources: the pages you used, each with what it gave
   (`banenor.no/…: phases, events, description`). The JSON already links
   each value to its page; this list is for the user to review them.

Example of the block, for a made-up project (the shape of an answer, not
facts to reuse):

```json
{
  "planfri": 1,
  "title": "Nordby – Sørby",
  "categories": ["Jernbane"],
  "city": "Østfold",
  "district": "Nordby - Sørby",
  "status": "construction",
  "timeline": {
    "proposed": "1998",
    "planned": "2015",
    "construction": "2021-06",
    "completed": "2030"
  },
  "skip": [],
  "events": [
    {
      "date": "2019-03",
      "title": "Reguleringsplan vedtatt",
      "body": "Bystyret vedtok reguleringsplanen for dobbeltsporet 14. mars, ordrett fra kilden.",
      "source": "https://www.nordby.kommune.no/politikk/vedtak-dobbeltspor/"
    },
    {
      "date": "2020-11",
      "title": "Kontrakt signert med Eksempel AS",
      "source": "https://www.banenor.no/nyheter/kontrakt-nordby-sorby/"
    }
  ],
  "consultations": [
    {
      "title": "Detaljregulering av Sørby stasjon",
      "opened": "2026-11-20",
      "deadline": "2027-01-15",
      "by": "Sørby kommune",
      "url": "https://www.sorby.kommune.no/horinger/sorby-stasjon/"
    }
  ],
  "sources": {
    "proposed": "https://no.wikipedia.org/wiki/Nordbybanen",
    "planned": "https://www.banenor.no/prosjekter/alle-prosjekter/nordby-sorby/historikk/",
    "construction": "https://www.banenor.no/nyheter/byggestart-nordby-sorby/",
    "completed": "https://www.banenor.no/prosjekter/alle-prosjekter/nordby-sorby/",
    "description": "https://www.banenor.no/prosjekter/alle-prosjekter/nordby-sorby/"
  },
  "description": "Første avsnitt, ordrett fra kilden.\n\nAndre avsnitt, ordrett.\n\n(Fra Bane NOR)",
  "developer": "Bane NOR",
  "budget": "4,2 mrd.",
  "estimates": {
    "budget": [{ "value": "2,9 mrd.", "date": "2017", "source": "https://www.banenor.no/…" }],
    "completed": [{ "value": "2025", "date": "2017", "source": "https://www.banenor.no/…" }]
  },
  "website": "https://www.banenor.no/prosjekter/alle-prosjekter/nordby-sorby/",
  "partOf": "InterCity Nordbanen",
  "shape": "line"
}
```

## 6. Suggest it

When the user asks you to suggest it, send it, or put it in Planfri (rather
than paste it themselves), send the checked JSON to Planfri's Forslag:

```sh
bun scripts/research.ts suggest <file> [--project <url|id>] [--note "…"]
```

It arrives as "Agent", waiting for a moderator, who opens it in the
editor, draws it on the map and saves. A new project needs no drawing
(leave the map to them, as above). For changes to a project already on
Planfri, pass `--project` with its address (`https://www.planfri.no/prosjekt/…`)
or id; only the keys you give change. `--note` says what a moderator should
know (what to check, what you couldn't find). `--local` sends it to this
worktree's dev server instead, to try it out. Say in your answer that it
was sent, instead of asking the user to paste it.

## Keeping it in step

The format is read by `readRawInput` in `app/lib/raw-input.ts`, covered by
`tests/raw-input.spec.ts`. Changing one means changing the other, and this
file, and `scripts/research.ts` where it checks a rule. The spec also
checks the lists of categories and counties here against the code.
