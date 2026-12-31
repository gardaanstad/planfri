# Map drawings

How a project's streets and roads get onto the map and its page, and how
people and agents draw them. The look is in `docs/design/map.md`; this is
what there is and what lays over what.

## Two things a project can have

| | What it is | Shows |
| --- | --- | --- |
| **Cross-sections** (`Project.crossSections`, `app/lib/street.ts`) | The street cut across, strip by strip, today's and the planned | On the project's page, always; laid along its line on the map by themselves |
| **A map drawing** (`Project.mapDrawing`, `app/lib/map-drawing/model.ts`) | The place from above: roads, areas, lines, things | On the map, over the sections; its views on the page |

Neither needs the other. A simple street has its sections and nothing else. A
street with a new square has its sections, and the square drawn. A motorway
has sections where it's plain road and a drawn interchange half way along. A
large project can be drawn from end to end.

## Four elements

`roads` (a line with strips across, a plane, maybe a tunnel), `areas` (a
surface with corners), `lines` (what's painted, put up or planted along a
line) and `things` (what stands in one place). Each is a plain shape in
`[lat, lng]` with an id of its own; there are no groups, no transforms and no
settings for how things join. Everything clever makes elements and is then
gone: a stamp (a roundabout, a cloverleaf), a recipe, a road read off
OpenStreetMap. So whatever made an element, everything can edit it.

`views` name places worth a picture on the page; `gone` lists today's streets
that go although nothing's drawn over them.

## What lies over what: by rule, never by setting

1. Today's streets (OpenStreetMap's), which a plan takes the place of where it
   lies over them (`street-replaced.ts`).
2. The sections, laid along the project's line (`street-plan.ts`).
3. Drawn roads. They're streets among today's (`street-store.ts`), so corners,
   bridges, tunnels and markings come by themselves. **A drawn road takes the
   place of what runs where it does**, today's streets and the laid-out
   sections alike.
4. Areas: under the roads, or over them (`over`; islands and platforms always
   are), each on its own plane.
5. Lines, then things.

A project on a street that's there with neither sections nor a drawing lays
nothing: today's street is outlined where it runs along the project's line
(`tracing` in `street-replaced.ts`, `map-drawing/traced.ts`).

How 2 and 3 share the ground is `map-drawing/over-sections.ts`. A plain city
street's section is a street of the tiles, as drawn roads are, joined to
today's by `joining.ts`; one with levels, or for traffic alone, is laid along
the line as an overlay, but where a drawn road runs. Where
one crosses, ends there or goes over on a bridge, and up to a drawn
roundabout, that bit of the laid street is a street of the tiles too, so the
two meet as any two streets do. All that's drawn lies in the tiles
(`shapes.ts`), but for what stands or is painted on the laid street, which
lies on the overlay.

The map is told only where each drawing lies (`/api/gater/planer`), and
fetches one as it comes near it (`components/plan-drawings.ts`). Plans are
laid out only then too: all of Norway's at once hold a phone up.

## A road can be a section

`road.section` names one of the project's cross-sections: the road's strips
are that section's planned ones, and change as it does. They're kept in
`lanes` too, so nothing that draws has to look them up; `withSections` brings
them up to date wherever a project is saved.

## A section can be cut from the drawing

The other way (`section-cut.ts`): across a drawn road where it runs along the
project's line, through every road, path, square and lawn there, with what's
over and under it as levels, as today's is read off OpenStreetMap
(`street-cut.ts`). Where it's that road's own strips and no more, it's a section
like any other, which the road then follows. Else it's marked `drawn`: it's on
the project's page, and never laid along the line (`planStretches`), as the
drawing is on the map. Agents have it by `draw <file> --section --at <place>`.

## Ways to make one

- **By hand** on the map, in the editor (`map-drawing-input.tsx`,
  `element-tools.ts` and its neighbours; what's done to the shapes is
  `map-drawing/elements.ts`, a road's own `edit.ts`; what a press picks
  `pick.ts`, and what one lays by itself, stamps too, `placing.ts`).
- **Over a plan** laid under the map (`map-drawing/tracing.ts`,
  `components/trace-*`): a picture or a PDF's page, by the coordinates it
  prints or by spots pinned to where they are, the fit agents' plans get
  (`georef.ts`). It's the browser's alone (IndexedDB, 60 days), no part of the
  project and never sent; PDF.js comes with the first PDF.
- **From OpenStreetMap** (`from-osm.ts`): what it has under construction or
  proposed along the line, but for what runs nearer another project's
  (`sharedOut`), which is told and can be taken in.
- **From the sections** (`from-sections.ts`).
- **As a recipe** (`recipe.ts`), which is how agents draw: places said by what
  they're beside, resolved into the same shapes. `.agents/skills/research/map-drawing.md`
  is the guide; `bun scripts/research.ts draw <file>` pictures it.
