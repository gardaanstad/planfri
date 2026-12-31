# From a plan drawing

The plan documents are on the developer's project page (`Plandokumenter`,
`Reguleringsplan`) or the municipality's; a planbeskrivelse has overview
maps among its figures. Download nothing yourself and don't Read big PDFs:

1. `plan <url> --find kart,plankart,oversikt` lists the pages that mention
   them; `plan <url> --pages --out <png>` shows a dozen pages small. Then
   `plan <url> --page N --out <png>` shows the page with a grid in its
   pixels; `--crop x0,y0,x1,y1` (in those pixels) shows part of it larger.
   Read spots off the grid's labels, not the picture's own pixels.
2. If `plan` says the drawing prints its coordinates (a plankart's frame),
   it places itself: go to 4.
3. Else give `control`: three or four spots on it, spread out, each paired
   with where it is: a station or church by name (`place`), an `address`,
   a `point` (`[lat, lng]` a source gives), the plan's own grid where you can
   read its numbers (`"ntm10": [94700, 1590800]`, east and north; `utm32`,
   `utm33` …), or the same spot on a `map`
   picture (`map`, `px`). Names are rough (a
   few hundred metres); that is enough when you also give `match`: an ink
   on the drawing that shows what OpenStreetMap has (`rail` for today's
   railway, `road`, `main-road`, `water` for shores and lakes, `building`),
   which pulls the drawing onto it. Find inks' colours with `inks`. A page
   with text or other figures beside the map: `crop` to the map.
4. Trace it in the drawing's pixels: `line` (spots along it; with `ink`, it
   follows that colour between them, so a few spots do, across dotted
   tunnel stretches too), `area` (corners), or `fill` (spots inside an area
   filled in `ink`: its outline).
5. `check` prints how well it fits and the drawing laid over the map: its
   roads, tracks and shores must lie on the map's. A line in several
   drawings: `"pieces": [{ "plan": … }, { "plan": … }]`, in order.

```json
"drawing": {
  "plan": "https://www.banenor.no/…/kart.jpg",
  "control": [{ "at": [755, 80], "place": "Stokke stasjon" }, { "at": [435, 651], "place": "Sandefjord stasjon" }, { "at": [480, 418], "map": "m1.png", "px": [512, 300] }],
  "match": [{ "ink": "#b49650", "osm": "rail" }],
  "line": [[755, 80], [634, 163], [559, 368], [435, 651]],
  "ink": "#a80000"
}
```

Plan drawings and traces are graded `likely`, and published like the rest.
