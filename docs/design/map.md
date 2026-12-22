# The map

**Projects on the map**: a project's area fills in its status colour. Once
decided on, a line's shape says its kind and its colour the status, solid:
a road is a double line, the status colour either side of a core in the
base map's tone; a railway, metro or tramway a band of its colour with
short dashes in that tone down its middle; anything else a plain line,
3.5px (5px open). Each lies on a soft casing in the map's tone. A proposal
is a plain dashed line in its neutral grey whatever its kind. They stack by kind and
status: dots over lines over areas, and within each, Under bygging over
Planlegges over Ferdigstilt over Foreslått. Proposals lie beneath every
project decided on, lighter, and come up only when opened (a hovered one
stays where it is); others come up while hovered and go back after. The
logo and "Planfri hjem" go back to the whole of Norway (`showNorway`). The
legend (Tegnforklaring) names the statuses by their lines, then the kinds
(Vei, Bane), then the forms a project takes (Punkt, Område, Gruppe,
Byutviklingsområde) in a neutral grey, hairlines between.

A Byutviklingsområde, a whole district such as Ensjøbyen, instead draws as
a boundary: a thin line in its status colour with a soft band inside it,
no fill and no dashes, beneath every other project so those inside it
still take the click. Anywhere inside the boundary hovers and opens it.

**In a frame on another page** (`/embed`) the map leaves the page its
scroll: the wheel zooms with Ctrl or ⌘ held (a note in the map's middle says so
while it turns without, `ZoomHint`), and one finger moved up or down
scrolls the page, two moving the map. On its own the map takes both.

A press or a tap takes what it's on, the topmost where projects cross;
beside them, the nearest line or dot within reach, 9px for a mouse and 24px
for a finger. The zoom buttons and keys keep still the middle of the map in
sight, beside the list, not the window's. Shift and a drag draws a box to
zoom to (`map-marquee`: 1.5px in `accent`, washed at 12%; Escape puts it
away), and two fingers tapped zoom out a step. Groups glide with the map as
it moves and stand on whole pixels when it's still.

A tooltip on the map (`mapTooltip`) stands over what it names and within
the map in sight, 8px from its edges, the list's among them: moved aside
with its arrow still on its point, and under it where there's no room over. Tab
goes through the projects and groups in sight, no others.

The base map's main roads (`road-style.ts`) stand out from its streets in
warm greys, never a hue, which would read as a status: motorways and trunk
roads furthest from the land's tone, primary roads halfway, tunnels an
outline. Their numbers are on plates as on the road: white on green for
European roads and riksveier, black on white for fylkesveier, round ends
for a ring road.

The base map's names and plates come and go one by one, fading over 200ms
(at once where motion is reduced), never all together: zoomed past a step,
those up stay until the next tiles are in, and a name on both sides of the
step doesn't move. Plates keep whole pixels while the map is still, so
their numbers are sharp.

The transit layer is context, so it stays under the projects and takes no
accent. While projects share the map the network steps back: its strands'
colours mixed toward the paper (not faded, which shows dots where strands
overlap), badges, stations and names a little lighter; lines brought out
and a station picked or hovered keep their full strength. Lines in their
operators' colours over the base map's roads and under its labels (trains
in one deep navy and trams in one blue, so lines sharing a way merge; the
metro keeps its lines apart), a white pill (dark in the dark theme) across
a station's strands, names in `ink` with a halo. A picked station is
marked with an `accent` halo in its pill's shape (both ends of a picked
stretch), one under the pointer with a thin ring in `ink`, and a line
brought out (a picked stretch's, or from a panel) leaves the rest at a
sixth of their strength. A corridor under the pointer is named in a
tooltip as a project's is: a badge and its route for every line on it, by
code; a station whose name the map leaves out, by its name and mode.
Stations and lines take a press's hand, and no tooltip shows while the map
moves. Live vehicles stay quieter than the lines they run on: a train,
metro or tram a capsule turned the way it runs (a train in its line's
colour, a metro in the metro's orange, a tram in the tram's blue), a
chevron in it pointing ahead (a rounded square when its heading isn't
known), put on its own strand of its line and gliding along the track
between reports; a bus a smaller dot with an arrow, where it says it is.
Trains show from zoom 9, metros and trams from 12, buses from 13 and their
arrows from 14; line codes show only close in (zoom 15, buses 16), and a
code that would overlap another is left out. Vehicles of lines not brought
out fade to a quarter and lose their codes. Turned on, the layer clears
the map for itself: projects go off and the sidebar collapses (on phones,
the list's sheet folds down); turned off, both come back as they were. It's on for the visit only: a
page loaded afresh opens with it off, the projects and the list back as
they were before it.
While it's on, a bar stands over the map's top, centred in the map in
sight: on desktop a `mapTile` 54px tall in line with the corner card, on
phones a tile as the map's bar is, 44px and 8px under it. Its lines, stations
and names always show; the bar first says how the lines are drawn, a
segmented control 36px tall as the washes are (`tileSegmentedFrame`,
`tileSegmentedOption`, a radio group the arrows step through): "Linjer" (by
what runs on them, as above) or "Fartsgrenser" ("Fart" on phones; the speed
view: what runs on rails, each corridor one line in its limit's colour, blue
for slow to red past 200, grey where none is known, plates with the limit
along the longer stretches). Then two checkbox cells (`tileCell` with `cellWashLabel`, a
`CheckBox` and the label in `text-ui`, muted, in ink while checked):
"Prosjekter" (off as the layer turns on; checked, it brings the sidebar or
sheet back too, and unchecked sends it away) and "Kjøretøy", then a hairline
and ✕, which turns the layer off. The track and washes stand 8px in from the
tile's edges on desktop (4px on phones), the hairline 8px after the last
checkbox's wash and 6px before the ✕'s (4px and 2px on phones), so the ✕'s
wash reads as far from it as from the tile's edge.

Railways being built draw in either view, under what runs: one dashed line
each on a fainter casing, in the line view in Under bygging's colour (as
their projects are), in the speed view in the colour of the limit they're
built for. Hovered, one is named as a project is (its project's title, then
its mode or limit and when it opens), and a press opens its project, even
while projects are off. The legend's last section follows the view: "Bane
under bygging" in the line view, the speed scale and its greys in the speed
view. With the
sidebar collapsed, Tidsreise's floating slider stands under it. A
vehicle's card opens on it with a press,
with the card's border and `shadow-popover`, over the projects while open.
Projects take the pointer before vehicles, and vehicles before lines.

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
rows do, bleeding past the text, and stays washed (`ink/[0.08]`) while
kept out. Loading, failure and nothing to list use the shared loading line
and `EmptyState`.

A press on a line picks its stretch between the stations either side and
opens it as a station's panel does: the `PanelHeader` holds "Vest – Øst",
the `text-xs muted` line its modes and window, then a group for each
way, named "Mot Øst" in `text-item`, of the station panel's line rows (a
line's frequency on that stretch). Lines that don't run in the window
are named in a last `text-xs muted` line.
