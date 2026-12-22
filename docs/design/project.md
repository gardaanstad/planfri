# Project page

- **Project page**: under the title, two lines. Where it is, who builds it
  ("Utvikler …") and its site, muted; then its **plate** (`ProjectPlate`):
  the status by its dot and name, when it's done ("Ferdig" / "Planlagt
  ferdig") and its budget, names muted and figures in ink, a budget that
  has moved saying by how much beside it, pressed for every earlier
  figure. A figure it lacks is left out, never a dash; a shelved proposal
  is "Lagt på is", as in the lists. What it lacks is a dashed chip each
  under the relations ("+ Budsjett", "+ Ferdigår"), for members, which
  opens the editor with the cursor in that field. Then the phase timeline
  (left out while nothing on it is dated, saying no more than the status), or for a programme what its sections
  add up to and its sections over one time axis. A section of a programme
  names it in one row between hairlines ("Dette prosjektet er en del av
  Ferjefri E39"), which opens the programme.
- **Phase timeline** (`PhaseTimeline`): the project's steps on a line,
  those passed solid, the one it's in in its status colour as far as time
  has come, those ahead hollow; steps named with their dates, events dots
  alone, each named on hover and pressed for its entry in Oppdateringer. A
  phase can come again, named for it ("Lagt på is", "Ny planstart", "Ny
  byggestart", "Foreslått på nytt"); one set aside ends the line, fading
  out. A Ferdig alone stands at the line's end like any other, the line
  fading in on its way up to it with what came before. Stretches from a proposal (its first, or one on the shelf) are drawn
  short unless events fall on them. The share image shows four steps at
  most: the one it's in and those ahead first.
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
