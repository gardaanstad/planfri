# Project page

- **Project page**: under the title, two lines. Where it is, who builds it
  ("Utvikler …") and its site, muted; then its **plate** (`ProjectPlate`):
  the status by its dot and name, when it's done ("Ferdig" / "Planlagt
  ferdig") and its budget, names muted and figures in ink, a budget that
  has moved saying by how much beside it, pressed for every earlier
  figure. Opened by a press on the track it made, how long that is stands
  before the budget ("Lengde 22,8 km"). A figure it lacks is left out, never a dash; a shelved proposal
  is "Lagt på is", as in the lists. What it lacks is a dashed chip each
  under the relations ("+ Budsjett", "+ Ferdigår"), for members, which
  opens the editor with the cursor in that field. Then the phase timeline
  (left out while nothing on it is dated, saying no more than the status), or for a programme what its sections
  add up to and its sections over one time axis. A section of a programme
  names it in one row between hairlines ("Dette prosjektet er en del av
  Ferjefri E39"), which opens the programme.
- **The question** (`ProjectQuestion`, `lib/project-question.ts`): while a
  date on the timeline is in its last month, or has gone by, without what it
  dates, a box right under the timeline (`surface-subtle`, `rounded-xl`, as an
  open consultation's) asks the one thing a reader beside the site can say:
  why in a muted line ("Ferdig ventes des. 2026"), then "Er det ferdig?" /
  "Har byggingen startet?" with "Ja" and "Ikke ennå" (`answerPill`). "Ikke
  ennå" asks when, four years to press; then either asks for a source, which
  may be left out, beside "Send svaret". One thing at a time, each in the
  last one's place, focus following. A member's answer is a correction in
  Forslag, told in Varsler as it's reviewed; a moderator's is saved. Its ✕,
  or an answer, puts it away in that browser until the date changes; one
  settled in Ettersyn isn't asked.
- **Freshness** (`ProjectFreshness`): last over the tabs, one `text-xs muted`
  line: "Sist oppdatert 3. des. 2026", or "Sist sjekket …" where it was
  looked over later and found right (by a moderator, or an agent whose
  research found nothing new), and Historikk; a moderator can say it's been
  looked over ("Merk som sjekket", gone for the day once said). None on one
  that's done, or a programme.
- **Tabs**: Oppdateringer and Kommentarer, the comments' order at the
  line's end. Opened by a press on the track it made, "Avganger" comes
  first (see [map.md](map.md)); the three have their icons only on a desktop
  sidebar that isn't narrow, and the comments are headed by their count and
  order instead, as an update's are.
- **Phase timeline** (`PhaseTimeline`): the project's steps on a line,
  those passed solid, the one it's in in its status colour as far as time
  has come, those ahead hollow; steps named with their dates, events dots
  alone, each named on hover and pressed for its entry in Oppdateringer. A
  phase can come again, named for it ("Lagt på is", "Ny planstart", "Ny
  byggestart", "Foreslått på nytt"); one set aside ends the line, fading
  out. A Ferdig alone stands at the line's end like any other, the line
  fading in on its way up to it with what came before. Stretches from a proposal (its first, or one on the shelf) are drawn
  short unless events fall on them. The share image shows four steps at
  most: the one it's in and those ahead first; a street's with a section of
  both today and the plan draws those two instead, and one with a map
  drawing the place as it'll be, from above: its first "utsnitt", else where
  most of it is, in the frame the outline has.
- **Gatesnitt** (`ProjectStreet`, `street-section.tsx`): a street
  project's cross-sections, under its description, headed "Gatesnitt" in
  `text-item`, with "I dag" / "Planlagt" (`SideChoice`, a segmented
  control) at the heading's end where it has both, the planned first, or
  the one it has named there in `text-ui muted`. The
  heading's line is as tall without it (`segmentedHeadLine`), and the
  chosen one's name and the caption keep room for the longest there is
  (`textRoom`), so the drawing stays where it is from one to the next.
  Under it, where it has several sections, their letters in a segmented
  control ("A", "B", as the map marks them) and the chosen one's name
  beside it in `text-sm`; a lone section with a name says "Snitt A · Ved
  torget". Then a `text-sm muted` line saying what the street holds ("2
  fortau · 2 sykkelveier · 2 kjørefelt · 17,5 m"), or the strip under the
  pointer (a tap on touch) with its width and way ("Kjørefelt · 3 m · mot
  sør"), the rest stepping back to 40 %. It leaves out shoulders, medians
  and noise screens, which the drawing shows, and breaks only between what
  it tells (`unbroken`). What's chosen (a section, "I dag")
  is in the address while it isn't the first and the planned (`snitt=b`,
  `vis=idag`), so a link opens what was shown.
  - **The drawing** is to scale, one scale for both layouts (the wider
    fills the column, a narrow street no more than 28 px a metre): each
    strip's ground in the street's own colours (`street-*`: asphalt,
    Oslo's red for cycling, paving, grass), raised strips a kerb above the
    carriageway, a chevron on a lane's ground for its way (up: away).
    Widths under it as a plan writes them ("3,25"), where there's room,
    then the whole, with the side of the street each end is ("vest", "øst",
    `text-2xs muted`). Lamps, shelters and noise screens face the
    carriageway. One no plan or measurement says is an estimate and
    says so: "~3" in the drawing, "ca. 3 m" in words, the whole with it. A
    tunnel's depth no one has said isn't told at all.
  - **What's on it** (`street-figures.tsx`) are silhouettes in one quiet
    tone, seen along the street and drawn in metres: people walking or
    standing, cyclists, cars, buses and trams from behind (red lights) or
    ahead (pale), cars side on in bays across the street, a parked one
    fainter; a lamp and a bench on the kerbside, a shelter on a stop's
    platform, bollards, low planting, trees. Lights and leaves are the only colour.
  - **Between the two**, strips alike slide to their new width and place
    and the rest narrow away or open up, what's on them growing out of the
    ground or sinking into it (450 ms, the sheets' curve; at once with
    reduced motion); a cycle lane that becomes a cycleway is one strip. The
    ground stays where it is, under the taller of the two skies, so the two
    are compared in place and nothing under them moves: a street without
    trees has some room over it for that.
  - **The other layout** lies under the drawing in a bar 8px tall
    (`otherLayout`), its strips on the same scale and about the same middle,
    1px apart, its name over its left end. A press changes the two round,
    each sliding into the other. For a road in levels it's the ground alone.
  - Under it, "Gatebredden går til": a figure table of the uses (Gående og
    opphold, Sykkel, Kollektiv, Biltrafikk, Parkering, Grønt, Annet), each
    with its swatch: "I dag" and "Planlagt" in metres in `ink-soft`, and
    "Endring" in `ink` ("+0,6 m", "−4 m", a muted "–" for none). A lone
    layout has its shares instead ("4 m · 27 %"), adding up to 100. What
    runs off the ground comes last, in lanes ("Under bakken", "På bru": "6
    felt"). A row under the pointer, or tapped, picks out its strips in the
    drawing and the bar, its name in `ink`, and is told in the line over
    the drawing ("Sykkel · 4,4 m · 25 %"). Last, a
    `text-xs muted` line for where it's from (OpenStreetMap and when, with
    NVDB where Statens vegvesen has measured its widths, the plan's page as
    a `hostLink`) and "Vis i kartet" (`textButton`, a map
    icon), which brings the map in over where the section is cut (see
    [map.md](map.md)); on a phone the sheet steps down to its middle and the
    drawing scrolls up under its header.
  - **A road in several levels** (`street-levels-drawing.tsx`): a tunnel in
    the rock, a road under a lid, a bridge, with what's on the ground over
    or under it, all in one cut on one scale. The ground they lie in is
    `street-earth`, their walls `street-kerb`, the air in them
    `street-tube`; a bored tunnel has N500's normal profile for its width
    (`lib/street-levels.ts`). Each has its strips' widths under it and its
    name, profile and depth ("Høviktunnelen · T14 · 22 m ned") in
    `text-2xs`. Rock over some 5 m deep is left out, a white tear with wavy
    edges across the drawing in its place. The line over the drawing says
    which lanes run where ("3 + 3 kjørefelt i tunnel · 34 m på bakken"),
    and the table under it shares out the ground alone ("På bakken").
    Between today's and the planned, levels alike go to their new place,
    and the rest fade in the first or last half of the way, never past the
    ground they lie in. A side with nothing under its ground has the
    whole's width as a street has. A name too long for the drawing takes
    two lines.
  - **The road from its side** (`LongProfile`) takes the letters' place
    where a road leaves the ground: the ground as a green line over
    `street-earth`, the road along it, down through portals under a lid or
    into the rock and up on piers, lengths to scale and depths only told
    apart. Each section's letter stands over where it's cut (a radio group,
    `profileLetter`, `ink` while chosen, its stretch washed); pressing a
    stretch chooses it too. Under each, what it's called where there's room,
    and how long it is; the chosen one's name and length in full under it
    ("Snitt B · Strandlokket · 170 m").
- **Sett ovenfra** (in `ProjectStreet`, `street-picture.tsx`): after the
  sections, a street with a map drawing shows the planned place from above.
  The heading's line has "I dag" / "Planlagt" as the sections' has, and is
  the same choice; under it the drawing's named places (`views`) in a
  segmented control of their names, which scrolls sideways where they don't
  fit, a lone one's name in `text-sm`; then a `text-sm muted` line of what
  one would notice there ("2 veier · plass og gress · 1 gangfelt · 24 trær",
  four things at most). With no place named it's where most is drawn, as
  close as that allows. A street with sections alone has no such part.
  - **The picture** is the map's own streets, houses and colours, close in:
    the same meshes, drawn as a still (`street-picture-maker.ts`, in a
    worker). It's 3:2 (4:3 on phones), `rounded-xl`, an inset hairline,
    firmer under the pointer; pressed, the map comes in over it, as "Vis i
    kartet" under it does. The plan's outline is thinner than the map's,
    since here "I dag" tells the two apart, and lanes' marks show a little
    sooner, as it stands still. On it: streets' names once each along their
    longest straight, those of what's drawn, a scale at the bottom left and
    the credit at the right (`text-2xs` and smaller), nothing else.
  - The next side or place fades in over the one before (200ms); one that's
    not in yet leaves the one before at half strength. Its room is there
    from the start (`surface-subtle`), and it's made as it comes within
    400px of being seen. Where the streets can't be had it's left out, and
    the rest stands.
- **Galleries**: ‹ and › on soft discs halfway down the photo's sides,
  shown under the pointer (always on touch), stepping round from the last
  photo to the first and back; "2 / 3" in the bottom right corner. Nothing
  else stands on a photo.
- **Project page**: "Les mer" / "Vis mindre" (and phones' "Skjul
  kommentarer") stick to the bottom while their spot is below, as a
  floating pill (`bg-surface`, `border`, `shadow-float`). The update
  composer grows out of its pill.
- **Photo viewer** (the gallery's lightbox): neutral `black/90`, not the
  scrim's green, so nothing tints the photo; blurred behind. One centred
  column: a 3:2 frame as large as fits, the photo in it sized to itself with
  `rounded-xl` corners, and its bars against the frame's edges. Above, the
  caption (`text-body`) and credit (`text-xs`) beside a round close; right
  under it, ‹ "2 / 3" › centred, bare. Nothing sits on the photo, and the bar
  above is as tall as the longest caption so the photo never moves.
  Photos swipe past with a 24px gap. On a phone, a drag down takes the
  photo with it and closes past 110px (or a quick flick); its touches never
  reach the sheet underneath.
