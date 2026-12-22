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
    (a street's sections and intersections in words instead: "Snitt A:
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
      cut where the section lies; a map icon, spinning while it's read), and
      last, dashed, "Felt for felt".
    - Under it, "Sted langs gata" and which way it looks ("Sett mot nord")
      on one `text-xs muted` line over a slider for it
      (`slider.module.css`, Tidsreise's), and its source. The
      map the line is drawn on shows the planned layout under it and marks
      each cut, following as they're edited.
    - **The map comes to what's edited** (`use-drawn-view.ts`): each section
      or intersection once, as it's chosen, added or first worked on, not
      where it's well in view, nor as one tabs through its fields; it pans
      along with the slider, and ⌖ "Vis i kartet" (`ShowTool`) always comes.
      Never under a hand on the map. The line itself is thin and dashed
      meanwhile, its points gone, till the pointer is within 24 px of it, it's
      tapped or a tool is used. A cut is dragged along the line by its letters
      or its own line, an intersection placed by hand by its number, settling
      on one OpenStreetMap has within 12 m (`slideAlong`).
    - **Phones** have the map in a 120 px strip over the slider (`PlaceMap`),
      always about the part, today's lanes round the planned; it only shows,
      and pressed (or ⌖) the drawing map comes up large there.
    - **The line drawn anew takes them along** (`lib/line-redrawn.ts`): what
      lies within 25 m of it goes to the nearest spot on it, the rest keeps
      its share of the length; undoing the drawing puts them back. An
      intersection from OpenStreetMap stays, its number muted and "Utenfor
      traseen" under its name.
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
  - **Kryss** (a street as above, or an area in a road's, tram's or
    transit's categories; `JunctionInput`): built as Gatesnitt is, its head,
    "I dag" / "Planlagt", place slider and source the same
    (`street-fields.tsx`).
    - **"Legg til kryss"** opens the intersections the line meets (or the
      area holds) in OpenStreetMap as start cards, each drawn as it lies
      today over the streets it meets, in their order along it, twelve
      before "Vis alle"; pulsing blanks while they're read. The map marks
      each with a plus (`armKnob`'s size, `accent`), filled as its card is
      pointed at; card or plus, a press adds it. Last, dashed, "Tegn selv".
    - **The drawing is what's edited** (`JunctionTools`), each part with a
      hold that looks it, everything else fixed:
      - a round knob (`armKnob`, 28 px, reaching 44) on each arm near the
        edge: pressed, or its arm, it's picked (`ink`, the arm washed);
        dragged it goes round the middle, its bearing by it, settling on a
        way the street already runs there (the project's line, the arm
        today) or straight across from another arm (a dashed `accent` line
        along it) and never nearer one than 15°;
      - a dashed one with a plus (`armOpening`) where a street could go on
        or there's a wide gap: under the pointer its street shows faintly,
        pressed it's there;
      - each arm's crossing (`crossingSpot`): pressed it's painted or taken
        off, a dashed outline of it on the asphalt where there's none;
      - the corners' radius or the island's as a plan writes it, "R 6" by a
        leader to an `ink` dot (`measureHandle`), pulled in or out, the
        value on `ink` meanwhile.
      A press beside them all lets go of the arm. From the keyboard the
      arrows go from arm to arm, clockwise, Alt with them turns one by 5°
      and Delete takes it out; the rest are among the fields.
    - **It slides** from one layout to the next (380 ms, the sheets' curve;
      at once in a hand and with reduced motion): strips to their new
      widths, corners, arms and island to where they're to be, the old
      marks fading for the new; what can't slide (a roundabout, an arm
      more) fades over.
    - **With an arm picked, the drawing is low** (220 px, 180 on phones)
      and sticks under the panel's header (`closeDrawing`), a window at the
      same scale on the arm's end, over the arm's fields; the plus knobs and
      the measure are away meanwhile. Never while a hand holds it.
    - **Under it, one inset box**: the intersection's own, or the picked
      arm's in its place, with a ‹ back.
      - The intersection's: Kryss / Rundkjøring and Høyreregel / Vikeplikt /
        Lyskryss, each with its sign (`junction-icons.tsx`), as wide as the
        box; a roundabout gets its refuges, and "Kryss" again gives back
        what it was made of while its arms are untouched; "Sentraløy" and "Hjørner" (`MetresField`, a strip's width
        field); "Opphøyd".
      - The arm's: its street and its trash; `checkChip`s for a crossing, a
        refuge ("Trafikkøy") and giving way; its strips, edited as a
        section's are (`LanesEditor`), or taken from one ("Snitt A"); arrows
        for each lane in, toggles in a `segmentedFrame` from the driver's
        left; "Retning" with ↺ ↻.
    - An empty layout is started from a picture too: "Som i dag", "Med
      snitt A" (the section's strips on its street's arms), "Som
      rundkjøring"; with nothing to start from, "Kryss", "T-kryss" and
      "Rundkjøring", and today's "Fra OpenStreetMap".
    - The place slider is there only where OpenStreetMap doesn't say where
      it lies. "Tegn selv" puts it at the junction nearest the street's
      middle, its arms on the streets that run there and named after them, a
      "T-kryss" to each side.
    - **An interchange** (`InterchangeEditor`) is found and started the same
      way ("Ruterkryss", "Med rundkjøringer", "Kløverblad"), and its roads
      are edited on the drawing. One pressed is picked and shows its points
      (`roadPoint`), those far enough apart to take hold of: pulled, a point
      takes the curve about it along, an end turns and stretches the whole
      road, never tighter than 25 m; an end let go near another road meets
      it there, and roads that end in one place move together. A fainter point between
      two makes a new one. From the keyboard the arrows go from point to
      point, Alt with them moves one a metre (Shift ten), Delete takes it
      out. Under it, the road's name, which way it runs, its trash, the
      plane it's in (Under / Bakken / Over / Øverst), "Rampe", "I tunnel",
      and its strips; with none picked, "Ny rampe" and "Ny vei". The roads
      are gone between with the arrows too, Enter picks one.
      - **"Ny rampe" is two presses**: the road it leaves, then the one it
        goes to, each washed in `accent` under the pointer (`roadHitJoin`),
        the ramp dashed between them before the second; it runs off the one
        and onto the other the way they're driven. The chip says which is
        next, and puts it off again.
      - **It comes closer**, up to four times (`InterchangeRoads`): two
        fingers, Ctrl and the wheel, a double press beside the roads, + and
        −; a drag moves it, "Vis hele" shows all of it. One finger scrolls
        the page past it. A road picked fits the drawing by itself. ⤢ in its
        corner gives it the whole screen, without the strips, where one
        finger and the wheel are its own; "Ferdig" or Escape brings it back.
  - ⌘/Ctrl+Enter saves a new project from anywhere in it; Enter alone, in a
    field of one line, never does.
  - **Leaving with edits unsaved** (Back, another project pressed on the
    map) keeps them for the visit: a toast says they aren't saved, with
    "Fortsett", and editing the project again goes on from them. Closing
    or reloading the page asks first.
  - **Someone else saving meanwhile**: only the fields changed here are
    saved, over the project as it now stands, so theirs stay.
