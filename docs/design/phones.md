# Phones

- The map fills the screen. The results list is a **sheet** (see below)
  resting at its middle height.
- The **dock** is the search, settings (⚙: the views, the legend, Mørk
  modus and Lesemodus in a drawer, and signed in, below them,
  Innstillinger), then the avatar with its marks, or signed out the "Logg
  inn" pill. It stands on the list's foot, within a thumb's reach, and
  **stands still on the screen**: the list's sheet moves under it, whatever
  its height. Its field is a 40px pill filled `surface-muted` (`dockField…`
  in `ui.ts`), 16px in from the screen's sides and foot, its buttons'
  washes 36px circles (`dockButton`). What stands at its ends is concentric
  with the floating sheet's corners: the pills 8px in from its side and
  foot, the 32px avatar 12px. It has no surface or rule: the rows
  pass under it into a progressive blur (`DockBlur`) reaching 32px past it.
  It drags the sheet as the sheet's own content does.
- **Folded**, the list's sheet is its dock and the grip, nothing else
  (74px of the screen, the 8px under it counted). The head and rows fade
  out as they come down onto the dock, by where the sheet is alone
  (`FoldAway`). A tap beside the controls unfolds it a step.
- The **search** lifts off the dock: a sheet of its own (`SearchDrawer`)
  rises with the dock's field at its top, growing
  over what the buttons leave, "Avbryt" beside it. It goes only as high as
  it takes for the field and some four rows to show over the keyboard
  (288px; the keyboard's height is remembered from last time), so the map
  stays in sight above it, and stands still as the keyboard goes down. On a
  short screen it stops where panels do; in Lesemodus it fills the screen.
  Closed, it goes
  down off the screen, the dock in its place under it. The list stays where it was under it. Empty, it
  offers Nær meg and the main cities. ✕ empties the field; Avbryt, a tap
  above the sheet, a swipe down or Escape in an empty field closes it; scrolling puts the keyboard
  away. Enter shows every hit, raising the list to the middle height; the
  dock then shows what was searched for, with a ✕ of its own. A project
  opens over the map.
- At full height the list leaves 14px of the map, and panels 22px, so the
  list shows behind them. Nothing stands over the map's top but a mode's bar and
  the legend. In Lesemodus the dock is a bar along the screen's foot, over
  whatever is open, with the way back to the map in it.
- The list's **head** is one line, 58px, stuck at the sheet's top, its
  controls 14px down, clear of the grip: the
  place the list shows as its title, then the sort, named, and the
  filters' button at its end. No count: the rows and the map say how many.
  The views (Kompakt / Utvidet) are in the settings' drawer. Under it the
  status filter, then the welcome note.
- The map has no zoom buttons on touch, where two fingers zoom: only its modes, Kartlag and "Nær meg" show, in a row on a phone too short for their column (`short-phone:`), or for as many as a moderator has (`useCrowded`). Its credits ride with the controls, folded behind ⓘ
  ("Kartkilder"); moving the map folds them again.
- Panels are sheets of their own, stacked over the list's sheet; the one
  under stays where it was, put away while the one over it is lowered (see
  [Overlays](overlays.md)).
- Content gutter is **18px** (`px-4.5`).
- Modal sheets and dialogs **push the page back** (`useBackgroundPush`): it
  scales down slightly and rounds its corners against the scrim.
- Text fields are at least 16px (`text-base`) so iOS doesn't zoom.
- Respect safe areas: `env(safe-area-inset-*)` on anything touching an edge.
