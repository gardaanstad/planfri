# Phones

- The map fills the screen. The results list is a **sheet** (see below)
  resting at its middle height.
- The **bar** stands over the map's top: one card, 44px tall and round at
  its ends as the sheets are (`rounded-sheet`), so the avatar, 6px in all
  round, sits concentric in its end, as does "Logg inn"; 8px in
  from the screen's sides and 8px below its top (and the safe area). It
  holds the search (16px, washed a step while typing, ✕ to empty and close it), a
  hairline, then the account: a settings button (⚙, the views, the
  legend, Mørk modus and Lesemodus in a drawer, and signed in, below them,
  Innstillinger), then the avatar with its marks, or signed out the "Logg
  inn" pill. Its buttons' washes, and their keyboard rings, stay inside the
  bar: the gear's 4px in, the avatar's a circle 2px out from it,
  concentric with the bar's end. In the search, the list folds down and its results
  show in a card under the bar (8px below it, as wide and as round),
  reaching down to the keyboard, or without it to 8px over the folded list,
  and scrolling past it, scrolling putting the keyboard away; the map's
  controls and credits are gone while it shows. Empty, it offers Nær meg and the
  main cities. Every hit raises the list to the middle height; a place, or
  ✕ (named "Lukk søk" while the field is empty), puts it back as it was; a
  project opens over the map. Panning the map leaves the results open. Enter shows
  every hit and Escape empties it, then leaves it. The
  list's sheet stops under the bar at full height; a panel takes its place
  while one is open. The legend stands under it.
- The list's **head** is one line, 58px, stuck at the sheet's top, its
  controls 14px down, clear of the grip: the
  place the list shows as its title, then the sort, named, and the
  filters' button at its end. No count: the rows and the map say how many.
  The views (Kompakt / Utvidet) are in the settings' drawer. Under it the
  status filter, then the welcome note.
- The map has no zoom buttons on touch, where two fingers zoom: only its modes and Kartlag show, in a row on a phone too short for their column (`short-phone:`), or for as many as a moderator has (`useCrowded`). Its credits ride with the controls, folded behind ⓘ
  ("Kartkilder"); moving the map folds them again.
- Panels are sheets of their own, stacked over the list's sheet; the one
  under stays where it was, put away while the one over it is lowered (see
  [Overlays](overlays.md)).
- Content gutter is **18px** (`px-4.5`).
- Modal sheets and dialogs **push the page back** (`useBackgroundPush`): it
  scales down slightly and rounds its corners against the scrim.
- Text fields are at least 16px (`text-base`) so iOS doesn't zoom.
- Respect safe areas: `env(safe-area-inset-*)` on anything touching an edge.
