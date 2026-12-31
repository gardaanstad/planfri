# Map drawings

`mapDrawing` shows the place as it'll be, from above: roads, areas, lines
and things, drawn on Planfri's map over today's streets and over the
project's cross-sections. You're good at reading plans and bad at guessing
coordinates, so you never write one you didn't read somewhere: a place is
said by what it's beside, and you look at what came out before you send it.

**When.** As much as the source shows, and no more:

| The plan shows | Draw |
| --- | --- |
| A street with the same strips all along | Nothing: its [cross-sections](cross-sections.md) are laid along its line by themselves |
| That, and a square, crossings, a stop, trees placed one by one | Those alone. The sections stay |
| A junction or interchange rebuilt | Its roads, over the sections that go on either side of it |
| A road or interchange OpenStreetMap has under construction | `"start": "osm"`, then what's wrong or missing |
| Every road in detail, on a drawing you can put on the map | All of it |

Not for a sketch, an alternative not chosen, or a guess at how a junction
might be.

1. `show <id> --out <file>`, and `street <id>` for a street: where it
   starts, the streets that cross it, its strips. When `show` says how many
   roads OpenStreetMap has coming there, try `"mapDrawing": { "start": "osm" }`
   first: `draw` it, hold it to the plan, and correct what's off.
2. Find the drawing: a `C-tegning`, `plan og profil`, `illustrasjonsplan`,
   `landskapsplan` or plankart (as in [cross-sections.md](cross-sections.md)
   step 2). Put it on the map under `plans`, as
   [plan-drawing.md](plan-drawing.md) says: a plankart places itself, others
   need `control`. A drawing whose grid is only lines and crosses with numbers
   you can read takes those: `{ "at": [1086, 1691], "ntm10": [94700, 1590800] }`
   (or `utm32`, `utm33` …; east, north), three or four of them. One on an aerial photo takes
   house corners, each on a `map` picture.
   Then `draw --plan` once with nothing drawn: does the project's own line lie on
   the plan's axis? If not, draw the street as a road with `section`, its
   `path` read off the plan, rather than hang things on the laid sections.
3. Write the recipe, a few elements first, and
   `draw <file> [--at <place>] [--reach <m>] [--plan]`: a few seconds. It
   prints what was made, by id, with what looks wrong, and a picture. Open it.
4. Look: does each thing lie where the plan has it (`--plan` lays the
   drawing's edges over it, `--air` over an aerial photo, `--map` over
   Kartverket's map)? The coloured outline is round all that's the project's,
   drawn or laid from its sections, in its status's colour. Are the lanes right, does what should
   meet meet, does anything stand in the road? Correct, draw again. Go close
   (`--reach 40`) on each part once, then once at all of it. `--no-labels`
   leaves the grid alone; `--ways` lists today's ways there by id.
5. `check`, then `suggest`: published at once, as other corrections are.

```json
"mapDrawing": {
  "source": "https://…/landskapsplan.pdf",
  "plans": { "L001": { "plan": "https://…/landskapsplan.pdf", "page": 3 } },
  "places": { "torget": { "on": "line", "along": "Sofienberggata +22", "right": 13 } },
  "stamps": [
    { "stamp": "crossroads", "as": "korsgata", "at": { "cross": ["line", "Korsgata"] } },
    { "stamp": "square", "as": "torg", "at": "torget", "size": [10, 24], "trees": 8, "benches": 4 },
    { "stamp": "stop", "as": "stopp", "on": "line", "along": "Korsgata +60", "length": 20 }
  ],
  "lines": [
    { "as": "midt", "kind": "crossing", "across": { "on": "line", "along": "Grüners gate -45" } },
    { "as": "traer", "kind": "trees", "path": [{ "follow": "line", "from": "Korsgata +15", "to": "Korsgata +50", "right": "strip 3" }], "every": 9 }
  ],
  "things": [{ "as": "sykler", "kind": "bikes", "at": { "on": "line", "along": "Grüners gate -20", "right": "strip 3" } }],
  "views": [{ "name": "Nytt torg", "at": "torget", "reach": 40 }]
}
```

## Places

| Place | Is |
| --- | --- |
| `{ "on": "line", "along": 120, "right": 5 }` | On the project's own line, 120 m from its start, 5 m to its right (`-5`: left) |
| `{ "on": "Markveien", "along": "Korsgata +20" }` | On one of today's streets, 20 m past where Korsgata crosses. A road drawn here goes by its `as` or id; a way with no name by `"w123"`; a road by its number (`"E18"`) |
| `{ "cross": ["line", "Korsgata"] }` | Where two meet; `near` a place where they do so twice |
| `{ "from": <place>, "north": 12, "east": -7 }` | So far from another. The picture's grid gives these: `from` the middle it prints |
| `{ "from": <place>, "bearing": "east", "ahead": 30, "right": 5 }` | The same along a way: a compass point, degrees, `{ "toward": <place> }`; the line's own when left out |
| `{ "plan": "L001", "px": [812, 455] }` | A spot on a plan drawing, in the pixels `plan … --crop` shows |
| `"torget"` | One named in `places`. Used twice, it's the same point: roads meet there |
| `[59.92, 10.75]` | One a source gives, or `draw` printed |

`along` is metres, `"40 %"`, `"0.35 km"`, `"start"`, `"end"`, a line that crosses
(`"Korsgata"`, `"Korsgata -20"`), or a place, by the nearest. `right` is metres,
or by the strips there: `"kerb"`, `"edge"` (the outermost strip's), `"strip 3"`
(its middle, from the left), each with `+1.5` for farther out; `"-kerb"` is
the left one. The project's line runs as it's drawn; today's streets run
eastward, or northward when they're nearer that way.

A **path** is a list of places, and of `{ "follow": "line", "from": 100, "to":
260, "right": 6 }`: a stretch of a line, or beside it (`"right": [0, 6]` leads
over from the one to the other). `{ "ahead": 40 }` and `{ "turn": 90,
"radius": 35 }` (left: `-90`) go on from the place before.

## Elements

Each has an `as`, a word of yours, which its id is made of (`"as": "rampe-nord"`
is `r-rampe-nord`): draw it again under that and it's changed, not doubled.

| List | Keys |
| --- | --- |
| `roads` | `path`, down the middle of the traffic; or its kerbs, `left` and `right`, each a path, or one of them (with both, a strip marked `"car 3.5 forward *"` takes what's left, else its widest lanes); `strips` as in cross-sections, or `section`: one of the project's by name, which they then follow; `kind` (`motorway`, `main`, `street`, `access`, `path`), `ramp`, `curve` (runs smoothly through its places), `name`, `level` (1 a bridge, -1 under), `tunnel` (`bore`, `box`), `changes` |
| `areas` | `surface`: `paving walk asphalt grass planting gravel water building island platform cycle sand`; `ring`: a path round it (`"curve": true`: rounded), `{ "follow", "from", "to", "between": ["kerb", "edge +4"] }`, or a patch of colour on a plan, `{ "plan": "L001", "fill": [[x, y]], "ink": "#a0b090" }` (`inks` tells it); or `at` with `radius`, or with `size` `[across, along]`; `over` (over the roads: a kerb built out), `level`, `name` |
| `lines` | `kind`: `crossing cyclecrossing stop yield solid dashed yellow rails kerb guard noise wall fence hedge trees`; `path`, or `across`: a place on a line, from kerb to kerb there (`"way": "forward"`: over those lanes alone, for a `stop` or `yield` line); `island`: a crossing's refuge, so many metres across; `width`, `every`, `level` |
| `things` | `kind`: `tree bush bench lamp signal shelter bikes fountain`, arrows `ahead left right ahead-left ahead-right cycle`, `car bus tram`; `at`, a place or a list of them, or a `path` with one `every` so many metres; `bearing` (left out: its lane's way, or facing the nearest road), `size` (a shelter's and a rack's length) |
| `views` | `name`, `at`, `reach`: places worth a picture on the project's page, the one it's about first |
| `gone` | Today's streets that go with nothing drawn over them: `"w123"`, or `{ "street": "Gamleveien", "from", "to" }`, whole ways: `draw` tells which. Those a road is drawn on go by themselves, and a painted crossing within 8 m of one you draw |
| `remove` | Ids, or an `as`, taken out; `["*"]` begins anew |

- A road is one carriageway: a motorway's two are two roads, each with its
  strips as driven (`forward`, its left shoulder first).
- Drawn roads take the place of the sections where they run along them; where
  the drawn part ends, the sections go on.
- Under all lie the areas, the later over the earlier; then the roads; then
  areas with `over`, islands and platforms; then lines and things.
- Roads meet where one is placed `on` another, where they share a place, and
  where they cross on one level. Today's streets meet a drawn road that runs
  over their crossing. Else one is a bridge: `level`.
- `"changes": [{ "from": 120, "to": 180, "level": 1 }, { "from": <place>, "strips":
  […] }]`: the same road, a bridge or with other strips (or another `section`)
  for a stretch. The edge that more strips go on along stays where it was;
  `"keep": "left"`, `"right"` or `"middle"` says otherwise. A path with places
  read off a plan along that stretch says itself where the middle is. `over`:
  how many metres the strips take to change, within the stretch at each end.
- An `as` may be the street's own name: in its own `path` the name then means
  today's.
- An existing element: its `id` and the keys that differ. What's left out stays.
- `"start": "osm"` begins with what OpenStreetMap has coming along the line,
  each road with its lanes, but for those that run along another project on
  Planfri, which it names (`"osm-all"` takes them too); `"sections"` with the
  cross-sections' own roads.
  Either once: then `show` has them by id. `draw --write` puts what was worked
  out in the file as plain coordinates.
- A cross-section of what's drawn, for the project's page: `draw <file> --section
  --at <place>` prints one across every road, square and lawn there, its lids and
  tunnels under it, to put in `crossSections` with a name and `"before": "osm"`.
  One of several roads has `"drawn": true`: it's shown on the page alone, as the
  map has the drawing.

**Stamps** make several elements at once, `<as>-ring-1` and so on, which can be
changed by id. On `at` a place where streets meet, they take the arms there,
or those you list (`"arms": ["line", "Korsgata"]`, or `{ "bearing": 90, "strips":
[…] }`).

| `stamp` | Keys |
| --- | --- |
| `roundabout` | `at`, `diameter` (outer, `ytre diameter`), `lanes`, `width`, `arms`, `islands`, `crossings`, `surface`, `reach` (how far out the arms are its). Only its arms' roads are cut |
| `crossroads` | `at`, `arms`; `crossings`, `stop`, `yields`: `true`, or arms by name or compass point; `signals`, `corner` |
| `ramp` | `from`, `to`: `{ "on": <road>, "along": … }`, `strips` |
| `diamond`, `rounds`, `clover`, `trumpet` | `at` on the main road, which gives its way, bends and lanes; `across` (the other road's way), `main`, `cross`, `ramp` strips, `median`, `radius`, `apart`, `reach`, `crossReach`, `over`. A start: ramps that differ from the plan are drawn as roads |
| `bay` | A busslomme: as `stop`, `length` its bottom's; `depth`, `taper` in and out at each end, `bus` |
| `stop` | `on`, `along` with `length` (or `from`, `to`), `right` (from the kerb), `width`, `shelter`, `bench` |
| `trees` | `on`, `from`, `to`, `right`: `["-edge -1", 6]`, `every`; clear of side streets |
| `parking` | As `stop`; `angle` (90), `depth`, `every`, `cars` |
| `buildout` | As `stop`; `depth` out over the carriageway, `tree` |
| `square` | `ring`, or `at` with `size`; `surface`, `trees` (apart), `benches`, `fountain`, `inset` |

## An interchange

```json
"plans": { "C": { "plan": "https://…/C001.pdf", "control": […], "match": […] } },
"roads": [
  { "as": "e18-vest", "kind": "motorway", "strips": ["shoulder 0.75", "car 3.5 forward", "car 3.5 forward", "shoulder 2.75"],
    "path": [{ "follow": "line", "from": 1800, "to": 900, "right": -8 }] },
  { "as": "e18-ost", "kind": "motorway", "strips": ["shoulder 0.75", "car 3.5 forward", "car 3.5 forward", "shoulder 2.75"],
    "path": [{ "follow": "line", "from": 900, "to": 1800, "right": 8 }] },
  { "as": "lokalvei", "kind": "main", "curve": true, "path": [{ "on": "Strandveien", "along": "end" }, { "plan": "C", "px": [2210, 940] }, { "plan": "C", "px": [2390, 1320] }],
    "changes": [{ "from": 60, "to": 110, "level": 1 }] },
  { "as": "rampe-ost", "kind": "main", "ramp": true, "curve": true,
    "path": [{ "on": "e18-ost", "along": 380 }, { "plan": "C", "px": [2050, 1210] }, { "on": "lokalvei", "along": 170 }] }
]
```

Order: the main road, the one across it with its bridge, the ramps `on` both,
roundabouts, the local roads and paths, then grass, screens and lines. A ramp
needs three or four places read off the plan; `curve` does the rest, and
leads its ends along the roads it leaves and joins.

**What makes it accurate.** Strips are the source's, widths by the same rules
as in [cross-sections.md](cross-sections.md) (`~` for an estimate): a ramp is
`shoulder 0.5`, `car 4 forward`, `shoulder 1.5`; two-lane, `car 3.5` ×2. A
crossing 3 m broad (4 where many walk), an ordinary roundabout 28–45 m across
outside, a ramp's curves no tighter than 25 m, a bridge 80 m or more after
the ground. Places come off the plan drawing: name its spots at crossings,
noses and ends of islands, not mid-curve. Off by more than a lane beside
`--plan` or `--air` is wrong; `--air` shows the ground as it was, and is never a
source. An `advice` line may be left when the plan says so.

## Many

"Draw the interchanges that lack it" is the go-ahead to publish. As
[cross-sections.md](cross-sections.md) § Many, with at most 6 subagents at a
time, one project each:
> Follow .agents/skills/research/map-drawing.md for <name>, on Planfri as
> <id>: draw <what>, change nothing else.

Those OpenStreetMap has under construction first: they're most of the work done.
A subagent replies `Publisert: <title> — <url> (<what's drawn>, fra
<source>)[, <what to know>]` or `Ikke tegnet: <title> — <why>`.
