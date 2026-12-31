# The map

**One map.** What there is, what's changing and what there was are one
picture, not layers to choose between. Hold every addition to these:

- **What there is, is in ink.** Land, streets, houses, railways and stations
  are the map's own greys and pale tones, whoever drew them.
- **Colour says something is changing.** The statuses are the only strong
  colours at rest. A line's own colour, a lane's, a vehicle's comes with what
  someone asks about, and goes with it.
- **A project is the thing itself.** A new road is a road, a building a
  building, as wide and in the shape the map would draw it, in its status's
  colour. On something that's there already, that stays the map's and the
  project is a line round it. An outline round nothing reads as a hole: it's
  never used for a dot, a building or a road on new ground.
- **Empty beats full.** Where the map gets crowded, draw less, smaller or
  later, never tighter. Look at the middle of Oslo at every zoom from 10 to
  17 before calling a change to the map done: it's where clutter shows first.
- **Closer in, there's more of the same.** The country, its lines, their
  stations, then streets lane by lane: nothing to turn on, nothing that
  changes place or meaning on the way.
- **Everything answers.** Pressed, a project, a station, a stretch of track
  or a street opens in the same panel. The topmost takes it, in that order.
- **What's asked about comes forward, the rest stays put.** Nothing is
  cleared away for it: the rest steps back a little, in place.
- **Time is one rail**, not a mode: the same map in another year.

**Projects on the map** (`project-paint.ts`, `native-shapes.ts`):

| | New railway | New road | On existing track or street | Area | Dot |
| --- | --- | --- | --- | --- | --- |
| Foreslått | thin broken line | the same | the same | tint 20%, broken hairline | 3.5px |
| Planlegges | a line | a road | outlined | tint 36% | 4.25px |
| Under bygging | dashed track, outlined | a road | outlined | tint 48% | 5px |
| Ferdigstilt | – | – | thinly outlined for two years, then nothing | tint 30% | 3.75px |

- **As wide as the map's own.** A railway has its mode's line; a road is as
  wide as one of its class on the base map (`road-widths.ts`), its class read
  off its number, as signs have it. A new one is at least 1.8px and at most
  9px, on a rim of the map's ground.
- **On what's there** (`isAlongExisting`) is everything finished, a street
  (they're done up, seldom laid), and what its title says is upgraded or
  names by its street. The outline is hollow, so the street or track shows
  through it. More than two years after it's finished (`isLongDone`), a line
  is the map's own, with no outline until it's open, pointed at or focused; it
  answers the pointer as before. Track being laid is outlined on new ground too: how far it's
  come is what's in it.
- **In curves.** A road's or a railway's bends are rounded, up to 5 m off the
  points it's drawn by: they lie some hundred metres apart, and no road has
  corners.
- **An area is tinted**, what's there showing through, with a hairline to its
  shape as the map's buildings have.
- **A dot is a plain disc** on a thin rim of the map's ground. It's 40% of its
  size over the whole country, 62% at zoom 10.5 and whole from 14
  (`gl-map/sizes.ts`), as a city's dots lie close before that.
- **Far out, a line is one plain stretch of its colour**, where it runs, up to
  zoom 9 (`farUntil`): Under bygging 3px, Planlegges 2.2, Ferdigstilt 2, a
  proposal 1.3 and broken. However short, it's never a dot nor in a group.
  What it is, a road or a track, on what's there or on new ground, comes in
  between zoom 9 and 9.5, so the map never rests halfway.
- **In the map, not on it**: over the roads, the streets and the network,
  under every name.
- **Open or under the pointer** a line is wider or its outline a third firmer,
  an area's tint 16% deeper and its edge firm. The keyboard's ring is in
  `accent`, 5px round an area. Open, one that made track there is is that
  track, whole (see [The transit network](#the-transit-network)).
- **Named on the map**, in the status's ink for text, among the places: what's
  being built from zoom 13, planned from 14, finished from 15.5, proposed from
  16, and a long line as soon as it's 120px. A name keeps 34px to the sides
  and 26px over and under from another project's (`titlesApart`), so a few
  stand out: Under bygging first, then Planlegges. It's the title up to its
  first comma, two lines or so; a place named the same gives way to it.
  Hovered, it lights up its project; pressed, it opens it. With a project
  open, only its own name is there.
- In a year to come, what the map can't have yet is drawn whole, as the map
  draws a road or a railway, outlined in Ferdigstilt's green.

They stack by kind and status: dots over lines over areas, and within each,
Under bygging over Planlegges over Ferdigstilt over Foreslått. Proposals lie
beneath every project decided on, and come up only when opened (a hovered one
stays where it is); others come up while hovered and go back after. The logo
and "Planfri hjem" go back to the whole of Norway (`showNorway`).

A Byutviklingsområde, a whole district such as Ensjøbyen, instead draws as
a boundary: a hairline in its status colour with a soft band inside it,
no fill and no dashes, beneath every other project so those inside it
still take the click. Anywhere inside the boundary hovers and opens it.

**A group** is a place's name, written as the base map writes a town's
(13.5px semibold), and how many projects it holds, in the same ink at 12px on
a small grey plate of its own (`--group-plate`, 5px corners): roads and tracks
run right up to it, and a halo doesn't keep so small a figure clear of them. No
ring, no border, no shadow. Only dots and areas are grouped, and only by a
place; those in none stay dots. The groups follow the map as it zooms,
halfway from one step to the next (`map-project-layer.ts`): a place keeps its
label and has its count changed, one coming or going fades over 140ms. Every
step's groups are worked out while the page is idle, so a step costs the
zoom next to nothing; keep it so.

**The legend** (Tegnforklaring) is a table: the statuses down the side, Bane,
Vei, Område and Punkt across, each cell drawn as on the map; under it the
network's inks, a group, a street that's upgraded and a Byutviklingsområde,
and, close in, the streets' ground.

Where there's no WebGL2, MapLibre draws the projects as before: filled areas,
a road as a double line and a railway as a dashed band in the status's colour.

**In a frame on another page** (`/embed`) the map leaves the page its
scroll: the wheel zooms with Ctrl or ⌘ held (a note in the map's middle says so
while it turns without, `ZoomHint`), and one finger moved up or down
scrolls the page, two moving the map. On its own the map takes both.

A press or a tap takes what it's on, the topmost where projects cross;
beside them, the nearest line or dot within reach, 9px for a mouse and 24px
for a finger. On phones the map keeps its zoom as a project opens, centred
above its sheet, unless the project reaches past the map in sight: then it
zooms out till all of it shows, clear of the controls (one that's only a
speck, it zooms in on). Closing it goes back to where the map was. The zoom
buttons and keys keep still the middle of the map in sight, beside the list,
not the window's. Shift and a drag draws a box to zoom to (`map-marquee`:
1.5px in `accent`, washed at 12%; Escape puts it away), and two fingers tapped zoom out a step. Groups glide with the map as
it moves and stand on whole pixels when it's still.

A tooltip on the map (`mapTooltip`) stands over what it names and within
the map in sight, 8px from its edges, the list's among them: moved aside
with its arrow still on its point, and under it where there's no room over. Tab
goes through the projects and groups in sight, no others.

## The base map

The overview is Planfri's own map (`overview-style.ts`, its colours in
`map-palette.ts`), a quiet ground for the projects. It says three things:
where the land is, what it is, and what's built there already.

**Clear of the statuses.** Land and water are pale and of little colour.
Greens are yellower than Ferdigstilt's, water greener than Planlegges, and
nothing is as warm as Under bygging. What's built is in greys. Try a colour
under a project of each status, in both tones, before changing one.

**The land** is plain and flat: one pale tone from far off, with the glaciers
faint on it, forest, fields and parks coming in from the app's zoom 9 to 11,
each its own tone. No slopes, no sea depths, nothing standing up in 3D: they
were tried and dropped. Norway stands out by its neighbours being fainter:
beyond the border roads and towns are half as strong, and every name is one
quiet grey. Towns are a warm grey, firmer the further off they're seen; close
in, the ground under their streets. Buildings come in from zoom 14, the taller
the firmer.

**What's built** is in greys, and a project of the same kind is as wide: a road two lines with a light
core (one line from far off, opening into two where the core has room), a
railway a band with light dashes in it. The greater the road, the wider and
the firmer its lines. In a tunnel a road's lines and a railway are dashed. A
bridge runs over what it crosses. Sidings, yards and tramways are a thin
line each. Ferries are dashed lines on the water: a road goes on over it.
Road numbers are on plates as on the road: white on green for European
roads and riksveier, black on white for fylkesveier, round ends for a ring
road.

**Names** are in IBM Plex Sans, as the site is, in sentence case; water's
in italics. Weight and ink rank them, more than size: cities semibold,
towns and the parts of a city medium, villages, neighbourhoods, islands and
streets regular and quieter. Only a country's and a county's name are in
spaced capitals: a country's until the country no longer fits, a county's
from zoom 6 to 9.

The land's own names lie along what they name, spread out: a fjord's down
its middle, a valley's beside its road, a mountain's, a glacier's or an
island's in a soft bend over it. The tiles have none of these, so they're
Planfri's own list (`scripts/names.py`), where a name is added with its ends
and the zoom it comes in at.

A place with a sign has it on the spot: a triangle for a peak, its name under
it; a ring for a station, a cross for a hospital, an aeroplane for an
airport, their names on whichever side is clear. The signs are letters of the map's own font.
Universities, museums, theatres, libraries, town halls and stadiums are named
from zoom 15 with no sign. The transit layer names the stations itself, so
the map's go while it's on. The letters are made from the font by
`scripts/letters.ts`; one they lack (a Cyrillic name with no other) is in
Noto Sans.

**Names keep clear of the projects**: of groups at every zoom, of dots and
lines from zoom 9.5; farther out names lie over those, on their places. One in
the way moves just past its place (0.75em), to another side of it, or goes; only a
city's or a town's stays, under the line, if no side is clear. It keeps the side
it's on for as long as that's clear, so no name hops about as the map zooms. A name is written once where a
part of town shares it with its station, and a street's again only 300px on.

Borders are drawn on land only: a country's a line down a soft band, a
county's dashed.

After changing any of this, bake (`bun scripts/bake.ts`) to see it.

While the map comes up, nothing stands in for it: no picture of Norway drawn
ahead of time. What's seen is the map itself, as soon as it can draw.

The base map's names and plates come and go one by one, fading over 200ms
(at once where motion is reduced), never all together: zoomed past a step,
those up stay until the next tiles are in, and a name on both sides of the
step doesn't move. Plates keep whole pixels while the map is still, so
their numbers are sharp; while it moves they glide with their road, and ease
onto whole pixels as it stops.

## The time rail

Every year from the first railway (1854) to the last planned project. It's
off at first: "Tidsreise", a mode among the map's controls, brings it up at
today, and that or its ✕ puts it away, the map back at today. The browser
keeps it; a link with a year opens with it. It lies along the map's foot, a
`mapTile` 54px tall and at most 640px wide, centred in what the sidebar leaves
in sight, 16px up; on phones over the map's top.

From the left: play (from today or the end, the whole of it: 0.1s a year
before the last thirty, 0.7s after), the year in `text-item` ("I dag" at this
one), and the track. The last thirty years and those ahead have two thirds of
it, those before stand closer (`yearScale`). Over it, what was built when, a
2px bar a year: kilometres of track in ink, projects done in Ferdigstilt's
green, those to come in Planlegges' blue; past the knob, at 35%. Under it a
tick a decade and "I dag" at this year, a button back to it. At rest the
track is grey; in another year it's filled in the accent up to the knob.

In another year the map is as it was, or will be: each project in its status
then, and the network's lines and stations there then, in a year gone by those
opened that year and the one before in green. The base map's own railways go, and before 1960
its roads fade to 45% and lose their plates: they're today's. Railways since
closed are there while they ran, and what newer track took the place of until
it did. Stations are named there as they'd be on the base map, a line's small
stops from zoom 11 or so. The list leads with the network ("Banenettet
i 1909: 2 400 km") and what opened or closed that year, a row each as a
project's; pressed, the map frames it. Another year has no timetable: its
lines are named, with when they opened, but don't open. The years come from
`assets/transit-history.json`.

## The transit network

**At rest** the network is part of the map, in ink with no hue of its own
(`restPaint`): each corridor one line, thinner than any project's, the
trains' firmest, then the metro's, then the trams'. The railways are there
from the whole country, stations, the metro and the trams as the map comes
closer (far out they're 45% as strong, no more than the main roads, for the
projects to stand out; whole from zoom 10.5): small rings on their lines, three quarters of a zoom later than when
it's brought forward. The base map names the stations among its other places,
and keeps its road plates. No badges, no vehicles, no boats (the base map has
their routes). Close in, over the streets, it thins out, and a tram's line
goes: its rails are in the street. It's read once the map has its own first
view in: far out the railways alone, from a file of 14 kB (`farOf`), and all
of it from zoom 7.5.

**Track a project finished in the last two years made is outlined** at rest: a line in
Ferdigstilt's green on each side, 0.7 to 1.7px wide and a little off the lines
(`outlineGap`), the map's tone between. It says there's something to read
there, and where one project ends and the next begins. It's of the projects
the map shows, so it goes with a filter that leaves them out, and in another
year it's of those done in the two years up to it. Older track, Grorudbanen's
say, has none, and is still found under the pointer. Those being planned or built have lines of
their own, drawn alike. Brought forward it goes: there the lines' own colours
are what's read.

**An open project's track is one line** in Ferdigstilt's green
(`openWidth`, 5px at zoom 14) over the network, on an edge in the map's tone,
from its stretch's panel and its own page alike, and brought forward too. The
project is what's asked about, so nothing of the lines on it shows: no colours,
badges or rings. Its own stations are named, its name stands beside it, and
the rest of the network steps back. A line asked about from its panel, pointed
at or opened, comes out in its own colour with its badge, and the project is a
thin outline round it (`drawRound`). A project less than nine tenths on the
track keeps its own drawing.

A station named for what's brought out is named once: the base map's name for
it, or for the part of town it shares it with, goes. The base map's names keep
off what's brought out, though they may lie on the thin ink of the rest.

Pressed or pointed at, it answers as below: a line picked lies over the
network in its own colours, with its stations' names and its badges, while
the rest keeps 55% of its ink and the projects step back as for an open one.

**Brought forward** ("Kollektivtransport"), on the same map, it's read for
itself. The list stays (on phones it folds down, for there to be a map to see
under the bar), and the transit projects. The base map steps back for
it: main roads and the names of neighbourhoods and villages at 60%, its own
railways and ferries at a third, no road plates and none of its stations'
signs. While projects share the map (its own then: what runs on rails, and
Kollektiv) the network steps back a little in turn: its colours mixed toward
the paper (not faded, which shows dots where strands overlap), badges,
stations and names a little lighter; what's brought out, picked or under the
pointer keeps its full strength.

Its lines are drawn over the base map's roads and under its labels, each
on an edge in the map's tone, in what the view colours them by:

- **Linjer**, what runs on them: trains in one deep navy and trams in one
  blue, so lines sharing a way merge; the metro's lines side by side, each
  in its own; boats dashed in one blue, whoever runs them.
- **Hyppighet**, how often: a corridor is one line, wider and deeper in one
  violet the more trips an hour run it each way (on the dark map, lighter),
  with the number on plates along it ("22/t").
- **Fartsgrenser**, how fast it may: blue for slow to red past 200, grey
  where none is known, plates with the limit along the longer stretches.
  This view and the last are of what runs on rails alone.

At a junction each line carries on from its own place in the bundle, in one
curve with no corner at the node: where bundles meet in another order the
strands weave over to their places before the next station, one line's always
over another's, a thin gap in the map's tone between them. Lines of one colour
(trains, trams) merge where they meet.

Each mode fades in on the way to the zoom it's read at: trains from the
whole country, boats from 8, the metro from 10, trams from 11. Far out, tags
name the railways (Dovrebanen, Follobanen) in the trains' navy on the map's
ground, until the trains' own codes take over at 11.5 (the plates at 8, in
the other views).

A station is a disc on its line, or a pill with round ends across its
strands, in the map's ground with an edge in ink, growing in as the map
comes to its zoom. Its name, in ink with a halo, stands clear of the lines:
off the pill's end, past the strands, else to a side; one that could only
lie across lines waits for the map to come closer, unless it's a hub's. The
most important are placed first, by rank and then by how many lines call.
A name has one place at each half step of the zoom, whatever the view, so
names stand still as the map pans, and those of stations coming into view
are there already; as steps change they fade one by one. The base map's
labels keep off the lines, stations and names, and leave out a town whose
station's name is up. Line codes go on badges with round corners, evenly
along longer corridors.

A picked station is marked with an `accent` halo in its pill's shape (both
ends of a picked stretch), one under the pointer with a thin ring in `ink`.
A line brought out (picked, hovered in a panel, or an open vehicle's) is
drawn once more over the rest, which fade back to a sixth, badges and
stations to a fifth, over 200ms; its stations are named two steps sooner,
and no others, and its badges are down to its own code. A corridor under
the pointer is named in a tooltip as a project's is: a badge and its route
for every line on it, by code, then how often they run together; a station
whose name the map leaves out, by its name and mode. Stations and lines take
a press's hand, and no tooltip shows while the map moves.

Live vehicles are drawn as what they are, seen from above, in their line's
colour with a rim in the map's tone. A train, metro or tram is a plain slim
body lying along its track, bent as the track is: its nose drawn out, which
says which way it goes, its tail square, and close in (from about zoom 14) gaps
between its cars, four of a train's, three of a metro's and two of a tram's. No
windows, roofs or arrows: at this size they're specks. A train is the longest
and a tram the shortest; one that doesn't say which way it faces is as round at
both ends, and only one off any track that doesn't is a disc. A boat is a hull
with its bow ahead, a deckhouse aft and, while it's under way, a wake; a bus a
small square-nosed body with a windscreen, where it says it is. Those on rails
are put on their own strand and glide along the track between reports, both
ends on it through its bends. A train too far off to be where it says, its GPS
lost in a long tunnel, is put on the nearest of its own line's track, facing as
it did, and its card says "omtrentlig posisjon". They grow with the zoom, not
to scale: up to zoom 13 what runs on rails is a short straight dash, round at
both ends (a body that short, bent, is a bean), and comes to its length, its
nose and its bend by 14; a bus further out is a dot. Trains show from zoom 6,
metros and trams from 12, buses from 13. Line codes, with round corners as the
badges along the lines have, show only close in (zoom 15, buses 16), clear of
the vehicle however it's turned; one that would overlap another is left out
while it does. One hovered or open is a seventh larger with a glow in its
colour. Vehicles of lines not brought out fade to a quarter and lose their
codes.

It's forward for the visit only: a page loaded afresh opens with it at rest.
Brought forward from another year, the map comes back to today.
While it is, a bar stands over the map's top, centred in the map in
sight, in two rows with a hairline between: on desktop a `mapTile`, 54px in
line with the corner card and 40px under it, on phones a tile the width of
the sheets, its corners 22px (`phoneBar`), 44px each, 8px from the screen's top: what's
in it, 36px tall and 4px in, is round at its ends (the segments and their
track, the ✕'s and the switches' washes), concentric with its corners.

The first row says what's drawn: the view, a segmented control 36px tall as
the washes are (`tileSegmentedFrame`, `tileSegmentedOption`, a radio group
the arrows step through; "Fart" for short on phones), two checkbox cells
(`tileCell` with `cellWashLabel`, a `CheckBox` and the label in `text-ui`,
muted, in ink while checked): "Kjøretøy", its box a spinner while vehicles
are still to come, and "Prosjekter" (the transit projects), then a hairline
and ✕, which puts it back at rest. On phones the bar goes while a sheet stands at full height, where only
its upper edge would show. The second is the view's key. In Linjer each mode is drawn as the
map draws it (`tileKeyChip`), and a press leaves it out of the map or brings
it back: left out, it's struck through and its sample fades. In the other
two, a scale with the values it's read by. On phones the switches lead the
second row, which scrolls on to the key. Nothing else explains the layer: the
legend is the projects'.

Railways being built draw in any of these views (at rest they're projects, as
any other), under what runs: one dashed line
each, in Under bygging's colour (as their projects are), in the speed view in
the colour of the limit they're built for. Hovered, one is named as a
project is (its project's title, then its mode or limit and when it opens),
and a press opens its project, even while projects are off.

**Track a finished project made** knows its project (`lib/transit-projects.ts`
follows each project's drawing along the network), in every view and with
projects off. Under the pointer its title and year lead the tooltip, over a
hairline and what the view says of the line, and all of the track it made is
marked: a band under its lines in Ferdigstilt's colour, a third of it mixed
into the paper, with an edge in the whole of it, wider than the lines by 6 to
18px as the map comes closer. Opened, it's drawn whole instead (above), and a
project's row in any of the panels marks its own while pointed at. Of several
on a stretch, the shortest made it: a tunnel's own project before the whole
line's electrification. Track no project made is named with its line and age
("Bergensbanen, åpnet 1909"). A vehicle's card opens on it with a press, with
the card's border and `shadow-popover`, over the projects while open. On phones it
opens as a small sheet instead (`VehiclePanel`): its line's badge and where
it's going as the header, then its line, and how it's running. It holds no more
than that, folds to its header as the map is moved or it's swiped down, and
takes the next vehicle pressed in place; it goes with the vehicles, as they're
turned off or the year changes. Projects take the pointer before
vehicles, and vehicles before lines.

A picked station opens as a **panel**, in a project's place (picking one
closes an open project, and opening a project closes it): a sidebar layer
on desktop, a sheet on phones resting at `middle` or `full` and carrying
the map controls as a project over the map does; the map moves the
station clear of it. A tap on the map away from stations closes the sheet;
on desktop the panel stays. Its `PanelHeader` holds the station's name;
under it a `text-xs muted` line of modes and what the list shows, then
tabs (Avganger, Linjer). Rows are the list's,
hairlines between: a line badge, the destination in `text-body` with its
platform (or "også …" for other ends) under it, and the time or frequency
at the end in `font-medium` (late: the timetable's time struck through
under it; cancelled: "Innstilt" in `danger`). A line row washes as list
rows do, bleeding past the text, and opens the line, a chevron at its end;
one the map doesn't draw (a bus) has neither. Under them, "Prosjekter ved
stasjonen": the transit projects within a kilometre, those being built
first, five and then "Vis alle". Loading, failure and nothing to list use
the shared loading line and `EmptyState`.

A **line** has a panel too, from a row of the others or a press on a
corridor it has to itself: its badge and mode in the `PanelHeader`, the way
it goes in `text-item` under it, then three figures side by side (how often,
end to end, how many stations), and its stations down a rail in its colour,
from the end its name begins with: each a row that opens the station, with
the minutes to it at the end and up to four of the lines to change to beside
its name, its own mode's first. Under them, "Prosjekter langs linja". The map
frames the line beside the panel as it opens from another, and a station
opened from it; opened from the map, only what was pressed moves clear. A
panel opened from another has a back arrow to it.

A press on a line picks its stretch between the stations either side and
opens it as a station's panel does: the `PanelHeader` holds "Vest – Øst",
the `text-xs muted` line its modes and window, then a group for each
way, named "Mot Øst" in `text-item`, of the station panel's line rows (a
line's frequency on that stretch). Lines that don't run in the window
are named in a last `text-xs muted` line. The railway's name (Østfoldbanen)
stands beside the modes.

Where a finished project made the track that was pressed, the stretch opens
even if one line has it to itself, and the panel **is the project's page**
(`ProjectPost`, given the stretch as `track`; see [project.md](project.md)),
never a version of it: a project looks and works the same however it's
opened. Two things are the stretch's. How long the track is, a figure of its
plate ("Lengde 22,8 km"), and what runs there, a tab of its own before the
others and the one it opens on: "Avganger", with "Oslo S – Ski · hverdager
kl. 7–19" in `text-xs muted`, the lines each way, and last the other projects
on the stretch, planned ones too. The map stays where it was pressed. The
address is the project's meanwhile, so what's copied, loaded again or come
back to after logging in is its page. Stepped back to from a line or another
project, it stands as it was left. On phones, a tap on the map closes it, as
a station, but folds it while it's edited. Until the project's code is in, the
stretch has a panel of its own, which lists the project.

## Streets, close in

**One map, getting more detailed** (Gatebilde, in the code). From zoom 15.5
the overview is OpenStreetMap's streets drawn to scale, lane by lane (whole
by 16, `streetZoom`): each strip at its width in metres along its way, so
it is as wide on the map as on the ground at every zoom. There's no mode to
turn on, and nothing changes colour, width or place on the way in:

- **The same colours** (`street-palette.ts`, made from `map-palette.ts`).
  A carriageway starts as the base map's road and deepens to a pale asphalt
  by zoom 17 (`deepens`), for its lines to be seen on; sidewalks are near
  white (a step up from the ground in dark), verges the parks' green. Cycle
  and bus lanes keep Oslo's red and a slate blue, but so faint that a
  project's status is the only strong colour in sight: try a change under a
  Planlegges line along a bus lane, in both tones. `streetPalette`, the
  strong colours, is for cross-sections alone.
- **The same houses, parks and water**: the base map's own, drawn over the
  sidewalks, which tuck in under their walls, and under kerbs and asphalt.
  Flat, as the land is: no shadow under a house or a tree.
- **The same widths and names.** The base map's roads are to scale from
  zoom 15.5 too (`toScale`), and deepen to the same asphalt; its street
  names firm up on a halo of that, beside a project's line where one runs
  down the street.
- **Where there are no streets to draw** (not in yet, or not to be had),
  the base map's own roads stand, and nothing is said of it: it's the same
  map with less on it. A tile's streets fade in over it as they come (250ms,
  at once where motion is reduced).
- **There as the map arrives** (`street-source.ts`): a tile takes a phone
  some tenths of a second to make, so those where a flight, a throw or a
  zoom step ends are begun on as it sets off, none that it passes, and from
  zoom 15 the two in the middle of a map that stands still or comes closer.

What's drawn, in order:

- **The ground between** (`street-fill.ts`): gaps up to some 8 m wide
  between a street and what runs along it, and small holes, are filled, so
  a street has no empty patches at its corners and refuges. By a sidewalk
  it's paving, as the sidewalk; by a cycleway along a road without
  sidewalks, grass; between carriageways, asphalt where they're a metre
  apart or less, a double yellow line down it, else an island. Between a sidewalk and a house less than some 4 m off, paving to the
  wall, never over a lawn. Blocks, parks, car parks between their rows,
  wider ground and the bend of a corner without sidewalks stay the map's
  own.
- **Traffic islands** (`street-island.ts`), over the asphalt, which goes on
  under and round them: their sides follow the lanes, their corners are
  rounded, and where the lanes run together in a tip they end in a round
  nose of 0.65 m, asphalt past it. None narrower than 1.5 m, a long strip
  1 m, or smaller than 4 m². Paved (`median`) within a kerb; grass where
  trees stand in one, from each to the next of a row along a long one, on a
  lawn or round a cycleway; along a fast road its grass, without a kerb where it's larger than 250 m². A
  crossing goes through one at the height of the street, the kerb cut down
  for it, and a driveway across is the street's asphalt.
- **Driveways** (`drive`), a quieter grey than a street's asphalt, under the
  sidewalks, which run on over them, both showing (`driveover`).
- **Raised strips** (sidewalks, cycleways, green, medians, steps with
  their treads, a tram's bed where it isn't in a street for 15 m or more),
  a cycleway of its own over the sidewalk by it. A bridge's stop for the
  street it comes down to.
  A sidewalk drawn as a way of its own reaches the kerb beside it where
  that's within 3 m, since OpenStreetMap gives its middle and seldom its
  width, going in under a cycleway that lies between them. A path that follows no kerb is gravel (`path`), under the
  sidewalks; one that ends on a driveway stops at its edge. Squares are
  their outline: `plaza` with a name, else as a sidewalk.
- **The carriageway's asphalt**, a kerb showing along its edges where it
  has sidewalks. Where streets meet, their corners are rounded (6 m, 3 m
  at a driveway), and the outside of a bend is filled (`street-net.ts`), so
  junctions read as one surface; the corner touches the kerbs as they're
  drawn, bends and all (`street-corners.ts`). A street mapped as many ways
  is one (`street-course.ts`): each lane goes on in the one like it, one
  that begins or ends opens or closes over some metres, the kerbs swinging
  with them, but where streets come in on both sides each keeps its own
  width. One that parts in two, or two one-way streets that run together,
  go straight on in their halves, their coloured lanes with them, and the
  kerbs flare out to either side with no corner (`flareOf`). Where a slip
  road parts from a road, the asphalt fills in to a nose a metre broad. No
  street's square end shows: it's cut along the one it ends in, one that's
  broader than what it goes on in has its kerb swung in to that one's, and
  arms of two junctions a few metres apart have a corner between them.
  Bends are rounded along the whole street, not way by way
  (`street-spine.ts`: evened out over 3 m to each side, a driveway 1.6, a
  fast road 9), so it runs on through the points where its ways meet, and
  what ends in it ends where it's drawn; a
  roundabout is round, its island grass with a paved edge, over the asphalt
  but under a road that goes through it. A tram's rails always lie on
  asphalt, laid out past them where the street's mapped too narrow, or in
  their own bed. A street ends
  with a kerb at a pedestrian street's edge. Through a house it's faint, its
  edges dashed.
- **Its coloured lanes**: cycle lanes, bus lanes, and a paler grey for
  parking, which stops 5 m short of a junction. A
  street that comes in on one side breaks only that side's; past a lesser
  street a cycle lane runs on, the line by it broken. One that isn't in the
  street past the junction ends before it, at its crossing if it has one; a
  street for buses alone ends in one line. No bus lane is shorter than 15 m.
- **Lines** (from 16.5), where such a street's are painted (tertiary and
  up, or as tagged; never a side street's or a driveway's): yellow dashed
  between the two ways, as Norway marks them, in a full golden yellow that
  stands out from the grey (a paler one was lost in it) and is clear of Under
  bygging's orange; white dashed between lanes the same way, white solid by a cycle
  lane, broad by a bus lane; dashed a metre at a time where a slip road
  joins over a road's edge line. They stop short of
  each street that crosses and of a zebra, not at a driveway; dashes are whole, and no scrap is left between two junctions.
- **Marks** (from 17): parking bays, zebras from kerb to kerb, squared to
  the street where they're drawn less than 20 degrees aslant, a stop line
  before one with signals, a cycleway's way over a street as two rows of
  white squares, tram rails, the arrows OpenStreetMap has painted before a
  junction (`turn:lanes`), 5, 25 and 60 m from it. Other arrows only where
  the side of the street doesn't tell the way: in one-way streets, and in a
  lane that runs against its side. Teeth where what comes to a roundabout
  gives way, and where a ramp ends in a road. From 18.25 a bicycle in cycle
  lanes and "BUSS" in bus lanes, every 40 m.
- **Trees** over all (from 16.25), each where OpenStreetMap has it but one
  just inside a kerb we guess at, which stands on the sidewalk; flat crowns
  of seven sizes, a little darker than the grass. A row standing in the
  asphalt with room for a lane to both sides stands in a planted strip with
  round ends; nearer the kerb than that, or one by itself, they stand past
  it.

**A fast road** (`fastRoad` in `lib/osm-lanes.ts`: a motorway, its ramps,
one signed for 60 or more, a trunk road mapped as its two ways where no one
walks) is drawn as Statens vegvesen builds and marks one (N100, N302), not
as a street:

- **Shoulders** (`shoulder`, a touch paler than the asphalt) past a solid
  edge line, white on its drivers' right and yellow on their left; no
  arrows but those before an exit, larger and farther apart (30, 90 and
  150 m), and dashes of 3 m, 9 m apart.
- **Lanes** open and close over some 60 m, and lie where OpenStreetMap says
  they do on the line (`placement`).
- **Its two ways** (`street-median.ts`) are moved out up to 2.2 m each where
  they'd touch, for a median of 1.2 m at least: paved with a guard rail
  (`guard`) down it, or from 2.4 m grass, its ends round, with one rail in
  its middle that parts in two, one along each side, from some 3 m. A rail
  ends 7 m before a junction. Where the two part from one road, their lines begin once
  they've come apart.
- **Ramps** (`street-ramps.ts`): a ramp's lane is the road's outermost,
  bending out of it. The line that parts it from the others is broad and
  dashed (2 m), whole the last 30 m; from where the two have parted the
  ground between is painted off (`Gore`), filled at its tip, then chevrons
  that point to it, out to a round nose where the asphalt ends. The same
  turned round where one comes in.
- **Grass** along it (`verge`), 5 m to each side and between it and its
  ramps, on the ground under the base map's water and rails; none on a
  bridge, nor along one with sidewalks.

Depth is told from straight above, by order, edges and shade, never by
relief or tilt. A bridge lies over what it crosses, a parapet along each
edge (none across a street that comes in on it), and casts a faint shadow to the south-east on all that's under it (`cast`),
farther the more layers up it is, none where it comes down to the ground:
the only shadow on the map. A
road in a tunnel shows through the ground: its width faintly (`tunnel`),
its edges dashed (`portal`), under everything on the ground, and pressed
only where nothing lies over it; the road grows dark in towards its mouth
(`mouth`), between two walls, a lintel across it. A planned road is
drawn the same.

Widths OpenStreetMap doesn't give are what such a strip usually is on such a
street, and what it doesn't tag isn't drawn. Projects lie over all.

From zoom 16.5 street names are repeated along their streets (`gl-map/vector/labels.ts`'s `alongStreets`): the middle
first, then to both sides, 330 to 660 px apart, the same name never within
260, and where one is taken, between two of them. None turns a corner, or
lies on a zebra unless its street would have none for 520, and each stays
put as the map nears it.

**Only on the overview.** OpenStreetMap's own map shows its own streets,
and of ours only a project's planned one. Preview maps keep the base map's
roads. The transit network lies over the streets as over the rest, and what's
pressed on it is its own; the rest is the street's.

**A street pressed.** From zoom 16.5, where lanes can be told apart, a
street the pointer rests on (350ms: they're half the map, so none is named
in passing) is named in a tooltip as a project is (its name, then what it
holds: "2 sykkelfelt · 2 kjørefelt"), a sidewalk or an unnamed path along it
as the street it's beside. Projects come first: one within reach takes the
press, and while one is open no street does, so a press beside it is still
the map's. Pressed, the tooltip goes, the street is outlined in `accent`,
its cut marked across it as a project's is but without letters, and it opens
as a **panel** in a project's place, as a station does (a sidebar layer; on
phones a sheet at `middle` or `full`, a tap on the map away closing it), the
map moving the street clear where the panel would cover it: its name in the
`PanelHeader`, "Gatesnitt etter OpenStreetMap" in `text-xs muted`, and its
cross-section where it was pressed (the drawing of the project page),
cut across every way within 30 m that runs along it (its own lanes, the
sidewalks and cycleways drawn beside it, tram tracks), as far as its
sidewalks: a park's path past them isn't the street's. The sidewalks reach
the kerb, since the map paves the ground there; what else lies between is
"Annet". A tram's track in a lane is that lane's ("kjørefelt med trikk"),
one tram to a lane, never a strip beside it. A sidewalk between traffic and
the tram or a bus lane is a stop's platform, and a tunnel or a bridge over
5 m off to the side isn't the street's. Where a project plans the street, a
link to it: its page has today's and the planned to compare. Last, a note on
estimated widths and a link to the way on OpenStreetMap.

**A planned street** is what its project's line opens into. Further out a
road is two lines in its status's colour round the road; from zoom 16 the two
part to the planned street's edges, as broad on screen as before, and
between them lies its layout, each section along the stretch nearest its
cut, in the same colours as today's streets. Pressed anywhere on it,
its project opens, framed no further out than shows it. A finished one is
today's street, as OpenStreetMap has it; in Tidsreise, one finished by then
shows as planned.

**Planned or today's**: "Planlagte gater", a button at the top of the map's
controls, over the modes and a hairline, there while the map is in close
enough for streets (15.5) and any project on it has a planned one. Planned
streets are on from the start, and the button is washed with its dot while
one of them shows. Pressed, every one in sight changes to today's, with its
project's line over it, and back, for the visit, and a toast says which
shows now ("Viser planlagte gater", "Viser gatene slik de er i dag"): an
icon alone can't. With none in sight it's plain, and the toast is "Ingen
planlagte gater her" with "Vis nærmeste", which goes to the nearest: hidden
there instead, it was looked for in vain. Over an open project's street it's
that one's too: it and "I dag" / "Planlagt" on the page follow one another,
while the page's own choice changes that street alone.

**A street that's done up, with no plan known** (`isOnStreet`,
`map-drawing/traced.ts`) is that street outlined in its status's colour, as
wide as it is: one line to each side past its sidewalks and cycleways,
evened out over bus bays and gaps, open where other streets come in. It takes
the place of the project's own two lines half way in as the streets fade in
(15.75), and nothing lies over the street's name and lanes. A project about a
tunnel is outlined in dashes, over all it runs under, and never as the street
above. Its name stands clear of it, as of any road drawn to scale.

**A project's street**: while a project's page shows its sections, its street is drawn as planned, outlined in its status's
colour (in `accent` on the map it's drawn on): its sidewalks and green
stopping, with round corners, for the streets that come in on that side.
The project's own line, which would lie over the street's middle, isn't
drawn while its street is, planned or as it is today; nor is another's that
runs along it, within 10 m for most of what shows of it, unless it's open
or hovered. While a plan shows,
today's streets are drawn without what
it takes the place of (`street-replaced.ts`): what lies where it's laid,
sidewalks and cycleways along it where it has its own, and the road the
project is about, by the number or street name in its title, wherever that
runs beside the plan, as a temporary road round the works does, with its
number plates. Streets that cross it stay. "I dag" on the page
changes that street alone back to today's. Each cut is marked as a plan does, from zoom 16: a thin dash-dot
line across the street with arrowheads looking along it and its letter in
a small chip at each end, the section shown in `ink`, the others muted.

**A planned road is one road from end to end**, never one section after
another (`street-joint.ts`, `street-plan.ts`). A section says how it lies
where it's cut; between two it goes from the one to the other:

- **Its line is smooth**: bends drawn as corners are rounded, up to 9 m off
  the line along a fast road and 3 m along a street, down to those of half a
  degree: a broad road's edge shows them.
- **The road itself follows the line**, on whichever level it runs
  (`mainDeck`: the one with most lanes abreast); its ramps and local roads
  lie beside it. A level over or under it lies in its middle unless its
  section says where.
- **Every strip finds itself in the next section**, whatever it runs on
  there, lanes and paths before the grass between them: the motorway's lanes
  go into its tunnel's tubes, a road on a lid parts round the portal into
  the ramps beside it and onto the bridge between them, a path goes on along
  it all. Each comes half way to the other in one S-curve with no kink at
  the joint, over 32 m for each metre aside along a fast road (320 at most),
  as its ways part before a real tunnel, and 10 to 12 along a street (70). By a portal or a bridge the road on the ground
  comes all the way.
- **What only one of them has ends as such a thing does.** A lane closes. A
  ramp runs into the road. A road on a lid or under a bridge that goes on in
  nothing turns, round what's between its ways, so a roundabout over a road is
  a ring. Grass and paths stop at a corner of 12 m, or, no more than 5 m
  broader than what's next, taper into it. Unlike strips in the same place
  give way to each other as broad.
- **One outline, closed**: round the ground from end to end, across an end
  in to a portal, on along the tunnel in dashes. Nothing inside it is
  outlined, a road on a bridge over this one least of all: that has its
  parapets and its shadow.
- **Under the ground** it's quiet. In a tunnel its width shows faintly, its
  outer edges dashed in the outline's colour and those between its tubes thin
  and grey. Under a lid only the outer dashes, and none across a road on it:
  what's on the lid is read first.
- **A mouth** is a wall across each tube, the road growing dark in to it
  over 19 m, in steps too fine to be seen and no further than half way to
  black, between walls that step down.
- **Where its ways part** by some metres (4.5) the ground between is grass,
  its end round. Grass more than some 15 m broad has trees scattered as in a
  park, a narrower strip a row down its middle, none within 4.5 m of a joint.
- **A road for traffic alone** (`isFast`: shoulders, and no sidewalk or cycle
  lane by its kerb) stops for no street that crosses it: nothing does, on the
  ground. A street's plan that begins in a roundabout is drawn from where it
  leaves it.

The names of streets it takes the place of go with them, but where it's that
street itself, within 9 m of its line.

After a change to any of this, look at every plan's joints, not only the one
at hand: each project's sections are another case.

**A planned street in town meets today's as streets do** (`joining.ts`).
Where a section is all on the ground, with lanes and not for traffic alone,
it's one of the tiles' streets from end to end, not laid over them, so every
junction has what today's have: corners rounded from kerb to kerb with the
sidewalk round them, lines and bays that stop at the mouth, trams that run
through, and teeth where buses or trams run in the planned one.

- **Bus and cycle lanes run through** in their colour wherever they go on on
  the other side; one that ends does so on a line straight across it, and
  what's left of today's before a plan without one has none.

- **A side street comes to the plan's line**, however many of today's points
  it had there. A driveway goes in under the sidewalk, which isn't broken.
- **Green ends round**, 3 m short of a mouth, paving on past it, no tree
  within 6 m. A strip between the lanes stops for what comes in on its own
  side alone, the one down the middle for both.
- **Crossings are whole**: over the plan from kerb to kerb, and over a side
  street out with the new kerb, 3.4 m clear of it at least.
- **Where the plan ends** it goes on in today's street, or to the junction
  that's 24 m on at most; a broad one that today's goes on from in two ways,
  apart, ends square. On today's bridge it's the bridge.
- **At a roundabout it stops** and begins again past it, the island whole;
  but a busway that runs through the middle today goes on through, where
  today's lies, and parts the island in two with round corners.
- **Where one for walking and cycling is crossed** its cycleway goes over the
  asphalt in its colour, the street's corners round up to it. It ends at the
  kerb of the road it comes to.

After a change here, look at every junction of every plan, not one.

**What's drawn on the map** (`lib/map-drawing/model.ts`) lies with the
sections, and takes their place where it's a road that runs where they do
(`over-sections.ts`). Drawn roads are streets among today's
(`street-store.ts`), so whatever today's have they have: corners where they
meet each other or a street that's there, bridges with shadows, tunnels and
lids with mouths, arrows and markings.

- **What's the project's is told by one outline** round it all, areas and
  all (`outline.ts`), in its status's colour, a gap of less than some 3 m
  between two of its things its own ground too: drawn lowest, under the grass and the roads themselves, so
  nothing inside it is outlined. A tunnel's outer edges are dashed in the
  same colour, and hidden under what lies over it.
- **Grass along the fast ones** closes the gaps between them, so a
  motorway with its ramps and local roads reads as one corridor.
- **Under a lid** it's a park: grass 5 m past its walls, with trees clear of
  the roads on it.
- **Today's road goes only where the new one is drawn**, by its number or name
  as above; the rest of it stands till that's drawn too. Streets the drawing
  says are gone (`gone`), a temporary road or an old bridge, go whole.
- **A press on any of its roads opens the project**, over the ground or under
  it, not on the ground between them.
- **Where a drawn road's strips change** all of it is in the broader of the
  two: what goes on runs straight on, a new lane opens from the change by its
  edge, a metre in ten along a fast road and in five in town, and what parts
  the ways begins with a round nose. Into today's street it narrows over 15 m.
- **Junctions between fast roads on the ground** have corners of 12 m; the
  edge line across from the side road runs on. A ramp has no line of its own
  in the lanes it leaves, and theirs is dashed past it.
- **Houses go for what's built**: one a quarter of which lies under it, or
  that a road's middle runs through, all of it; one less in the way stays.
- **Where the laid street stops for one that's drawn** the two are one road:
  no edge across the joint, its strips led into the drawn road's lanes as at
  any junction, the grass along a drawn one drawn in to its asphalt. No bit
  shorter than 15 m is laid between two that are drawn. A drawn ramp that
  joins it, or a path along it, leaves it be. A drawn street that ends at it
  or crosses it, and a roundabout, has round corners, and a bridge its shadow.

**What's drawn besides roads** (`shapes.ts`) is the ground's own: its colours
are the base map's or a street strip's where there's one, else as pale, and
flat. Nothing has a shadow or an outline in the status's colour.

- **Surfaces** keep their corners as drawn. A square, lawn, gravel or sand
  lies under the streets' sidewalks and asphalt, over the ground between
  them, and today's paths there go; today's trees too, but on what's green.
  Water has a shore and a house a thin wall, each a shade darker; a house
  lies over the base map's. What's raised (an island, a platform; paving or a
  sidewalk laid over a road) has a kerb, a sidewalk only by the lanes, so it
  grows out of the one beside it. A bed has shrubs scattered in it.
- **Lines** at the size they're painted or built: a crossing's bars half a
  metre each and apart, along the traffic, on asphalt no lane's lines run
  through, a tram's rails over it; a cycle crossing's squares; a stop line of
  0.4 m; the teeth of a "vikelinje" towards who gives way, who sees it from
  left to right. Screens and fences show their posts, a hedge its leaves.
- **Things** are known by their shape from zoom 18 and stay to scale: a
  bench's slats, a shelter's glass with its back closed, bicycles in a rack.
  Vehicles are scenery: near white in a thin grey edge, never a line's
  colour, which is the live ones'.
- **From the zoom their like shows**: surfaces from the start, trees from
  16.25, kerbs and lines from 16.5, furniture and vehicles from 17, a
  bicycle's mark from 18.25.
- **On the laid street** markings, trees and furniture lie over it, crowns
  and what stands by its edge over its outline too.
- **An area gives way to the surfaces drawn in it** close in, as a line does
  to its street.
