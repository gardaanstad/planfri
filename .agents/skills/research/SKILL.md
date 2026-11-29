---
name: research
description: Research a Norwegian infrastructure or building project on the web (dates, phases, milestones, developer, project page, a quotable description) and answer with a Planfri raw-input JSON block to paste into the project editor's "Lim inn rådata". Use when the user writes `$research <project>` or `/research <project>`, e.g. "$research dobbeltspor moss".
---

# Research a project for Planfri

The user names a project, loosely ("dobbeltspor moss", "fornebubanen",
"e39 rogfast"). Find out everything Planfri's project form holds, from
sources you have actually read, and answer with one JSON block they copy
into the editor (Nytt prosjekt, or Rediger prosjekt, → "Lim inn rådata").

Accuracy beats completeness. A key you leave out leaves the form as it is;
a wrong date or invented text ends up on the site. Never fill a gap from
memory or by guessing: every value needs a source you opened in this
session.

## 1. Identify the project

- Search the web (several searches at once: the name, the developer's
  project page, Wikipedia, recent news). Work out which project is meant
  and its established name.
- If the words fit several projects (a corridor split into stages, a road
  with several contracts), pick the one that best matches, research that,
  and name the others in your notes so the user can ask for one instead.
  Ask first only when no choice is clearly best.
- Check whether Planfri has it already, in this checkout's copy of
  production (`local.db`, if it exists):

  ```sh
  sqlite3 local.db "select id, data from project where json_extract(data,'$.title') like '%Moss%'"
  ```

  Try a word or two of the name and the places it connects. If it's there,
  say so with its title and id, compare the stored project with what you
  find, and put only what's missing or wrong in the JSON: it is pasted in
  edit mode, where every key you include changes that field. Leave out a
  description when the project has one, unless it's clearly worse than a
  quotable one.

## 2. Sources

Prefer, in order: the developer's own project page (Bane NOR, Statens
vegvesen, Nye Veier, Sporveien, Ruter, Bybanen Utbygging, the municipality
or county), public decisions (regjeringen.no, stortinget.no, Nasjonal
transportplan, municipal plan registers and case files), Norwegian
Wikipedia, then news (NRK, local papers). Open the pages; don't rely on
search snippets for dates or quotes. When sources disagree, prefer the
developer's newest statement, and say so in the notes.

## 3. Fields

Read `app/lib/raw-input.ts` (the parser) if anything below is unclear; it
is the authority on the format. All keys are optional except `planfri`.

| Key | What to put |
| --- | --- |
| `planfri` | Always `1`, the format's version. |
| `title` | The project's established name, at most 100 characters, in Planfri's style: rail and road sections by their ends (`Sandbukta – Moss – Såstad`, `E18 Lysaker - Ramstadsletta` with the road number first), named projects by name (`Fornebubanen`, `E39 Rogfast`). No "Nytt dobbeltspor" or "Prosjekt" prefixes. Look at existing titles in `local.db` for the style. |
| `categories` | Names from `categoryTree` in `app/lib/categories.ts`, the most specific that fit: subcategories (`Jernbane`, `Vei`, `T-bane`, `Sporvei`, `Kollektiv`, `Sykkel og gange`, `Bolig`, `Kraftproduksjon`, …), a main (`Samferdsel`, `Byutvikling`, `Annet`) only when no subcategory fits. Several only when the project substantially is several things (a station with a housing block). |
| `city` | Planfri's place: `Oslo`, `Bergen`, `Trondheim` or `Stavanger` when it lies within that city, otherwise the county (`Østfold`, `Vestfold`, `Innlandet`, `Rogaland`, `Vestland`, …; 2024 counties, listed in `app/lib/places.ts`). Check how similar projects in `local.db` are placed and follow them. |
| `district` | Within a city, the bydel or area (`Bjørvika`, `Frogner`); otherwise the municipality (`Moss`, `Stange`), or for a line across several, its ends (`Sandvika - Hønefoss`). Leave it out rather than repeat `city`. |
| `status` | The phase it's in now: `proposed` (an idea or study, no formal planning of its own yet), `planned` (formal planning, decided or financed, not built), `construction` (main construction has begun; preparatory works alone count only if the developer calls it byggestart), `completed` (open or in use). |
| `timeline` | When each phase began, `"YYYY"` or `"YYYY-MM"`: `proposed` (first publicly proposed: a report, a plan, a political proposal), `planned` (formal planning began: planprogram, kommunedelplan or reguleringsplan started, or a KVU for it), `construction` (byggestart). `completed` is a year, `"YYYY"`: when it opened, or when the developer currently says it will. Only dates with a source; a month only when the source gives one. Leave out what you can't find, never estimate. A range ("2029–2030") takes its later year; vague ("late 2020s") is left out. Future dates are fine for phases not yet reached. |
| `skip` | The phases the project never had, so they're left off its timeline; always include the key, `[]` when none. `proposed`: when there was no proposal stage of its own (a developer's own building, a rehabilitation or upgrade, a part of a larger already-planned programme), or when you found no sign of one. `planned`: only for upgrades and maintenance that went straight to construction without a planning process of their own. Never `completed`; if the project is cancelled or shelved, say so in the notes instead (Planfri has no status for it). Never skip the phase in `status`. |
| `events` | 0–8 milestones the phases don't already cover, each `{ "date": "YYYY" or "YYYY-MM", "title": "…" }`, oldest first: decisions and turning points like `KVU lagt fram`, `Kommunedelplan vedtatt`, `Reguleringsplan vedtatt`, `Stortinget vedtok finansiering`, `Kontrakt signert med Implenia`, `Tunnelgjennombrudd`, `Første del åpnet`, `Prosjektet utsatt`. Titles in Norwegian Bokmål, sentence case, at most about 50 characters, no full stop, no date in the title. Never a phase's start again (no `Byggestart`, `Åpning`), and only with a sourced date. |
| `description` | **Never write it yourself.** A verbatim quote, in Norwegian, of one to three paragraphs from one source that describes the project: preferably the developer's project page, otherwise Wikipedia. Copy the text exactly as it stands (you may stop at a paragraph or sentence end, and leave out paragraphs, but not change, merge, translate or shorten sentences). Paragraphs are separated by `\n\n`. End with the source as its own paragraph: `\n\n(Fra Bane NOR)`, `(Fra Statens vegvesen)`, `(Fra Wikipedia)`, `(Fra Oslo kommune)`. If no such text is found, or only in another language, **leave the key out** and say so in the notes. |
| `developer` | The byggherre as commonly named: `Bane NOR`, `Statens vegvesen`, `Nye Veier`, `Sporveien`, `Oslo kommune`, `Bybanen Utbygging`. A joint project takes the one leading it. |
| `website` | The project's own page at the developer, `https://` only. Not news articles or Wikipedia. Leave it out if there's none. |
| `shape` | How it will be drawn: `"line"` for anything along a route (roads, railways, metro and tram lines, cycle routes, tunnels, bridges, power lines), `"area"` for buildings, sites and districts. Ignored once something is drawn. |

The drawing itself (the map) is not part of the format: the user draws it.

## 4. Answer

Reply in the user's language, short:

1. One line naming the project you researched, its developer, and whether
   it is new to Planfri or already there (title and id).
2. The JSON, pretty-printed with two spaces, in a fenced `json` block:
   valid JSON (double quotes, `\n` in strings, no comments, no trailing
   commas), nothing else in the block, keys in the order of the table.
3. Notes, as a short list, only where they help: what you left out and
   why, conflicts between sources and what you chose, other projects the
   words could have meant, anything Planfri can't hold (cancelled, merged).
4. Sources: the pages you used, each with what it gave
   (`banenor.no/…: phases, events, description`).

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
    { "date": "2019-03", "title": "Reguleringsplan vedtatt" },
    { "date": "2020-11", "title": "Kontrakt signert med Eksempel AS" }
  ],
  "description": "Første avsnitt, ordrett fra kilden.\n\nAndre avsnitt, ordrett.\n\n(Fra Bane NOR)",
  "developer": "Bane NOR",
  "website": "https://www.banenor.no/prosjekter/alle-prosjekter/nordby-sorby/",
  "shape": "line"
}
```

## Keeping it in step

The format is read by `readRawInput` in `app/lib/raw-input.ts`, covered by
`tests/raw-input.spec.ts`. Changing one means changing the other, and this
file.
