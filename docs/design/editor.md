# Editing a project

- **Editing a project** (new, or in place in its post): written as the
  page it will become, never a boxed form. One component lays out both
  (`ProjectFields`, with `TitleField`):
  - **Fields have no box.** The title is a bare field in the title's own
    type; the description reads as body text; facts are **rows** (a 16px
    muted icon and name in a fixed column, the value written in place,
    hairlines between). Map, timeline, description and photos are sections
    under a `text-item` heading. Nothing is marked optional: the dock says
    what's required and left. A fact's source ("Kilde: https://…"), and a
    budget's "Tidligere anslag", unfold under it once it's written
    (`Follows`), so an empty form is its facts alone.
  - **The rail** (`rail`) is the one mark of editing: a 2px line in the
    gutter beside a part: `ink/40` while focused, `accent` once changed, `danger` when it can't be saved. A
    changed part also ends in a revert (↺, "Tilbakestill …"); a section
    says "Endret" by its heading. Errors sit under the value with an
    alert icon.
  - **The dock** floats over the end of the scroll, 12px clear of the
    edges (`max-w-xl`, `rounded-2xl`, `shadow-float`), the page blurring
    out under it (a bottom `EdgeBlur`). Status on the left, actions on the right, the primary last.
    Editing, the status is the change count as an accent number; pressed,
    it unfolds a tray above with each change, old struck through over new
    (a street's sections in words instead: "Snitt A:
    planlagt gate og kilde."), to revert or go to. "Lagre" saves at once; a member's "Send" opens the
    tray for a note and sends from there. "Forkast" (and ✕ or Escape)
    asks in the dock itself: "Forkaste N endringer?", Behold / Forkast.
    New, the status is a ring filling with what's required ("Gjenstår
    kart"), pressed to go there, closing to a check when it's all in.
  - On desktop the drawing has no section in the form: its tools and the
    point count (in `danger` when it can't be saved) float over the
    explorer's map. Phones keep the small map as a section. Points are
    only ever drawn, never typed. On touch, one point picked has a remove
    button by it on the map (`mapPointRemove`, above it, below near the
    map's top), and while points are picked the band drops "Fjern alle
    punkter", so it has one trash and fits a phone.
  - **Ways to draw** (`DrawWays`, a segmented choice of icons, the chosen
    one named beside its own on desktop): point by point; for an area
    *Rektangel* (two corners across, its sides the way the nearest street or
    wall runs), *Sirkel*, and *Fra kartet* (the building, ground or block
    between the streets under the pointer, shown before it's pressed); for
    both *Frihånd*. A tool that makes one shape puts itself down after;
    Escape puts any down. Its hint stands where the points' does.
    - What's taken from the map can be another shape at the same spot:
      "Bygning | Eiendom | Kvartal" over the map's foot (`MapShapeChoice`),
      only those there are, there and then, the one chosen taken next time
      too. One that lies against what's drawn joins it.
    - By hand, the stroke is cleaned as it's let go: along a road or a
      railway it followed, square where it's a building, smooth where it
      bends. From one spot on the drawing to another, it's that stretch of it
      drawn over; from a route's end, it goes on.
  - **Helped along** (`lib/draw-geometry.ts`): a point off the map's lines
    falls in line with the drawing's own, straight on or square to the
    sides beside it, dashed guides saying to what; Shift goes in steps of
    15°, Alt frees it of both. A tag by the pointer (`draw-measure`) says how
    long or large what's being made is, the status how large it all is, or
    that its outline crosses itself.
  - **"Rydd opp"** makes the drawing clean in one press: corners square
    where most are, bends smooth, stray points gone. Pointed at, it shows
    what it would make over a faint drawing; faded, there's nothing to do.
    It never undoes a corner rounded on purpose, nor changes what it has
    made itself.
  - **A corner pressed** has a handle inside it: pulled further in, it
    rounds it. Points picked can be rounded, made a straight or a smooth
    stretch, or dragged together ("Velg alle" picks them all). Undo has its
    redo, there once something's undone.
  - **"Nå" on the timeline** stands over the latest event or post that has
    happened in the step it's in or after, else over the step. Put by
    hand on an event, a post or a step (`nowAt`), the line is solid that
    far and no further. Unchosen, an event offers it as a dot-sized dashed
    ring above its dot, so close neighbours never cover each other.
  - **Steps** come off by their dot (any but the last one left; the one
    it's in hands "Nå" back to the step before). Under the line, dashed
    chips put on what the last stretch lacks, where it belongs ("+
    Foreslått" first, "+ Ferdig" last; after "Lagt på is", the way on), and
    "Lagt på is" sets it aside: a shelved proposal after the step it's in,
    nothing ahead. Under "Kilder og detaljer" each step has its phase (a
    quiet select), earlier and later arrows and its source, and "Legg til
    fase" puts one at the end: any way a project took can be drawn.
  - **Gatesnitt** (a line in a street's categories, or one that has
    sections; `CrossSectionInput`): on a hairline, "Snitt A" (or, with
    several, their letters to choose between), its name as a bare field
    and its trash. Then "I dag" / "Planlagt" ("· tomt" while empty),
    choosing which layout is edited, with a flip to see the section from
    the other way, "Angre" and "Gjør om" (`UndoTool`, `useUndo`) at the end,
    both always there and faded with nothing to do. ⌘/Ctrl+Z, with Shift to
    do it again, works wherever focus went while the editor's the last thing
    used. Escape lets go of one thing at a time, the last picked first
    (`useLetGo`): what's in a hand, a point or strip, its road, arm or level.
    - **The drawing is what's edited**, as the page shows it: each strip a
      button over it (`stripCell`: washed under the pointer; picked, a
      firmer wash), its width in a pill as nothing on the page is, `ink`
      while picked. No line says how: what can be pressed or pulled looks
      it. Pressed, it's picked;
      dragged along the street, it changes places with those it passes;
      picked, an `ink` bar on each edge (`stripHandle`) moves it by 10 cm:
      the neighbour gives or takes as much, and the street stays as wide. The
      street's own edges, any edge with Alt, and the width's field and − +
      make it wider or narrower instead. The drawing holds still meanwhile,
      and draws smaller only as the street outgrows it. Under a plan's width
      a `muted` bracket is today's, and "+2 m" in `warning` says it's wider.
      A lane carried past one going the other way takes its way, so traffic
      keeps right; a press beside them all lets go. From
      the keyboard the arrows go from strip to strip, Alt with them moves
      one and Delete takes it out.
    - **The strip picked** gets a quiet inset box (`surface-subtle`,
      `border` ring): its kind (`ChoiceSelect`, each with its swatch), its
      width (a 44px field in metres with − and + by 10 cm, `smallTool`),
      its way ("Mot nord", "Mot sør", "Begge veier"; by the compass where
      the cut has a bearing), what else it has (`checkChip`: trees, the
      tram, walkers sharing a cycleway), then ← → to move it, a copy and a
      new one, and its trash. Another kind is as wide as such ones are, the
      walk or green nearest taking what's left. A width that can't be has a
      `danger` border, and becomes the nearest that can as it's left.
    - **"Nytt felt"** unfolds a row of strips under the drawing
      (`StripTiles`: `stripTile`, a 40px swatch with its figure over its
      name), scrolling sideways, "Flere" last. A press puts one where such
      ones lie, on the side that lacks it; dragged, it's carried into the
      drawing. The row stays open and in place, so a street is a press a strip.
    - **"Lik på begge sider"**, where the two aren't: the picked strip's side
      on both, or the left one, shown faint while it's pointed at.
    - **An empty layout is started from a picture** (`StartCard` in a
      `startGrid`, three to a row): each way to start drawn small over its
      name, "Som i dag", the common layouts, "Fra OpenStreetMap" (today's,
      cut where the section lies; a map icon, spinning while it's read),
      "Fra karttegningen" where a road is drawn there, and last, dashed,
      "Felt for felt". A planned one cut from the drawing says it's shown on
      the page alone, and can be read anew as the drawing changes.
    - Under it, "Sted langs gata" and which way it looks ("Sett mot nord")
      on one `text-xs muted` line over a slider for it
      (`slider.module.css`, Tidsreise's), and its source. The
      map the line is drawn on shows the planned layout under it and marks
      each cut, following as they're edited.
    - **The map comes to what's edited** (`use-drawn-view.ts`): each section
      once, as it's chosen, added or first worked on, not
      where it's well in view, nor as one tabs through its fields; it pans
      along with the slider, and ⌖ "Vis i kartet" (`ShowTool`) always comes.
      Never under a hand on the map. The line itself is thin and dashed
      meanwhile, its points gone, till the pointer is within 24 px of it, it's
      tapped or a tool is used. A cut is dragged along the line by its letters
      or its own line (`slideAlong`).
    - **Phones** have the map in a 120 px strip over the slider (`PlaceMap`),
      always about the part, today's lanes round the planned; it only shows,
      and pressed (or ⌖) the drawing map comes up large there.
    - **The line drawn anew takes them along** (`lib/line-redrawn.ts`): what
      lies within 25 m of it goes to the nearest spot on it, the rest keeps
      its share of the length; undoing the drawing puts them back.
    - **Levels** (`LevelsEditor`): "Nytt nivå" beside "Nytt felt" adds a
      bridge, a lid or a tunnel, each a start card. The whole cut then shows
      over the fields, a button over the ground and each tube (`levelSpot`,
      ringed in `ink` while picked) and a knob on the picked level
      (`levelKnob`) to move it up, down and aside, its depth on `ink`
      meanwhile: the rest stands still under the hand, with no rock left out,
      and it settles as it's let go (200 ms). Under it, what's picked in the inset box: its name and
      trash, Fjelltunnel / Lokk / Bru with their signs, its depth or height,
      its tubes to choose between, add and take away, and the tube's strips.
    - A road (`isRoad`: one with a number, a motorway, a tunnel) starts from
      a road's layouts, its own "Under lokk" and "I tunnel" first and
      N100's motorway; a street's are behind one card ("Gater"), and a
      road's behind one for a street ("Veier").
    - **Several sections** are chosen along the street, over the one edited:
      the road's profile where it leaves the ground, as on its page, else
      the street from above, each stretch its strips, in the same room. A
      grip where each takes over (`profileEdge`, and a bar across the street
      on the map) is dragged between the two cuts, to a corner within 12 m;
      Alt or the arrows put it anywhere.
    - **A new one** is cut in the middle of the longest part without any,
      clear of junctions, and takes over at the corner nearest half way. It
      opens on "Planlagt" while today's is read by itself, "Som i dag"
      pulsing first until it's there.
  - **Karttegning** (anything in Samferdsel or Byutvikling, a line or an
    area; `MapDrawingInput`): what's drawn of the project on the map itself
    (docs/map-drawing.md), nowhere else (`element-tools.ts`).
    - **Started from a picture** as the others are, by what the project has. A street
      with sections is on the map already, and says so: its cards are what
      comes besides ("Plass", "Trerekke", "Gangfelt", "Rundkjøring"), and
      drawing the road itself anew ("Fra OpenStreetMap", "Fra gatesnittene")
      is a quiet line under them. An area has the same with "Bygning"; a line
      without sections "Fra OpenStreetMap" (what it has under construction
      or proposed along it). Last, dashed, "Tegn selv". What runs along
      another project there isn't read; "Ikke hentet" names whose it is, each
      a press from being taken in.
    - **The map is the drawing's while this is what's edited**: from a press
      anywhere in the field till another field is used or "Ferdig". It's the
      overview then, not OpenStreetMap's own map; the project's line and its
      points are gone.
    - **The tools** over it (`ElementTools`): "Velg", then "Vei", "Rampe", "Flate",
      "Linje", "Ting", "Sett inn" and "Underlag", the names of those not in hand gone where
      the map is narrow. Under them what the one in hand draws
      (`ElementKinds`: `kindTile`, `stampTile`), each a picture of it as the
      map draws it, the one chosen ringed in `ink` and taken again next time.
    - **One way to draw them all**: a road, an area and a line press by press,
      dotted, till Enter, a press on the last point or, round an area, the
      first; Backspace or Escape takes the last back, Escape again puts the
      tool down. What a press lays whole is shown under the pointer first: a
      thing, which goes on being put down (Backspace takes the last back); an area as a
      rectangle, square to the nearest street, or a circle, by two spots (the way it's
      laid before the surfaces, as the outline's "Tegnemåte"); a crossing or a
      stop line, straight over the street it's pressed on; a ready-made one
      ("Sett inn"), set to the junction or the kerb there, its arms the
      streets that meet, an interchange bending as its road does. A car, an arrow and a bench take the way of the
      street. "Rampe" is two presses: the road it leaves, then the one it goes to.
    - **"Underlag" lays a plan under it all**, to be drawn over: a PDF or a
      picture chosen, dropped or pasted, a PDF's page picked by its picture.
      Its paper is let through and its ink lies on the map (light on the dark
      one). One that prints its coordinates lies by them; else a press on it is
      a pin (`tracePin`), pulled from a spot known on the plan to where that is:
      the first moves it, the second turns and sizes it, more even out what's
      off, which the bar tells in metres. "Styrke" is how strongly it shows, and the
      eye beside the drawing's steps hides it for a look at the map. It's
      never saved with the project, and says so.
    - **What a point falls on**: a road's, another road's middle; the rest,
      the edges of streets and others' corners and sides, ringed; else in line
      with its own sides, dashed, as the project's outline does. Shift goes in
      steps of 15°, Alt frees it. How long or large it is stands by the pointer.
    - **A press picks what's on top**, a second what's under it; Shift adds
      more. Each element's middle or outline is a thin line (`--map-draw`),
      broader further out; under the pointer it's washed whole and named as it
      rests there, picked a firmer wash with its points (`elementPoint`,
      `elementBetween`). The map stays where it is for a press on it, and
      comes to one gone to from the form.
    - **Pulled**: a point; a new one from the faint one between two; a picked
      area, line or thing by its inside (else a drag moves the map, and where
      an area fills the view); an area, a line, what faces a way, and several at once, by a
      ring outside it (`elementTurn`), its degrees by the pointer. A road's
      bend is made round as it's let go, roads that meet go on meeting, and the
      end of a long one takes the last 160 m along. What's laid ready-made is
      picked together till it's let go, to be moved and turned, and is then
      elements like any others.
    - **The picked one's box** (`ElementFields`), the same for all of them in
      this order: its name (roads and areas), ‹ 14/78 ›, a copy, its trash;
      what it is, with its picture; its measures; its plane; what lies over
      what ("Over veien"), "Rampe", "I tunnel", "Under lokk". A road then has
      its strips, "Egne felt" or a section's ("Følger Snitt B"), which are
      only shown, to be changed there, till "Løsne fra snittet". One along the
      project's line has "Lag gatesnitt her", across all that's drawn there,
      which is then the way to it ("Vis snitt B"). With a
      road's point picked, "Del veien her" and "Slå sammen". Several are
      counted.
    - **One of today's streets pressed** can only be taken away ("Ta bort");
      those gone are listed under the drawing, each to be brought back.
    - **"Nytt utsnitt av kartet"** names what the map shows now for a picture
      of its own on the project's page; each has ⌖ to see it and its trash.
    - Past what there's room for nothing changes, and the hint and the field
      say so in `warning`.
    - From the keyboard: the arrows go from point to point, Alt with them moves
      the point, or all that's picked, a metre (Shift ten), ⌘/Ctrl+D makes
      one more, Delete takes out the point, or what's picked.
    - **Phones**: ⌖, a start card or "Tegn videre" brings the map up large, the tools
      a row of icons over it under the name of the one in hand, the picked
      one's box under it without a road's strips, which are in the form.
  - ⌘/Ctrl+Enter saves a new project from anywhere in it; Enter alone, in a
    field of one line, never does.
  - **Leaving with edits unsaved** (Back, another project pressed on the
    map) keeps them for the visit: a toast says they aren't saved, with
    "Fortsett", and editing the project again goes on from them. Closing
    or reloading the page asks first.
  - **Someone else saving meanwhile**: only the fields changed here are
    saved, over the project as it now stands, so theirs stay.
