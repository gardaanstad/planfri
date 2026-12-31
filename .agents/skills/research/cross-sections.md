# Cross-sections

`crossSections` shows a street or road cut across: its strips from one
side to the other, today's (`before`) and the planned (`after`). Only for
projects drawn as a line. A wrong one looks as sure as a right one, so:
the strips, their order and their sides come from a source, always; a
width is the source's own, or marked `~`.

1. `street <id>` shows the street as it lies today, where it changes, and
   the streets that cross it. The first time it's read off OpenStreetMap,
   which takes a minute or a few: give the command ten.
2. Find the plan's own section. It's called `snitt`, `gatesnitt`,
   `tverrsnitt`, `tverrprofil`, `normalprofil` or `typisk tverrsnitt`, and
   is a drawing in the **planbeskrivelse**, a `tegningshefte`, a forprosjekt
   or skisseprosjekt, a formingsveileder, or an `F-tegning`. As good is a
   plan drawing with the widths written across the street (`plan og
   profil`, a `C-tegning`, a byggeplan in a nabovarsel): read the strips
   straight across it at one place; its landskapsplan says what a
   møbleringssone holds. From the project's page, `read <page> --links`
   lists its documents and case files. A case at a municipality's innsyn
   (Oslo's `innsyn.pbe.oslo.kommune.no/saksinnsyn/casedet.asp?…`) opens with
   `read <case> --links --grep planbeskrivelse,snitt,profil,tegning,skisse,C0,F0,fortsett`;
   it may continue an older case, or go on in a newer one (`fortsetter i
   sak`), which it links to: the newest drawings may be there. Oslo's gives
   out a dozen files or so, then none for a while: open the likeliest,
   newest ones first. Else search the web for the street and `gatesnitt`,
   `planbeskrivelse`, `hovedrapport` or `tverrprofil`.
3. `plan <url> --find snitt,profil,bredde` lists the pages; when it finds
   none, look through them with `--pages --out <png>`. Open the ones with
   the drawings, `plan <url> --page N --out <png>`, then `--crop` onto
   the line of dimensions: read every number in it, and add them up against
   the total when it gives one. Find the way it's seen (`sett mot øst`,
   else which houses or streets stand on which side) and where it's cut:
   hold the plan's own map (`Snitt A-A`) against `street <id> --out <png>`.
   A plan's profile numbers are metres along its own line: compare a
   crossing they both have for how far the two are apart.
4. Write them, `check`, and hold the picture it prints against the plan:
   the strips' order, their widths, which way each runs, and which side of
   the street is left. A mirrored section is the easiest mistake.
5. `suggest <file>`: published at once.

A completed project skips 2 and 3: see **Which**.

```json
"crossSections": [
  {
    "name": "Ved Borger Withs gate",
    "at": ["Borger Withs gate", "Carl Jeppesens gate"],
    "toward": "east",
    "before": "osm",
    "after": ["walk 3.1", "cycle 2.2 backward", "car 3.5 backward", "car 3.25 forward", "cycle 2.2 forward", "green 2.4", "walk ~3.2"],
    "source": "https://…/planbeskrivelse.pdf#page=24"
  }
]
```

| Key | Value |
| --- | --- |
| `name` | Where it is, in a few words of Bokmål (`Ved Sofienbergparken`, `Mellom Åsengata og Nordkappgata`); no letter, which it gets. |
| `at` | Where it's cut: `["Street", "Street"]`, half way between two that cross it; `"0.35 km"` from the line's start or `"40 %"` along it; a place or address by it; `[lat, lng]`. Clear of crossings. |
| `toward` | The way it's looked along, as the plan draws it: a compass point or a place. Left and right follow from it. |
| `before` | `"osm"`: today's street there, as `street` shows it. Better, when the plan draws or measures today's too (`dagens situasjon`): its strips from there. Leave it out for a road on new ground. |
| `after` | The planned strips, left to right. |
| `source` | The page or file the section is on, with `#page=N`: one, that shows most of it. None when it's `"osm"` alone. An archived copy will do for one taken down. |
| `from` | Optional, as `at`: where it takes over from the section before (a tunnel's portal). |

A strip is `"<kind> <metres> <way> <what else>"`. The way a lane runs is
`forward` (away from you), `backward` (towards you) or `both`: traffic keeps
right, so the lanes on the left are mostly `backward`.

| Kind | Is |
| --- | --- |
| `walk`, `plaza`, `edge`, `platform` | Fortau; a gågate's or square's floor; møbleringssone, kantsone; a stop's plattform |
| `cycle`, `cycleway` | Sykkelfelt in the carriageway; sykkelvei beside it. A gang- og sykkelvei: `cycleway 3 both shared` |
| `car`, `bus`, `tram` | Kjørefelt; kollektivfelt; a track of its own. A tram in the lane: `car 3.25 forward rails` |
| `parking`, `shoulder` | Parkering (also varelevering); skulder, kantsteinsklaring, breddeutvidelse |
| `green`, `median`, `buffer`, `noise` | Grøntrabatt, regnbed, a planted middle (`trees` when it has them); midtdeler (`barrier`: with rekkverk); skillerabatt, rekkverksrom, a paved strip between lanes; støyskjerm |
| `unknown` | Only what `"osm"` can't tell |

Tunnels, lids and bridges are levels: `"after": { "ground": ["green ~24
trees"], "levels": [{ "form": "box", "name": "Høviklokket", "level": "~8",
"tubes": [["shoulder 1", "car 3.5 backward", …], ["…"]] }] }`. `form`: `bore`
(tunnel in rock), `box` (under a lid, a concrete tunnel), `bridge`; `level`:
metres down, or a bridge's up, off the lengdeprofil: left out when no
source says; `tubes`: each tunnel tube's strips, from the left. Leave out
`ground` where there's only rock or terrain.

**Widths.** Without `~`, a width is written in the source: `check` looks for
it in the text of the page, or asks you to look again at a drawing you
opened. The sum of widths it states is stated too, and so is one it gives
for lanes alike, shared between them. With `~` it's an estimate, and Planfri shows it so: what you
measured off a drawing to scale, a strip the plan leaves `var.`, one from
another plan of the same kind, or the standard when the source gives only
the class, the total or the profile:

| Source says | Strips |
| --- | --- |
| Four-lane motorway, 23 m (H3); six, 30 m | `shoulder 2.75`, `car 3.5` ×2 (×3), `shoulder 0.75`, `median 2 barrier`, and the same mirrored |
| Two lanes with midtrekkverk, 12.5 m (H2; H5 in plans before 2019, its middle 0.75, 1 and 0.75) | `shoulder 1.5`, `car 3.5`, `shoulder 0.5`, `median 1.5 barrier`, `shoulder 0.5`, `car 3.5`, `shoulder 1.5` |
| Two lanes, 9 m (H1); 7.5 m (Hø1) | `shoulder 1`, `car 3.5` ×2, `shoulder 1`; `shoulder 0.75`, `car 3` ×2, `shoulder 0.75` |
| Tunnel T9,5; T10,5 with one-way traffic; T12,5; T13 with three lanes one way | `shoulder 1.5`, `car 3.25` ×2, `shoulder 1.5`; `shoulder 1.75`, `car 3.5` ×2, `shoulder 1.75`; `shoulder 1.5`, `car 3.5`, `median 2.5 barrier`, `car 3.5`, `shoulder 1.5`; `shoulder 1.25`, `car 3.5` ×3, `shoulder 1.25` |

**From words alone**, a planned section stands when the source settles every
strip and its side ("2,2 m brede sykkelfelt i begge retninger, parkeringen på
østsiden fjernes"): lay the change over today's strips, `~` on what isn't
said, adding up to today's width between the houses. When it leaves you to
guess a strip or a side ("bedre forhold for syklende"), leave `after` out.

**How many.** One for each stretch the plan draws; where it draws one
typical section, that one, mid-stretch. Not two alike side by side: a road
is its own section again only after a tunnel or a bridge that differs. In
order along the line, at most 12, seldom over 4.

**What a section can't show** (a square beside it, crossings, a stop, an
interchange) is drawn on the map: see [map-drawing.md](map-drawing.md). The
sections stay beside it.

**How far out.** The street from house to house, its pavements the
outermost; a square or another street the drawing shows beside it is left
off. Where the project is a road in open country, the road, with the paths
the plan builds along it.

**Which.** The newest drawing of the plan that's adopted or being worked on;
one marked preliminary (`foreløpig`, `utkast`) is said in the note.

- Planned or being built: the planned, with today's beside it. Today's is
  the street before the works, also where some are done.
- Several alternatives and none chosen: leave `after` out. One recommended
  (`anbefalt`): that one, said in the note.
- No planned section to be found: today's alone, where the project rebuilds
  that street; say in the reply that the planned one is missing. For a new
  road: nothing. A stretch that only gets new cables or overhead line isn't
  rebuilt.
- A plan whose section lies off the project's line on Planfri (a road beside
  it, a stretch since moved): leave that one out, and say in the reply that
  the line should be looked at.
- Completed: today's alone, `"before": "osm"` and no `source`, which is what
  was built: one mid-stretch where it's most itself, clear of junctions,
  and one more only where it's another road (a tunnel, a bridge). Pick a
  place without `unknown` strips.

**When `"osm"` is wrong.** `check` refuses it where Statens vegvesen measured
another width than the map's lanes fill: move `at` along the stretch, or
when the plan has fixed the place, leave out `before`. It knows only what's
mapped: a source that says otherwise (parking along the kerb, a tunnel of
concrete) goes before it, as strips of your own with that `source`. A street
`street` reads as half of itself, or beside the project's line, is left
out too.

On a project from `show`, `crossSections` lists what it has, each by its
`id`: change the keys that are wrong and keep the `id`; add new ones without
one. Sections left out of the list stay, and so does a side (`before`,
`after`) left out of one: `"after": null` takes it away, as when the project
is completed and what was planned is now today's.

## Many

"Go through projects with no cross-section and add them" is the go-ahead to
publish: work through to the end without asking, batch after batch.

1. `feedback`, then `find --without-sections` (with `--place` or words when
   the request names some): every street and road without one, those being
   built and planned first, completed last. Leave out those turned down for
   their sections before.
2. Subagents as in SKILL.md § Many projects, at most 12 at a time, the next batch
   when one is done, no more than four of them on Oslo's own streets (its
   case site stops giving out files). One project each while being built,
   planned or proposed:
   > Follow .agents/skills/research/cross-sections.md for <name>,
   > on Planfri as <id>: add accurate cross-sections, change nothing else.

   Completed ones eight to a subagent, today's street alone:
   > Follow .agents/skills/research/cross-sections.md for these
   > completed projects on Planfri: <name (id), …>. Today's street alone,
   > `"before": "osm"`, one or two sections each; change nothing else.
3. Reply with **Publisert** (title — link, what it shows: planned from the
   plan, planned from words, or today's alone) and **Uten snitt** (title —
   why), then `finish`.

A subagent replies `Publisert: <title> — <url> (<n> snitt: planlagt
fra <source>|bare i dag)[, <what to know>]` or `Uten snitt: <title> —
<why>`, a line a project.
