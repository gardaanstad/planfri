# Overlays

Pick the overlay by **what it holds**, not by where it's opened from.

| Holds                                     | Phone                       | Desktop                          |
| ----------------------------------------- | --------------------------- | -------------------------------- |
| A page of arbitrary length (list, project, profile, a transit station, Lagret, Forslag, editor) | **Sheet** with heights | Sidebar panel                    |
| A fixed set of actions (⋯, account, comment) | **Drawer** (`ActionSheet`), untitled | Dropdown menu (`DropdownPopup`) |
| One or more choices (sort, category, layers) | **Drawer** (`ChoiceSelect` sheet), titled | Anchored menu (`ChoiceSelect`) |
| Several filter sections                   | **Drawer** (`FilterSheet`), titled | Popover (`FilterPopover`) |
| A yes/no question before a destructive or account action | **Drawer** (`ActionSheet`) titled with the question | `Dialog` |
| A short form (profile, username, login)   | Drawer                      | `Dialog`                         |
| Settings (Innstillinger)                  | Sheet, full or folded       | `Dialog`                         |
| Feedback after an action                  | Toast, top                  | Toast, bottom centre             |
| An icon-only control's name               | —                           | Tooltip (`data-tooltip`)         |

## Sheets: pages of arbitrary length (phones)

A sheet is a non-modal drawer that holds a page and rests at set heights.

- **Heights**: `full`, `middle` (58% of the screen, map above) and
  **folded**: the list to its dock (74px, see
  [phones](phones.md)), still floating 8px clear of the bottom, a panel to its header (`headerPoint`, measured) and 8px under it, its title and
  buttons, floating as clear. A tap on a folded sheet unfolds it a step.
- **Every sheet folds**, whatever it holds and wherever it was opened from
  (`layerSnap` in `explorer.tsx`): swiped down, it goes a step at a time,
  full, middle, folded, and from there closes. Flung from the middle
  (`flingVelocity`, some twice an ordinary swipe), it goes on past its header
  and closes. Moving the map folds it too.
- **One that's written in has no middle height**: a project edited or new, and
  Innstillinger, as the dock that saves it stands at its foot. While
  something unsaved lies folded, presses on the map open nothing. What a
  sheet asks (unsaved edits) or opens (Historikk, a form) from its header
  alone brings it up.
- **A tap on the map** closes what was picked there: a station, a street, a
  project. A project folds instead where its street is drawn there, or where
  closing it would bring what it was opened from (Lagret, the full list) over
  the map tapped on. Any other sheet folds. Folded, those stay.
- **Under a lowered sheet is the map alone**: the list, or the panel
  it was opened from, is put away as the sheet first comes down
  (`sheets-under.ts`), and rises again, as it was and scrolled where it was,
  as the sheet closes. A project opened at full height has the map brought to
  it before it comes down.
- A live vehicle's sheet holds a header and two lines, so it
  is only as high as that (`whole`: no blur along its edge), the
  transit bar staying over the map; moving the map or a swipe down folds
  it, a swipe more closes it.
- Below full height, a wheel or trackpad scroll on a sheet unfolds it a
  step, as a tap on a folded one does.
- **Opened at full height**: pages that stand on their own (Lagret, Varsler,
  Forslag, Brukere, Innstillinger, the editor).
- Any other opens at its middle height, unless the user asked for the
  whole page (a deep link, "Les mer", writing a comment) or it is opened from
  one at full height (a project from Lagret), which takes it to `full`.
- **Grip** (`SheetGrip`, the same as every drawer's), centred in a 20px
  strip (`gripStrip`) that the content rises all the way under, to the
  sheet's top edge, the grip drawn over it; only the grip's middle takes a
  press. On a sheet with heights it is a button: a step up at a time, and
  from the highest ("Vis mer av kartet") down to the lowest. Nothing solid sits behind the grip: content scrolls up under it.
  Sheets keep their grips behind a modal drawer; the list at full height,
  which can go no higher, has none.
- **Header** (`PanelHeader`): back (if any), the title, the panel's actions,
  close. Its ink stands as far below the sheet's top edge as it is in from
  the sides: the title's capitals and the close glyph alike. It floats over
  the content, with no surface or border of its own; content scrolling
  under it blurs in behind it (see [Edges](edges.md)), right up to the
  sheet's top edge, its blur rounded to the sheet's corners.
- A project with photos leads with them under the header, edge to edge,
  the sheet's corners rounding them.
- A sheet's content has no rubber band at its ends: at its top a pull moves
  the sheet. One begun within 120px of the top scrolls there and goes on to
  move it, from where the finger then is; from farther down it only scrolls.
- Below full height, a swipe on the content moves the sheet; at full height
  it scrolls, from the moment the sheet is let go to it: still sliding up,
  a swipe on up scrolls at once, one down catches the sheet, and a tap
  presses nothing. A blur along the screen's bottom edge says there is more.
- Swiping below the lowest height closes it. Never a scrim: the map stays
  live.
- A folded sheet always **names itself**, on its own surface: nothing that
  has scrolled under its header shows (`FoldedSurface`). A project led by its photo, whose
  header is but a strip of it then, has its title on the sheet's own surface
  instead, as one without photos has (`useFoldedFace`), fading in over the
  last of the way down, by where the sheet is.
- **A title its room doesn't hold** is set a size down rather than cut
  (`useTitleFit`): a panel's past one line, and a photo-led project's in the
  bar past two, are `text-heading`, on up to three and four; a vehicle's stays on its
  one. Fitted to the card's width, so it keeps its size at full height. A mark
  before the title is centred on its line, as the buttons are.
- Floating at `middle`, a sheet stands 8px clear of the screen edges and
  grows into them on its way to `full`; its text doesn't reflow as it does.
  Between folded and `middle` it stays the card it is.

## Drawers: fixed-length menus (phones)

A drawer is a modal bottom sheet sized to its content (`BottomSheet` and the
components built on it).

- **Titled when it chooses or asks**: a choice ("Kartlag", "Sorter",
  "Filtrer prosjekter"), a
  question ("Logg ut?", "Slette kommentaren?") or a short form. The title is an `h2` under the grip, left-aligned
  (`sheetTitle`: `text-heading`, full ink), passed as `BottomSheet`'s
  `title`. Its capitals stand as far below the top edge as they are in from
  the side (`sheetTitleGap` from the grip).
- **Untitled when it's a menu of actions** from a control that names it
  (a project's ⋯, a comment's ⋯). The account's drawer is headed by who
  one is instead (see [the account menu](account.md)).
- **Grip** (`SheetGrip`): 36×4px, `ink/15`, darkening under a pointer. No
  close button on phones: it closes by a swipe down, a tap on the scrim,
  Escape, or choosing a row. A drawer that must be answered (choosing a
  username) has no grip and doesn't close.
- **Short forms** on phones (login) are drawers built on `BottomSheet`,
  swiping closed like every drawer.
- **Scrim**: `scrim/25` (`scrim-dim`), fading in; the page behind is
  pushed back.
- **Rows** (`ActionSheet`): 48px tall (`min-h-12`), `text-body`, a 20px
  muted icon on the left, 12px gap. Destructive rows are in `danger`, icon
  too. A group divides from the one above with a hairline. Guests see
  locked rows muted.
- A drawer that **asks a question** ends with a neutral "Avbryt" row,
  divided from the action above (`ActionSheet`'s cancel option).
- Opens with a slide from the bottom (`animate-sheet-in`, 320ms,
  `ease-out-soft`); closes sliding back down before its action runs, so
  focus is back on the trigger.
- Scrolls only if its content is taller than the screen allows; a swipe in
  the scroller waits until it's at its top. Scrolled, options pass under
  the grip and title through a blur, and blur out at the bottom while there
  is more (see [Edges](edges.md)).
- **"Sted" leads with where the map is, zoomed in there**: zoomed in on the
  place the view names ("Norge" for none), past what framing it shows, that
  place leads the menu, above "Norge" (beside it on phones), in ink and medium weight
  (`aria-current`), and not again in its own spot. A muted back arrow
  follows its name (`Undo2`, 16px), its tooltip "Vis hele …";
  choosing it frames all of the place again. With all of it in sight, the
  menu opens on "Norge" and the place is marked in its own spot.
- **"Sted" draws Norway beside its list** (`PlacePicture`, `ChoiceSelect`'s
  `picture`): left of it on desktop, atop the drawer on phones. Counties are
  filled in the accent, the stronger the more projects they have; cities are
  dots, the four main ones larger. The place pointed at, in the picture or
  the list, is lit in full accent in the one and washed in the other, and
  the sea says its name, how many projects it has and how they stand
  (`StatusBar`, a line for each status); with none pointed at, the place the
  map is in. A press goes there. For pointers alone (`aria-hidden`): the
  rows, which end in the same counts, have it all. The counts follow the
  filters. Shapes come from `scripts/norway-picture.ts`.
- **"Sted" sorts its places under headings**: "Norge" first,
  under none; then "Byer" (the main cities, then the others with projects,
  A–Å) and "Fylker" (the counties with projects, A–Å), each heading muted in
  `text-xs` as the search's "Steder" is. On phones the drawer lays them two
  to a row (`ChoiceSelect`'s `sheetColumns`), the place leading it while
  zoomed in, and may stand up to 85% of the screen.
- **A tip** for something only a gesture reveals sits atop the drawer's
  rows: one line in the list welcome's title style over
  `accent-soft`, its ✕ centred on it. It folds away once closed or once the gesture
  has been used, and doesn't come back.

## Desktop menus

`Menu` (`menu.tsx`) through `DropdownMenu`, `DropdownTrigger` and
`DropdownPopup` (`dropdown.tsx`), and the shared classes in `ui.ts`; never
another hand-built `role="menu"`.

Every desktop dropdown, menus, `ChoiceSelect`, `FilterPopover` and
`AlertsPopover` alike, behaves one way:

- **At once**: it opens and closes as the mouse goes down, with no motion.
- **It takes the pointer**: while it's open, a clear layer covers
  everything but the dropdown and its trigger. Nothing behind it hovers,
  and a press there only closes it. Menus get the layer from
  `DropdownPopup`, hand-built dropdowns in the top layer from
  `useDropdownShield`.
- **The trigger stays in reach**: it still hovers, and pressing it again
  closes what it opened.

`expectDropdown` in `tests/support.ts` checks all of this; a new dropdown
gets a spec calling it. The map's Kartlag menu alone stays open while
layers are chosen, so they can be compared; otherwise it follows every
rule here.

- **Popup** (`DropdownPopup`, on `menuPopupFrame`): `rounded-xl border bg-surface p-1.5 text-ui
  shadow-popover`. 208px wide at least; `min-w-60` for menus with long rows
  or switches.
- **Rows** (`menuItem`, `menuItemDanger`): 36px (44px on a coarse
  pointer), `rounded-lg px-2.5 py-1.5`, 10px gap, a 16px muted icon.
  Highlight is `bg-surface-muted`, the same for hover and keyboard.
  Rows take the pointer cursor, like buttons. A row that destroys (Slett
  prosjekt, Slett) is `menuItemDanger`; Logg
  ut is neutral, since it can be undone. A row that opens a page may end its
  label in a chevron (Gå til profil).
- **Separators** (`menuSeparator`): a hairline out to the popup's edges.
  The rows on either side reach over half its space each (`menuItem`), so
  no press between groups is dead.
- **Counts** (`countBadge`) at a row's end.
- A menu may name itself in a first row (`text-body font-semibold`), smaller
  than a phone drawer's title.
- Menus open on press (`data-press` or the menu's own), close on choosing,
  Escape, a press outside or a second press on the trigger.
- **The map's context menu** (`MapContextMenu`): right-clicking the map
  opens a menu at the pointer, to start a project there ("Legg til
  prosjekt her" / "Foreslå prosjekt her"), copy its coordinates ("Kopier
  koordinater", as `59,9139° N  10,7522° Ø`) or open the spot in Google
  Maps ("Åpne Google Maps her").

## Dialogs

- Desktop only for confirmations; phones ask in a titled drawer instead
  (see the overlay table).
- `Dialog`: centred card, 480px by default (360–400px for confirmations),
  `rounded-dialog` (18px), `shadow-dialog`, `animate-dialog-enter` (180ms). Scrim
  `scrim/33` with a 4px blur.
- Inside: 20px padding, a `text-title` heading, a `text-ui` muted line
  under it, then the buttons.
- A ✕ at the top right (tooltip "Lukk"), except on a confirmation, which
  closes by its buttons.
- Buttons are right-aligned, cancel first: `secondaryButton` "Avbryt", then
  `primaryButton` or `dangerButton`. On small screens they stack, the action
  on top.
- A press that starts and ends on the backdrop closes it; Escape closes it
  unless it's busy.

## Toasts and tooltips

- **Toasts** use the inverse colours, `rounded-2xl`, `shadow-float`,
  `text-ui`. A success leads with a check on an `on-inverse` disc, an error
  with an alert icon, an info toast with nothing. One action at most
  (usually "Angre", `font-medium`), plus close. They stack with the newest
  in front and fan out on hover. Bottom centre on desktop, top on phones,
  swipe away.
- Feedback a control's own label can give stays there instead of a toast
  ("Kopier lenke" turns to "Lenke kopiert").
- **Tooltips** (`data-tooltip`, `TooltipLayer`) name icon-only controls and
  explain compact stats. Inverse colours, `rounded-md`, `text-xs` medium,
  `animate-tooltip-in` (90ms). They show after 200ms; explanatory ones
  (`data-tooltip-delay="long"`: a clipped card title, a stat) after 600ms;
  moving to another tooltipped control within 500ms skips the delay.
- The map's controls stand in a column, so their tooltips stand beside them
  (`data-tooltip-side="left"`), never over the one above.
- Every icon-only control's tooltip is the same text as its `aria-label`,
  ✕ included, but for a project's ✕, which stands beside its title.
- A control whose name shows beside its icon (a card's comments) has no
  tooltip while the name shows: the name carries
  `data-tooltip-label`, and a narrow layout hiding it brings the tooltip
  back. The status chips have none.
- Tooltips are desktop only. Anything a phone can't hover says what it is
  in words instead, except a count beside an icon that names itself
  (comments, updates, votes): its accessible name says it.

## Components

- **Filter sheet** (`FilterSheet`, and `FilterPopover` on desktop): every
  choice there as it opens, nothing folded away: "Status", its chips, then
  "Kategori", its main categories' rows, each group under a `text-xs muted`
  name (`FilterGroup`). Status stands first, so its chips stay put as a
  category opens under them. The sheet scrolls past its height as one.
  On desktop the category rows sit snug as a menu's, a chosen card a
  little apart from the next.
