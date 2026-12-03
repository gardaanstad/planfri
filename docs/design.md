# Planfri design

How Planfri looks and behaves, as rules to follow. The tokens live in
`app/globals.css` (`@theme`), the shared control classes in `app/lib/ui.ts`.
Use those before writing new classes; a value that isn't here or there is a
deviation and needs a reason.

Join classes with `cx` (`app/lib/cn.ts`), which only joins them. Two classes
that set the same property never override one another by their order:
Tailwind orders its rules by property, not as they are written. So pick one
per case (`active ? "text-ink" : "text-muted"`), and where a shared class
needs another size or look, build on its parts (`button(tone, size)`,
`iconFrame`, `fieldFrame`, `headerTitleBase`) rather than adding a class
against it. A component's `className` adds to its own classes; one whose
callers vary a property takes that as a prop or as a default `className`
they replace (`ProfileAvatar`'s size, `Dialog`'s width).

The interface is in Norwegian Bokmål, calm and quiet, and drawn like a
working drawing (*arbeidstegning*): ink on paper, ruled lines, square
corners, figures in mono, one accent. The map is the page; every list,
project and menu sits over or beside it.

## Principles

- **Drawn, not rendered.** Ink lines on paper. Corners are square or
  nearly; things that stand over others are framed in `ink`, not lifted by
  soft shadows. The only ornament is what a drawing carries: rules, ticks,
  hatching. None of it adds words: a frame or a rule never comes with a
  label of its own.
- **Quiet by default, firm when it matters.** Metadata is muted, reading text
  soft, titles full ink. Chosen, set or unread things get weight or the
  accent; nothing else does.
- **One way per job.** A kind of overlay, row, button or state looks and
  moves the same wherever it appears. Reach for the shared component
  (`BottomSheet`, `ActionSheet`, `Dialog`, `ChoiceSelect`, `PanelHeader`,
  `EmptyState`) instead of a local copy.
- **Pointer and touch are different devices.** Hover is for a fine pointer
  only; touch gets a press wash instead. Phones get sheets, desktop gets
  anchored menus and dialogs.
- **Nothing moves, nothing shifts.** What changes is there at once (see
  [Motion](#motion)), but for the map and phones' sheets, which move as
  paper pulled across the desk; what's around it keeps its place, and a scrollbar
  appearing never shifts layout (`scroller` keeps its gutter).
- **Edges are drawn, never faded.** What scrolls passes under a header of
  paper ruled in ink; where more runs on past an end, a break line marks
  the cut. See [Edges](#edges).
- **No dead strips.** Hit areas reach across the gaps between neighbouring
  rows and controls (`before:`/`after:` reaches), so a press between two rows
  lands on one of them. See [Gaps between targets](#gaps-between-targets).

## Layout

### Breakpoints

| Name   | Width          | Use                                                   |
| ------ | -------------- | ----------------------------------------------------- |
| `xs`   | < 370px        | Very small phones: drop secondary icons and labels    |
| `sm`   | < 640px        | Dialog goes edge to edge; button rows stack           |
| `md`   | < 768px        | **The phone layout.** `max-md:`; `explorer.tsx` matches it in JS |
| `xl`   | < 1200px       | Desktop sidebar room                                  |
| `narrow:` | sidebar < 450px | Desktop sidebar's narrow mode (a container query) |

Style mobile with `max-md:`. Only use `max-sm:` for things that depend on
the screen being truly small (dialogs, button stacking).

### Desktop

- The **sidebar** (results list) floats over the **map**, which runs on
  under it at the window's full size: one column framed in ink with a ring
  of paper (`shadow-popover`), 18px in from the window's top, left and
  bottom as the map's controls are (`sidebarInset`). Its **bar** heads it
  and the account's **foot** closes it, each ruled off inside the frame;
  between them the list, or a panel laid over it. The foot is framed whole
  and laid 1px up over the sheet's bottom rule, so that rule and the
  column's sides run on unbroken at any display scale; the sheet's ring
  of paper is cut along its foot (`columnTop`) and the foot carries it on.
- The **foot** is 44px, its buttons sized as the bar's: 42px cells, 34px
  washes 4px clear of the frame all round. At its start, the avatar and
  the name, a chip washed under the pointer as the buttons are, the avatar
  kept apart from the wash by a 2px ring of paper so the two tints never
  meet. It opens a card up from it previewing one's profile (a hatched
  band as its cover, the avatar standing on its rule, the name, place,
  when they joined and the start of their bio), then "Gå til profil" and,
  last, "Logg ut". At its end, Lagret and Varsler, each named beside its
  icon, then Innstillinger's icon. Lagret is held washed with its icon
  filled while it shows, a second press leaving it. Varsler puts a dot on
  the bell while there's something new and opens an inbox up from it
  (`AlertsPopover`, built as `FilterPopover` is): the alerts as rows, "N
  uleste" and "Merk alle som lest" at its foot; a row opens its project
  and closes it. The alerts are fetched as the pointer comes to the bell,
  so it opens at its full height. Innstillinger's menu holds Mørk modus,
  the way to every setting and one's suggestions (a moderator's
  Moderatormodus, Forslag and Ettersyn), the button marked while
  suggestions wait. Signed out, the foot holds Logg inn, filled in the
  logo's ink, and a button of its own for dark mode.
- The map frames, lists and names what the sidebar leaves in sight
  (`leftInset`), collapsed too, so nothing shifts as it comes back. The
  map's scale, at its bottom left, stands past the sidebar
  (`--map-start`), at the map's own edge while it's collapsed with no
  panel open. The page itself never scrolls under it (`overflow: hidden`
  on the root while the explorer shows), so a menu's scroll lock never
  reserves a scrollbar's gutter and narrows the map.
- Its **width** is resizable and remembered, `clamp(450px, 32vw, 480px)`
  until set, never narrow. It's `--panel-width` on the sidebar itself (set on the page,
  it would restyle every shape on the map each frame of a resize),
  registered with `@property` as not inherited (inherited, each frame
  would restyle every row in the list); while it's dragged, the rows out
  of sight skip their layout (`content-visibility: auto` under
  `data-resizing`, each keeping its last height). The
  12px grab strip runs down the column's whole right edge, its foot
  included, just outside the frame, over the map, so it never covers the
  list's scrollbar. Below 450px it goes **narrow**: Filtre, Lagret and
  Varsler give way to their icons (their tooltips standing in for the
  words), the sort's name folds to its icon and a long place gives way.
  Logg inn keeps its name at every width.
- The **bar** is the column's first row, 44px, ruled off below in ink:
  its controls in ink, each washed under the pointer in a 34px square 4px
  clear of the frame all round, never the whole row (`cellWash`). The
  toggle ("Skjul prosjektlisten", a square-drawn panel icon, heavier than
  the rest), the logo (32px, 6px after the toggle: as large and in the
  same place as on the collapsed corner card, so it stays put as the
  sidebar folds), a short faint rule, the search across the free width,
  another short faint rule, then Filtre (Kategori and Status, in a
  popover) and the place, as written and in the search's type ("Oslo").
  No full-height rules between them. The search is its own part of the
  bar, 4px in from the frame as the washes are: washed faintly under the
  pointer and a step more while typing. Escape empties the search, then
  leaves it; "/" goes to it.
- The sidebar **collapses** with that toggle, leaving the map; collapsed,
  panels still open in the sheet's place. The foot goes with the list:
  the toggle that brings it back ("Vis prosjektlisten") and the logo, its
  wordmark beside it, stand on a card in the top-left corner, framed as
  the column is, the toggle filling the 44px square it did, so neither it
  nor the logo moves as one hands over to the other. Focus passes from
  one toggle to the other.
- The list has **no tabs**: it shows the projects. On desktop it opens
  with the welcome note until that's closed, then the **count row**: "98
  prosjekter" in sans, as written, the filters set named after it ("·
  Planlegges") with a ✕ that clears them; at its end the sort, named in
  sans ("Aktuelt"), and the views, two icons unframed, the one shown in
  `ink` and underlined at the row's foot, the other muted.
- Under the count row, the **status filter** (`StatusKey`), which is the
  key to the status marks too: a chip for each status, its mark and name,
  28px tall, outlined in `border-strong`, firming to `ink` under the
  pointer. With all shown none is picked, and a press shows that one
  alone; with one alone, a press on it shows all again; otherwise a press
  adds or takes away its status, never leaving none. Picked, a chip is
  framed in `ink` and washed (`ink/[0.07]`), its name `font-medium`; left
  out, it goes muted with its mark faded. One row: where the four don't
  fit (a narrow sidebar, a phone) it scrolls sideways, out to the sheet's
  edges. No tooltips; on touch each takes 44px.
- On phones the list's **head** is one line, stuck at the sheet's top
  and ruled off in ink: the place the list shows, as its title in sans,
  then the sort, named, and the filters' button
  at its end. No count: the rows and the map say how many. The views
  (Kompakt / Utvidet) are in the account's drawer, or signed out in
  settings'. Icons are sharp: see [Icons](#icons).
- **Panels** (a project, a profile, Lagret, Forslag, the editor) stack as
  layers over the list in the sidebar's sheet, each framed as it is; the
  account's foot below stays in sight. They open and close at once. The list stays
  mounted underneath, scroll position kept.
- Escape, Back and ✕ close the panel on top.
- A panel's own actions (save, suggest a change, share) sit in its ⋯ menu
  (a project's save has a cell of its own beside it on desktop too),
  beside ✕, so the title has the bar to itself. A panel whose only action
  is editing (a profile) shows a pencil button beside ✕ instead.
- One's own profile edits in place in its panel: a "Rediger profil" view
  with back, wherever the profile was opened from.
- On phones the list's sheet is headed by its line of place, sort and
  filters, the search and account in the bar over the map; on desktop the
  list starts with its count row, the bar above it and the account's foot
  below. Every panel's header is a **title block** (see
  [Headers](#headers)), the content scrolling below it, never under. The
  list's bottom on desktop is the sheet's frame alone, with no break line.
- Drawing a project takes the **map area** right of the sidebar, 18px
  clear of it and ruled off in ink (`DrawSurfaceContext`), its tools in a
  small bar floating over the map's top.
- Content gutter inside panels and the list is **12px** each side on
  desktop (`px-gutter-scroll`, which accounts for the scrollbar), and what
  scrolls under a header starts 12px below it (`underHeader`).
- **Scrollbars** are drawn too, with a mouse or trackpad: a square 4px bar
  of ink in a 10px gutter, no track or arrows, widening and darkening under
  the pointer (globals.css). Touch keeps the platform's overlay bars, and
  Firefox its own, coloured in ink. Every scrolling panel takes `scroller`;
  never set `scrollbar-width` or `scrollbar-color` (Tailwind's
  `scrollbar-thin` included), which turns the drawn bars off in Chromium.

### Phones

- The map fills the screen. The results list is a **sheet** (see below)
  resting at its middle height.
- The **bar** stands over the map's top, as the desktop sidebar's does:
  one tile framed in ink (`mapTile`), 44px tall, 8px in from the screen's
  sides and 8px below its top (the safe area's). It holds the search, a
  field of its own (16px, washed a step while typing, ✕ to empty it), a
  short faint rule, then the account: the avatar filling a cell, its marks
  on it, or signed out settings (the views and Mørk modus, in a drawer)
  and "Logg inn" in words, underlined. Typing in the search takes the
  list to full height to show what it finds, Enter leaves it and Escape
  empties it, then leaves it. The list's sheet stops under the bar at
  full height, so the bar is always in reach over it; a panel takes its
  place while one is open, as on desktop. The legend stands under it.
- The list's sheet opens with the status filter, then the welcome note.
- The map has no zoom buttons on touch, where two fingers zoom: only
  Kartlag shows. Its credits start folded behind ⓘ.
- Panels are sheets of their own, stacked over the list's sheet; the one
  under stays where it was.
- Content gutter is **18px** (`px-4.5`).
- Modal sheets and dialogs **push the page back** (`useBackgroundPush`): it
  eases back a little as the drawer slides up, and forward as it goes.
- Text fields are at least 16px (`text-base`) so iOS doesn't zoom.
- Respect safe areas: `env(safe-area-inset-*)` on anything touching an edge.

## Overlays

Pick the overlay by **what it holds**, not by where it's opened from.

| Holds                                     | Phone                       | Desktop                          |
| ----------------------------------------- | --------------------------- | -------------------------------- |
| A page of arbitrary length (list, project, profile, a transit station, Lagret, Forslag, editor) | **Sheet** with heights | Sidebar panel                    |
| A fixed set of actions (⋯, account, comment) | **Drawer** (`ActionSheet`), untitled | Dropdown menu (`menuPopup`) |
| One or more choices (sort, category, layers) | **Drawer** (`ChoiceSelect` sheet), titled | Anchored menu (`ChoiceSelect`) |
| Several filter sections                   | **Drawer** (`FilterSheet`), titled | Popover (`FilterPopover`) |
| A yes/no question before a destructive or account action | **Drawer** (`ActionSheet`) titled with the question | `Dialog` |
| A short form (profile, username, login)   | Drawer                      | `Dialog`                         |
| Feedback after an action                  | Toast, top                  | Toast, bottom centre             |
| An icon-only control's name               | —                           | Tooltip (`data-tooltip`)         |

### Sheets: pages of arbitrary length (phones)

A sheet is a non-modal drawer that holds a page and rests at set heights.

- **Heights**: `middle` (58% of the screen, map above) and `full`, for
  pages that go with the map: the list, a project opened from the map, a
  profile, the account. A sheet that sits over the map may also **fold**
  down to its header (the list to its head at 54px, a project to its
  header's tiles alone: the title and its buttons) when the map is
  touched; a tap on a folded sheet unfolds it a step. Folded, a rule
  closes the list along the bottom: it is exactly its head, framed in
  ink.
- Below full height, a wheel or trackpad scroll on a sheet unfolds it a
  step, as a tap on a folded one does.
- **Full height only** for pages that stand on their own: Lagret, Forslag,
  Innstillinger, the editor, and a project opened from the list, which
  covers the list it came from.
- A sheet with a middle height opens there, unless the user asked for the
  whole page (a deep link, "Les mer", writing a comment), which takes it to
  `full`.
- **A sheet of paper laid on the map**: no shadow, running edge to edge
  at every height, framed only by its ink rule along the top (and the
  break line or a plain rule along the bottom), with a 3px ring of paper
  above it, as the dropdowns have (`sheetShadowClasses`). No slivers of
  map show beside or under it (`floatingGap` is 0).
- **Grip** (`SheetGrip`, the same as every drawer's): a short bar, 32×3px,
  in the rule's ink at 55%, sitting across the top edge's rule. It hangs
  in a 20px strip (`gripStrip`) that takes no room; only its middle 96px
  takes a press. In a drawer it keeps the 12px under the edge a grip has,
  so the title stands where it did. Only the sheet in front shows its
  grip: those behind a modal drawer hide theirs, and the list at full
  height, which can go no higher, has none.
- **Header**: the title block every panel has (see [Headers](#headers)),
  below the grip's strip, ruled above and below. The list's own head is
  its line of place, sort and filters, 52px, running right up to the
  sheet's edge, the controls standing at its foot, clear of the grip.
- **A project's header stands apart**, as on desktop: the title a tile of
  its own (a title block's 52px, the grip on its top edge, clear of the
  words, which keep 12px from its frame rather than lining up with the
  sheet's gutter) and beside it a tile holding ⋯ and ✕ as square cells, the
  project's sheet 8px below, the map showing between them. The drawer
  itself is bare (`detachedDrawerClasses`); its parts are framed
  (`mobileTile`, `mobileSheet`) and ride it together, meeting the
  screen's sides with no frame there. At full height, paper fills in
  behind the header's tiles. Once
  it has come to rest, the sheets under it hide so nothing shows through
  the gaps, or above it as it's dragged, but the map; as it leaves they
  come back, rising 48px into place and fading in over 280ms (at once
  under reduced motion).
- A project with photos leads with them under the header, edge to edge
  and flush with its rule; the title and ⋯ ✕ stay in the header.
- Below full height, a swipe on the content moves the sheet; at full height
  it scrolls. A break line along the screen's bottom edge says there is
  more.
- Swiping below the lowest height closes it. Never a scrim: the map stays
  live.
- A sheet's text never reflows as it moves between heights.
- **It moves as paper does when pulled**: it glides to the height it's let
  go at, and its gap and frame ease with it (see [Motion](#motion)).

### Drawers: fixed-length menus (phones)

A drawer is a modal bottom sheet sized to its content (`BottomSheet` and the
components built on it).

- **Titled when it chooses or asks**: a choice ("Kartlag", "Sorter",
  "Filtrer prosjekter"), a
  question ("Logg ut?", "Slette kommentaren?") or a short form. The title is an `h2` under the grip, left-aligned
  (`sheetTitle`: `text-heading`, full ink), passed as `BottomSheet`'s
  `title`. Its capitals stand as far below the top edge as they are in from
  the side (`sheetTitleGap` from the grip).
- **Untitled when it's a menu of actions** from a control that names it
  (a project's ⋯, the account avatar, a comment's ⋯).
- **Grip** (`SheetGrip`): the sheets' pull tab, hung from the top edge.
  A title under it is ruled off below across the drawer, as a header is
  (`sheetHead`). No close button on phones: it closes by a swipe down, a
  tap on the scrim, Escape, or choosing a row. A drawer that must be
  answered (choosing a username) has no grip and doesn't close.
- **Short forms** on phones (login) are drawers built on `BottomSheet`,
  swiping closed like every drawer.
- **Scrim**: the page behind dimmed (`scrim-dim`: the scrim at 33%, as a
  dialog's), fading in; the page behind is pushed back. A drawer's frame
  is its ink rule alone, no ring of paper above it.
- **Rows** (`ActionSheet`): 48px tall (`min-h-12`), `text-body`, a 20px
  muted icon on the left, 12px gap. Destructive rows are in `danger`, icon
  too. A group divides from the one above with a hairline. Guests see
  locked rows muted, with a login icon at the end.
- A drawer that **asks a question** ends with a neutral "Avbryt" row,
  divided from the action above (`ActionSheet`'s cancel option).
- Slides up as it opens and down as it closes (see [Motion](#motion));
  its action runs once it's closed, so focus is back on the trigger.
- Scrolls only if its content is taller than the screen allows; a swipe in
  the scroller waits until it's at its top. Scrolled, options pass under
  the grip and title's paper, and a break line marks the bottom while
  there is more (see [Edges](#edges)).
- **Editing its rows** (pinning places in "Sted"): a switch row ("Rediger
  listen") is held at the bottom of the drawer, styled as "Mørk modus" is
  in the account drawer (a 20px muted icon, `text-body`, `SwitchTrack`),
  on paper ruled off above it: the rows scroll on under it. Switched on, each row that can be edited shows its control
  (a pin, filled once pinned) at its end; a tap on the row works its
  control, and rows that can't be edited go muted. Switching it off,
  Escape or closing the drawer ends it. On desktop there is no edit mode:
  hovering a pinnable row (or focusing it from the keyboard) shows its pin
  at the row's end (26px, tinted on hover), its tooltip "Fest …" or
  "Løsne …". Up to five can be pinned.
- **A tip** for something only a gesture reveals sits atop the drawer's
  rows: one line in the list welcome's title style over
  `accent-soft`, its ✕ centred on it. It folds away once closed or once the gesture
  has been used, and doesn't come back.

### Desktop menus

Base UI `Menu` with `DropdownPopup` (`dropdown.tsx`) and the shared
classes in `ui.ts`; never a hand-built `role="menu"`.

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

- **Popup** (`menuPopup`): `border border-ink bg-surface p-1.5
  text-ui shadow-popover`. 208px wide at least; `min-w-60` for menus with long rows
  or switches.
- **Rows** (`menuItem`, `menuItemDanger`): 36px (44px on a coarse
  pointer), `px-2.5 py-1.5`, 10px gap, a 16px icon in ink, as its words.
  Highlight is `bg-surface-muted`, the same for hover and keyboard.
  Rows take the pointer cursor, like buttons. A row that destroys (Slett
  prosjekt, Slett) is `menuItemDanger`; Logg
  ut is neutral, since it can be undone. A row that opens a page may end its
  label in a chevron (Din profil).
- **Separators** (`menuSeparator`): a hairline out to the popup's edges.
  The rows on either side reach over half its space each (`menuItem`), so
  no press between groups is dead.
- **Counts** (`countBadge`) at a row's end.
- A menu may name itself in a first row (`text-body font-semibold`), smaller
  than a phone drawer's title.
- Menus open on press (`data-press` or Base UI's own), close on choosing,
  Escape, a press outside or a second press on the trigger.
- **The map's context menu** (`MapContextMenu`): right-clicking the map
  opens a menu at the pointer, to start a project there ("Legg til
  prosjekt her" / "Foreslå prosjekt her"), copy its coordinates ("Kopier
  koordinater", as `59,9139° N  10,7522° Ø`) or open the spot in Google
  Maps ("Åpne Google Maps her").

### Dialogs

- Desktop only for confirmations; phones ask in a titled drawer instead
  (see the overlay table).
- `Dialog`: centred card, 480px by default (360–400px for confirmations),
  square, framed in `ink`, `shadow-dialog`, there at once. Scrim
  `scrim/33`, a plain dim with no blur, so the page stays legible.
- Inside: 20px padding, a `text-title` heading, a `text-ui` muted line
  under it, then the buttons.
- A ✕ at the top right (tooltip "Lukk"), except on a confirmation, which
  closes by its buttons.
- Buttons are right-aligned, cancel first: `secondaryButton` "Avbryt", then
  `primaryButton` or `dangerButton`. On small screens they stack, the action
  on top.
- A press that starts and ends on the backdrop closes it; Escape closes it
  unless it's busy.

### Toasts and tooltips

- **Toasts** use the inverse colours, square, `shadow-float`,
  `text-ui`. A success leads with a bare check, an error
  with an alert icon (both 18px, `on-inverse/75`), an info toast with nothing. One action at most
  (usually "Angre", `font-medium`), plus close. They stack with the newest
  in front and fan out on hover. Bottom centre on desktop, top on phones;
  swipe away. They move (see Motion).
- Feedback a control's own label can give stays there instead of a toast
  ("Kopier lenke" turns to "Lenke kopiert").
- **Tooltips** (`data-tooltip`, `TooltipLayer`) name icon-only controls and
  explain compact stats. Inverse colours, square, `text-xs` medium,
  no motion. They show after 200ms; explanatory ones
  (`data-tooltip-delay="long"`: a clipped card title, a stat) after 600ms;
  moving to another tooltipped control within 500ms skips the delay.
- Every icon-only control's tooltip is the same text as its `aria-label`,
  ✕ included, but for a project's ✕, which stands beside its title.
- A control whose name shows beside its icon (Filtre, Lagret, Varsler) has
  no tooltip while the name shows: the name carries `data-tooltip-label`,
  and a narrow layout hiding it brings the tooltip back. The status chips
  have none.
- Tooltips are desktop only. Anything a phone can't hover says what it is
  in words instead, except a count beside an icon that names itself
  (comments, updates, votes): its accessible name says it.

## Typography

One family, three cuts:

| Face | Class | For |
| ---- | ----- | --- |
| IBM Plex Sans | `font-sans` | Reading text, controls, metadata |
| IBM Plex Sans Condensed | `font-condensed` | Headings (every heading role sets it) and the wordmark |
| IBM Plex Mono | `font-mono` | Figures: years, counts, sums, lengths, dates in rows; labels (`text-label`); code and coordinates |

`antialiased`. Numbers that line up or change in place are `tabular-nums`.
Line heights are whole pixels (`text-ui` 13/20px, reading text 15/24px
or 25px), so nothing below them lands on a half pixel, where small mono
and condensed type renders soft at 100% zoom; a photo's height is rounded
down to a whole pixel too (`photo-3-2`, `photo-2-1`). Mono and condensed
run no smaller than 12px. Condensed and mono load from IBM's own hinted
builds (`web/fonts`, Latin-1 subsets): Google's are unhinted, and at
these sizes round capitals smudge into the row above them on Windows.
Only the weights in use load: sans 400 to 600, condensed in semibold
alone, mono regular and medium; any other weight is faked by the
browser, so a new one needs its file (`docs/vite-migration.md`, Fonts).
A figure standing alone or at a row's end is mono; a number inside a
sentence stays in the sentence's face.

### Roles

Headings use a role class that sets face, size, leading, tracking and
weight at once (`.text-*` roles in `globals.css`). Never build a heading
from `text-* font-semibold`. Headings stay in sentence case: titles are
names people wrote. Capitals are for `text-label` only: they name
figures, never controls. Tabs, the sort and the count are words in sans,
as written.

| Role            | Size / leading | Tracking | Weight | For                                    |
| --------------- | -------------- | -------- | ------ | -------------------------------------- |
| `text-display`  | 28px / 32px    | −0.005em | 600    | A page's or panel's title: a project, Lagret, Forslag, Innstillinger (`panelTitle`; 24px on phones) |
| `text-title`    | 21px / 26px    | 0        | 600    | A dialog's title, a profile's name     |
| `text-heading`  | 19px / 24px    | 0        | 600    | A section or entry inside a page; a drawer's title |
| `text-item`     | 17px / 22px    | 0        | 600    | A row's or card's title; a compact bar's question; an entry's title on phones |
| `text-label`    | 12px / 16px    | 0.05em   | 500    | Mono capitals: a row of figures' names (Status, Ferdig), a legend's heading |

A desktop menu or popover may name itself in a first line set
`text-body font-semibold`: a label, not a heading.

Titles that can wrap use `wrapTitle` with `text-balance` or `text-pretty`,
and a line clamp where room is fixed.

### Text sizes

| Class       | Size | For                                                       |
| ----------- | ---- | --------------------------------------------------------- |
| `text-base` | 16px | Form fields on phones                                     |
| `text-body` | 15px | Reading text in a page; drawer rows; empty-state titles   |
| `text-sm`   | 14px | Buttons; tabs; card excerpts; composer text               |
| `text-ui`   | 13px | Desktop controls, menus, filters, counts, dialog body     |
| `text-xs`   | 12px | Metadata (place, time, author), tooltips, secondary lines |
| `text-2xs`  | 11px | Count badges, labels on photos                            |

No arbitrary sizes (`text-[14px]`) except the map's attribution and
markers.

### Weight and colour

- **400** for everything that isn't a heading or a control.
- **500** (`font-medium`) for controls, tab labels, and anything chosen,
  set or key (a selected option, a set filter, a pressed view).
- **600** only through the heading roles, and for count badges.
- Colour carries hierarchy: titles `ink`, reading text `ink-soft`, metadata
  and placeholders `muted`. The accent is ink: a primary action, a link or
  an unread mark reads by weight and fill, never by hue. The only hues
  left say a phase (the status colours) or a danger.

## Colour

All colours are tokens and all have dark values; never use raw hex or
Tailwind's palette (`text-white` only on photos, over `scrim`).

| Token                      | Use                                            |
| -------------------------- | ---------------------------------------------- |
| `canvas`                   | Page behind everything; browser chrome; a step darker than paper |
| `surface`                  | Paper: panels, sheets, cards, menus, dialogs, the map's land |
| `surface-subtle`           | Quiet inset boxes; trigger hover               |
| `surface-muted`            | Row and menu hover/press wash; disabled fields |
| `ink` / `ink-soft` / `muted` | Titles / reading text / metadata             |
| `accent` / `-strong` / `-soft` | `ink`: primary action, links, unread; its hover; a quiet tint (`surface-muted`) |
| `danger` / `-strong` / `-soft` | Destructive actions; their hover; their tint |
| `brand` / `-strong` / `on-brand`, `brand-*` | The logo (`BrandMark`, with the mark's own `brand-*`) and the "Logg inn" pill only: `ink` with paper lines |
| `warning`                  | Caution text                                   |
| `border`                   | A rule inside a frame: hairlines between rows, dividers. Ink at 20% on paper (22% dark) |
| `border-strong`            | An outline: fields, secondary buttons, chips, unchosen marks. Ink at 42% (45% dark) |
| `ink` as a border          | Frames: anything standing over another thing (menus, popovers, dialogs, the map's controls), and the rule between the sidebar and the map |
| `focus`                    | Keyboard focus ring, in ink                    |
| `inverse` / `on-inverse`   | Tooltips and toasts                            |
| `scrim`                    | Behind modals, over photos (never lightens)    |
| `status-*` / `status-*-ink` | Project status: fills and dots / text      |
| `avatar-*`                 | Avatar backgrounds and initials                |
| `diff-*`                   | Suggestion diffs                               |

Status colours are mirrored in `statuses` (`lib/data.ts`) for Leaflet and
the link previews, and on the map by `--map-status-*` (`project-map.css`);
change them together. In dark mode they are a step lighter, so all four
read alike on black (about 6:1 to 7:1, as construction's orange does), and
the dark map's lines match. Use `statusTone` for status marks, fills and
badges.

**Status marks** (`statusTone[status].mark`): a 10px square drawn in the
status colour, its fill saying the phase as a drawing's legend would, so
it reads without colour too:

| Status        | Mark                          |
| ------------- | ----------------------------- |
| Foreslått     | Outline only                  |
| Planlegges    | Sparse diagonal hatching      |
| Under bygging | Diagonal hatching             |
| Ferdigstilt   | Solid                         |

Marks replace status dots everywhere a status is named in text (headers,
filters, the status filter's chips). In the list a row carries its status
as a 6px band of its mark's fill down its left edge, as a drawing's
revision column, its name in words in the line of values. The map keeps
flat colour.

**The base map** (Oversikt) is drawn as a working drawing in either tone,
the dark one its negative, and printed pale under the projects as a plan's
base map (*grunnkart*) is under its design: land in `surface`; buildings
as pale blocks; roads in light greys, the major ones double lines (a
casing either side of a paper core), motorways darkest; railways as one
thin pale solid line (dashes are the proposals'); parks and woods (from
zoom 10) in flat green tints; water a flat blue-grey tint a tone apart
from the land, the sea lined with sparse horizontal hachures from city
zoom (Leaflet 9 to 10) on the light map, none far out, where they'd fill
half the screen, and none on lakes and rivers; on the dark map water is
flat, a step lighter and bluer than the land. Place names in spaced
capitals, water's in italics. Only the names and the coast are firm:
every line of it is lighter than any project's, so the projects' colours
are what the eye finds. A graticule of meridians and parallels runs under
it all in faint ink, every 5° far out, then 1° and 0.25° as it zooms in.
OpenStreetMap, while a project is drawn on it, is drawn back toward grey
so the drawing leads. The sea's
and fjords' shores are lined as an engraved chart lines them
(*vannlinjer*): three fine lines following the shore a few pixels out,
fainter the further from land. The outer two show far out (from zoom 5
and 6) and close in (from zoom 13), not between, where round an
archipelago's skerries they'd run together into blots; lakes keep their
hachures alone.

**The map's edges**: no rulers and no readout of the pointer's position
(a spot's coordinates are copied from the context menu). The scale, at
the bottom left on desktop, is a drawing's: a bar of alternating `ink`
and paper segments, figures in mono. The credits sit in the bottom-right
corner as a title block does, a cell of paper ruled off in ink above and
to its left. Nothing else is written on it. On phones the credits start
folded behind an ⓘ framed in ink, a tap opening them as a framed cell
sharing its rule and moving the map folding them again.

**Projects on the map**: once decided on, what a line is says its kind
and its colour says the status, solid. A road is a double line, the
status colour either side of a paper core; a railway, metro or tramway a
band of its colour with short paper dashes down its middle, as maps draw
railways; anything else a plain line, 3.5px (5px open). Lines are
outlined in `ink` 1px a side, thin enough that the colour inside is what
reads; on the dark map the outline is the dark paper instead, since a pale
one washes the colours out. A proposal is a plain dashed line in its
neutral grey (a step lighter on the dark map) whatever its kind, as a
drawing draws proposed works, outlined in paper rather than ink and a
little lighter than the rest, so it stays quieter than a coloured line.
Proposals lie beneath every project decided on, unless open. An area's
edge is a line in its status colour outlined as a line is (dashed while
proposed), and its fill says its status as its mark does: a faint tint
while proposed, sparse diagonal hatching while planned, the same lines
denser while being built, a tint once built.
Zoomed out, a project is a dot in its status colour ringed as its line
is outlined; a group a small flat balloon, a 1px ink circle on paper with
its count in mono, its tooltip saying how many and what a press does. The
legend (Tegnforklaring) names the statuses by line and mark, then the
kinds (Vei, Bane), then the forms a project takes (Form: a dot, an area,
a group, a district) in a neutral grey, under a `text-label` head, its
parts ruled in ink.

A project's area hatches in its status colour. A
Byutviklingsområde, a whole district such as Ensjøbyen, instead draws as a
boundary: a thin line in its status colour with a soft band inside it, no
fill and no dashes, beneath every other project so those inside it still
take the click. Anywhere inside the boundary hovers and opens it.

The transit layer is context, so it stays under the projects and takes no
accent. While projects share the map the network steps back: its strands'
colours mixed toward the paper (not faded, which shows dots where strands
overlap), badges, stations and names a little lighter; lines brought out
and a station picked or hovered keep their full strength. Lines in their operators' colours over the base map's roads and
under its labels, a white pill (dark in the dark theme) across a station's
strands, names in `ink` with a halo. A picked station is marked with an
`accent` halo in its pill's shape (both ends of a picked stretch), one
under the pointer with a thin ring in `ink`, and a line brought out (a
picked stretch's, or from a panel) leaves the rest at a sixth of their
strength. A corridor under the pointer
is named in a tooltip as a project's is: a badge and its route for every
line on it, by code; a station whose name the map leaves out, by its name
and mode. Stations and lines take a press's hand, and no tooltip shows
while the map moves. Live vehicles stay quieter than the lines they run
on: a 12 px dot in its line's colour with a halo and an arrow, buses a
9 px dot under the rest, shown only from zoom 13 and their arrows from 14;
line codes show only close in (zoom 15, buses 16), and a code that would
overlap another is left out. Vehicles of lines not brought out fade to a
quarter and lose their codes. While the layer is on, the layer menu lists
two switches set in under it, "Linjer" and "Kjøretøy", their icons
unframed and muted, to show its lines (stations and names with them) and
its vehicles apart. A vehicle's card opens on it
with a press, square with the card's border and `shadow-popover`,
over the projects while open. Projects take the pointer before vehicles,
and vehicles before lines.

A picked station opens as a **panel**, in a project's place (picking one
closes an open project, and opening a project closes it): a sidebar layer
on desktop, a sheet on phones resting at `middle` or `full` and carrying
the map controls as a project over the map does; the map moves the
station clear of it. A tap on the map away from stations closes the sheet;
on desktop the panel stays. Its `PanelHeader` holds the station's name;
under it a `text-xs muted` line of modes and what the list shows, then
tabs (Avganger, Linjer) drawn as Innstillinger's. Rows are the list's,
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

Dark mode is the drawing in negative: near-black paper, warm off-white ink;
frames do the lifting, as in light mode. Every new colour needs a dark value in the
`@variant dark` block.

**Choosing the theme**: signed in, "Mørk modus" in the account menu and
under Visning in Innstillinger; signed out, an icon button at the end of
the sidebar's foot, a moon (a sun in dark mode), "Mørk modus", pressed
while dark. A choice that matches the system follows the system again.

## Sizing and spacing

### Hit targets

- **44px** minimum for any control on its own (`min-h-11`, `size-11`).
- **48px** for rows in phone drawers (`min-h-12`).
- **36px** for desktop menu rows and pills (`min-h-9`, `h-9`), rising to
  44px on a coarse pointer (`pointer-coarse:min-h-11`).
- Smaller visible controls (32px composer buttons, 28px chips) get a reach
  (`after:` inset) or a `pointer-coarse:` size so the target is still 44px.

### Gaps between targets

Any run of sibling targets (menu and list rows, tabs, segmented or icon-button
groups) has no dead space between its members: the pointer hovering or
pressing anywhere in the run is on one of them.

- Keep the visible spacing (`gap-*`, `space-y-*`) and give each member a
  transparent `relative` + `after:absolute` (or `before:`) reach that covers
  **half the gap** on each side that has a neighbour, and nothing on the
  outer ends, so the run doesn't swallow presses meant for what's beside it.
  For a 20px `gap-5`, `after:-right-2.5` on one, `after:-left-2.5` on the
  next; repeat any responsive gap (`narrow:gap-4` → `narrow:after:-right-2`).
- Don't widen the target with padding when that would move what's drawn on
  it: a tab's underline, a row's wash, a chip's border.
- The reach is part of the element, so `hover:`, `active:` and the tooltip
  follow it with no extra code. Focus outlines stay on the element.
- Examples: the place picker's rows, `ChoiceSelect`'s rows, the project's tabs (Oppdateringer / Kommentarer) and
  the density switch (Kompakt / Utvidet).

### Controls

| Class                 | Look                                                    |
| --------------------- | ------------------------------------------------------- |
| `primaryButton`       | Filled in the accent (ink), 44px, square, `text-sm` medium. One per view. Disabled, it empties to an outline in `border-strong` with muted words, at full strength, as `dangerButton` does |
| `secondaryButton`     | Outlined `border-strong`, transparent                   |
| `dangerButton`        | Filled danger: the confirming step of a destructive action |
| `dangerOutlineButton` | Outlined danger: the first step, which asks before it acts |
| `textButton`          | Accent text, 44px, underlines on hover                  |
| `textLink`            | Inline link in text: faint underline that darkens       |
| `pillButton`          | Outlined, 36px, `text-ui`, square-cornered as every control: a project's actions, beside filter pills |
| `iconButton`          | 44px, borderless, muted icon                            |
| `mapControls`         | The map's controls: a 44px-wide box floating over the map, framed in `ink`, flat, of square `mapControlButton`s, groups split by a full-width `mapControlDivider` |
| `fieldControl`        | Text input: 44px, square, `border-strong`         |
| `composer`            | The round comment box; its border carries focus         |

### Icons

Sharp and thin, from IBM Carbon (`app/components/icons.tsx`) or drawn to
its rules (`drawn-icons.tsx`); what they look like, how to pick and add
one, in [`docs/icons.md`](icons.md). On an even scale:

| Size | For                                                    |
| ---- | ------------------------------------------------------ |
| 12   | Inline in muted metadata only, beside text naming it   |
| 14   | Inline in metadata (place, stats), small text buttons  |
| 16   | Desktop menu rows, pills, buttons, tabs                |
| 18   | Desktop icon buttons, checks in drawers, field adornments |
| 20   | Phone icon buttons, drawer rows, header controls       |
| 24   | Empty states, illustrations                            |

A glyph inside a mark smaller than 16px (a checkbox's tick, a badge's
icon) is sized to fit its mark instead, and drawn (`TickIcon`,
`CrossIcon`, `SearchMarkIcon`) with a heavier stroke so it reads.

Icons in rows are `muted` and `shrink-0`; an icon takes the row's colour
only when the row is destructive (`danger`).

### Radii

None. Every corner is square: controls, fields, menus, dialogs, sheets,
photos, avatars, washes, badges and marks alike; the `rounded-*` tokens
are all 0 and kept only for their roles. Only shapes that are circles by
nature stay round: the map's dots, its group balloons, the drawing
handles and the transit diagram's stations.

### Headers

A header is a **title block**: a bar (`headerBar`) ruled off below in ink
and always drawn, never coming in with the scroll; what scrolls starts
below it (`underHeader`) and never passes under it.

- **The title** has a cell of its own (`headerTitleCell`), its text as far
  from the rule above as from the rule below, 12px in from the side on
  desktop, as the content's gutter (18px on phones), in `text-title`. A
  project's wraps to three lines at most.
- **Controls** are square cells the bar's full height (`headerCell`, 52px
  wide), unruled, washed under the pointer or while open in a square 4px
  in, as a tile's are: back on the left, the panel's own actions then
  close on the right. A control that isn't a button (a sort menu) gets a
  cell around it (`headerGroupCell`).
- **On phones** the bar stands under the grip's strip, the sheet's own
  top rule above it.
- **A project on desktop** has no bar: its header stands over the map as
  the sidebar's bar does, apart from the sheet below (`mapSheet`) and 8px
  above it. The title (and the row back to a place or category) is a
  `mapTile` of its own, 12px in from its frame as the search is in its
  box, one line filling 44px; 8px from it, saving (a bookmark, "Lagre",
  kept in ⋯ too), the menu and close share a 44px-tall tile as square
  cells (`tileButton`), staying at the top and never growing as the title
  wraps.

### Elevation

Nothing floats on a soft cloud. What stands over the page is framed in
`ink` (1px); the shadow tokens are kept by role (`control`, `overlay`,
`popover`, `float`, `bar`, `card`, `panel`, `dialog`) but are tight and
faint, there only to part a frame from busy ground such as the map.
`popover` (dropdowns, menus, map pills, tooltips, the sidebar's column)
casts no shadow: it is a 3px ring of `surface` round the frame, so the
popover stands clear of what lies beneath as if cut out with a gap. Tiles
over the map (a project's header, the collapsed corner card, the phone's
bar) and the map's controls have no ring: a plain ink frame.

### Edges

Wherever content scrolls under something or runs on past an end, the edge
is drawn as a drawing draws it (`EdgeBlur`): never a fade, a blur or a
gradient.

- **Headers** never have content under them (see [Headers](#headers)).
- **Under a footer** (a drawer's switch row, the edit dock): the footer is
  paper, ruled off in `ink` along the side the content passes under,
  drawn whole the moment anything is under it (`--edge-in` above 0).
- **Where content is cut** (`cut`: a sheet running past the screen's
  bottom, a choice drawer's last rows): a 12px
  strip of paper along the edge carries a **break line** (`BreakLine`), a
  rule with a zigzag in it, the drawing's mark for "continues".
- **Cut-off text** (a project's description before "Les mer"): clamped
  with an ellipsis, the toggle framed on a rule under it. Photos carry no
  shade.
- **Scrollbars** stay clear of it: it stops short of a `scroller`
  gutter, and 8px short of the edge with a fine pointer where scrollbars
  overlay.
- **Rounding**: a sheet's header paper takes the sheet's corners
  (`corners`, `sheetEdgeCorners`).

## States

### Hover (fine pointer only)

`hover:` already means "hover with a mouse or trackpad" (see the custom
variant); never use `@media (hover)` by hand.

- **Menu items, outlined buttons**: wash to `bg-surface-muted`.
- **Borderless buttons** (icon buttons, the place, the sort, the search and
  filter buttons): wash to `bg-ink/[0.05]` (translucent, so it works on any
  surface), text or icon from `muted` to `ink`. The place and sort tint at
  once.
- **Text controls** (tabs, stats): `muted` → `ink`, no wash.
- **Links**: underline darkens (`textLink`) or appears (`textButton`).
- **Filled buttons**: to their `-strong` colour.
- **Destructive outlined**: to `danger-soft` with a firmer border.
- **List rows and cards** (projects, suggestions, a profile's
  comments): the borderless buttons' `ink/[0.05]` wash, `surface-muted/65`
  in dark mode, bleeding 8px past the text, 4px short of the sheet's frame, so the text
  edge never moves. A touch shows the same wash while pressed
  (`pointer-coarse:active:`).
- A control filled with `surface-muted` deepens to `ink/[0.08]`.
- Hover and keyboard highlight look the same.

### Press

- **No motion on press**: buttons don't scale, shift or ease; a press on a
  fine pointer shows only the hover state that's already there, and what it
  opens is there at once (the filter button is the model).
- **Touch rows and controls**: wash to `ink/[0.05]` (`surface-muted/65` in
  dark) while pressed, the list rows' hover wash; that's what a touch gets
  instead of hover. Panel header buttons on phones too. Turn off the
  browser's tap highlight where a custom one shows.
- **A control that opens a menu** has no press effect: the menu opening is
  the response, and its open state (`aria-expanded`/`data-popup-open`:
  `bg-ink/[0.05]`, icon in `ink`) stays while it's open.
- **`data-press`**: easily undone actions (opening a menu, a project, a
  panel) act on mouse-down. Touch, keyboard and modified clicks keep the
  click.

### Selected, pressed, set

- **Single choice** (sort, layer): a radio at the row's end, square as
  everything is: outlined in `border-strong`, framed in `ink` with a small
  ink square in its middle once chosen; the chosen row in `font-medium`.
  A menu that goes somewhere (the place) marks where one is with a tick at
  the row's end instead (`ChoiceSelect`'s `current`).
- **Multiple choice** (status): a checkbox (`Checkbox`, beside `Radio` in
  `choice-mark.tsx`) at the row's end, always shown: an empty square
  box in `border-strong` unchosen, filled in ink with a paper tick chosen;
  chosen rows in `font-medium`.
- **The category filter** (`CategoryFilter`): each main is a row,
  hovering as a menu row does; the row adds or
  removes the whole main. A chosen main is `font-medium` and becomes a card
  outlined in `border`, its row rounding into a pill, holding "Alle" and
  its subcategories as chips outlined in `border-strong` that wash
  `surface-muted` under the pointer. A chosen chip is set as a filter pill
  is: an `ink` border, `font-medium`, over a pressed view's `ink/[0.08]`
  wash; "Alle" is chosen until other chips narrow the main, and pressed while
  chosen removes the main. A chip's press wash is for a fine pointer only,
  so a tap goes straight to its chosen look. No checks. The
  chips line up with the row's icon; each of the card's corners is round
  about what it holds (the row's pill above, the chips below).
- **On/off settings** (dark mode, moderator mode, map overlays, hiding
  projects): a switch (`SwitchTrack`) at the row's end, in menus and
  drawers alike. Never a check. A 36×20 track framed in ink, its square
  knob 3px in from the frame all round. On, the track is solid ink with a
  paper knob at its end; off, paper with a hollow knob drawn in ink at its
  start, never faded. A row that can't be used makes it faint.
- **A state an action toggles** (saving): in menus and sheets the label
  says what pressing does next ("Lagre", "Fjern fra lagrede"); no mark. On a
  card, the save toggle may name its state ("Lagret", accent, icon filled),
  its tooltip saying what pressing does.
- **Settings rows** (Innstillinger): a list row's wash and bleed, 44px
  (48px on phones), a muted icon, the label in `text-body` with an optional
  `text-xs muted` line under it, then a radio or switch at the end, as
  above. Groups are named in `text-item`.
- **Two or three options side by side** (Prosjekt / Program, Område /
  Trasé; `segmentedFrame`, `segmentedOption`): cells in one ink frame,
  ruled between; the chosen one washed `ink/[0.08]`, in `ink` and
  `font-medium`. Never a raised pill in a grey track.
- **The view switch** (list view): on desktop two icons unframed
  (Kompakt / Utvidet) after the sort, the one shown in `ink` and
  underlined at the count row's foot, the other muted. On phones, in the
  account's drawer.
- **Tabs**: words in sentence case (`tabLabel`: `font-sans text-sm
  font-medium`), `muted`; the current one in `ink` with a 2px `ink`
  underline on the tab bar's hairline.
- **The status filter's chips** (`StatusKey`): see [Desktop](#desktop).
- **Icon toggles** (save, vote up): the icon in `accent` when pressed;
  vote down in `danger`.
- **A set filter**: its pill gets a firmer border and medium weight.
- **A set control**: an icon button whose filter, search or map overlay is
  set carries an 8px accent dot at its corner, cut out of the surface by a
  ring.
- **Unread**: a 6px accent square, with a count in accent ("■ 2 nye").

### Focus

- Keyboard only. One indicator everywhere: a 2px `focus` outline, offset
  2px. After a pointer press (`data-pointer` on the root) it never shows.
- Rows and other full-width items draw it inside (`-outline-offset-2`).
- Fields show focus with their own border and ring
  (`border-accent/55 ring-3 ring-accent/12`); the composer with its border.
- Moving focus with a script (opening a drawer) goes to the first action
  from the keyboard, to the container from a tap.

### Disabled and locked

- Disabled: `opacity-45`, no pointer events, everywhere. `aria-disabled`: the
  not-allowed cursor.
- Locked for guests: the control still shows, muted; using it asks them to
  log in (`LoginPrompt`) rather than doing nothing.

### Loading and busy

- **Loading**: a `LoaderCircle` at 18px, `muted`, spinning (with reduced
  motion too), beside a `text-sm muted` line ending " …" ("Henter profilen
  …"); centred when it stands for a whole page.
- **The map** while it loads: a pulsing building icon over `surface-muted`,
  with "Laster kartet …".
- **A busy button** keeps its place and says what's happening ("Sletter …",
  "Logger ut …").

## Motion

**The interface doesn't move.** What changes is there at once: panels,
menus, dialogs, tooltips, folds, list rows and scrolls, as a
drawing is either on the sheet or not. No slides, fades, wipes or steps,
but for phones' sheets and drawers and toasts (below).

- Every reduced-motion branch is the one taken: `motion-safe:` never
  applies, `motion-reduce:` always does, and scripts ask
  `instantInterface()` (`lib/media.ts`) rather than the system setting.
  CSS transitions outside the map step straight to their end.
- **Still moving**: the map's camera (pan, zoom, flying to a project) and
  what rides on it (its dots, transit vehicles), which follow the system's
  `reducedMotion()`; what a finger or pointer drags (a sheet, a photo)
  while it's dragged; spinners; the logo's loop while hovered.
- **Phones' sheets**, as paper pulled across the desk: a sheet glides to
  the height it's let go at or sent to, its floating gap easing with it,
  and a drawer slides up as it opens and away as it closes, its scrim
  fading with it and the page behind easing back (`data-pushed`). Only the
  sheet and the page move (`data-sheet-motion`), never what it
  holds; it follows the system's reduced motion too (the
  `sheet-motion:` and `sheet-still:` variants, `sheetMotion()`).
- **Toasts** slide in from their edge and out to it, or to the side
  they're swiped to, and the stack eases as it fans out and closes up
  (`.toast` in globals.css). They follow the system's reduced motion, only
  fading then.
- **Kept in time, without motion**: a linked comment's highlight is on
  for 1.6s, then off.
- Code that waits on an animation must still finish when there is none
  (`finished` of an animation that never ran, no `transitionend`).

## Components

- **Count row**: the list's count ("98 prosjekter") in `text-ui` sans, as
  written, the filters set named after it with a ✕ that clears them, the
  sort and views at its end (`sortChoice`: muted words in sans,
  borderless, its chevron on the content's edge and its menu's right edge
  there too). The same row heads comments and Lagret. On phones the list
  has none: its head holds the place, sort and filters (see Phones). No
  captions over controls.
- **List rows** (compact): a `text-xs muted` place line (its name alone,
  no pin), the `text-item` title (up to three lines, two in a narrow
  sidebar), then the status's name, the finish year and the budget
  (figures in mono), quiet in `muted` and parted by faint hairlines
  (`border`), a missing one left out, with the counts at the line's end;
  the status's mark runs as a band down the row's left edge. No photo, so
  the default list loads no images. A programme's section count ("3
  delstrekninger") stands at the place line's end in both views, set as
  the place is. Counts take icons drawn square (`drawn-icons.tsx`).
  **Cards** (expanded) put the budget and the phases on one line in
  place of the compact row's values: the budget first in mono (it keeps
  its width; the phases don't), a faint hairline, then each dated phase by
  the timeline's names ("Foreslått 1891 → Planstart 2006 → Ferdig 2029"),
  years in mono, the one it's in set in `ink` and `font-medium`, under its
  status's name where it has no year. Then a two-line `text-sm ink-soft`
  excerpt, photos and the comment and save actions (no updates in either
  view), quiet: sans, regular, `ink-soft` ("Ingen kommentarer" muted),
  each washing a step darker than the card under the pointer. Under a
  photo they stand close up to it.
  A photo that hasn't loaded shows a
  muted spinner in its frame, appearing after 300ms (without a fade) so a
  quick load shows none (white in the lightbox). No thumbnails anywhere: photos come only
  at gallery widths. Hovering a row or card, or focusing it
  from the keyboard, highlights its project on the map.
- **Project page** reads as a drawing sheet. Under the title, two lines:
  where it is, who builds it and its site, muted; then its figures, the
  status by its mark and name, when it's done and its budget (figures in
  mono, a budget that has moved saying by how much beside it, pressed for
  every earlier figure), a figure it lacks left out, never a dash; a
  shelved proposal says "Lagt på is" after its status. What it lacks is
  named under them with a way to fill it in ("Mangler budsjett og
  ferdigår. Foreslå endring"). On desktop the phase timeline follows, then
  the photos. A programme gives what its sections add up to, and its
  sections over one time axis in place of the phases. The
  **phase timeline** is a Gantt band: each phase passed filled as its
  mark is, what's ahead an empty ink frame, the phase it's in filled as
  far as it has come; lines across it, never marks: a phase's in its
  colour once reached, an event's in ink, both faint ahead, and the phase
  it's in taller and heavier in its colour; phases named (condensed, dates
  in mono), events ticks alone, each named on hover and pressed for its
  entry. A programme's chart has the same bars over an ink scale
  ticked at each year, one dashed ink line for today from the first bar
  down to the axis's "Nå", and a line across a section's bar where it's
  done (dashed while only due). The tabs rule the head off, no hatched
  rule. In Oppdateringer the entries hang off an ink rail: a short line
  across it for each, faint and the rail dashed while still ahead; a phase
  passed is a milestone on the rail, its date and name on a line of its
  own, quieter than the news around it; phases still ahead are the head's
  to show, not news. A section of a programme names it in one ruled row
  ("Del 3 av 3 i Ferjefri E39"); pressed, it unfolds what the sections add
  up to, then every section in order, this one marked. Comment threads
  hang off thin square ink lines, the accent under the pointer. Its
  history starts at "Første versjon".
- **Tidsreise's slider**: an ink-framed band, the years passed hatched in
  the accent, an ink cursor for the knob; ink ticks under it, years in
  mono.
- **Images stand square, framed in ink** as a print on the sheet; a
  project's lead photo on phones runs edge to edge, ruled off below only.
  A gallery of more than one has ‹ and › in narrow unframed cells of
  paper inside the photo, flush against its sides halfway down, firming
  under the pointer or a finger (their reach taller than what's drawn),
  and "2 / 3" in mono on paper in its bottom right corner: inside the
  frame, nothing reaches past a narrow column's gutter. They are placed by
  layout, not transforms, so they land on whole pixels; they have no
  tooltips, and step round from the last photo to the first and back.
  Nothing else stands on a photo.
- **Nothing floats loose.** A control is anchored to the page: on a rule,
  in a ruled row, or flush against an edge it's framed by. "Les mer",
  "Vis mindre" and "Skjul kommentarer" are text links at the column's
  left under what they open, and stuck to the bottom become a paper bar
  ruled off from the text it covers. "Send tips" is a ruled row across the
  column. The map's controls,
  its legend and the collapsed sidebar's logo card float over the map,
  framed in ink: the map is the page they stand on.
- **Project page**: "Les mer" / "Vis mindre" (and phones' "Skjul
  kommentarer") stick to the bottom while their spot is below, as a paper
  bar along it. The update
  composer grows out of its pill. The title in the header clamps to two
  lines once scrolled past the intro.
- **Filter sheet** (`FilterSheet`, and `FilterPopover` on desktop): its
  sections fold, each a row with its name and a summary of what's set at
  the end, all closed as it opens. Options open by growing from nothing and
  close by shrinking away, inside the sheet or popover, which follows; a
  line under the open options fades with them, its room always kept. On
  phones the sheet rides above the on-screen keyboard (`trackKeyboard`).
  On desktop the category rows sit snug as a menu's, a chosen card a
  little apart from the next.
- **Account menu**: on phones a drawer headed by who one is (the avatar,
  the name, "Se profil" under it), then Lagret, Varsler and one's
  suggestions, the list's view, Mørk modus and Innstillinger, then "Logg
  ut".
- **Innstillinger** is one page, no tabs: Visning (theme, list view and
  the map legend, "Tegnforklaring"), Konto (the Google account it signs
  in with, logging out, Personvern) and, set apart at the end, Slett
  konto, which asks in place, in a `danger-soft` box, for the username to
  be typed before "Slett konto permanent" acts. The profile is edited on
  the profile itself.
- **A profile** opens with a who-block: the account card's hatched band
  as its cover, the avatar standing on its rule, then name, place and
  bio; the panel's header says "Profil".
- **Forslag and Ettersyn** list their rows with no frame of their own,
  hairlines between, the wash bleeding 8px past the text; their counts are
  `countBadge`s and match what's listed. Ettersyn groups its rows under
  "Bør sjekkes N" (wrong facts, such as phases dated out of order) and
  "Mangler opplysninger N".
- **Standalone pages** (/logg-inn, /konto, /personvern, /apne-data, a
  place's or a category's page, the 404; `AuthShell`) are drawing sheets
  of paper framed in ink on `canvas`, centred for a short form, from the
  top for a page to read (edge to edge on small screens), long links
  wrapping. Back (a chevron, tooltip "Tilbake"; on the 404, "Til kartet")
  and the mark and name stand on a card in the top left
  corner, as the explorer's do with its list collapsed: 8px in, 48px tall,
  framed in ink, `shadow-control`. Beside a page to read with room for it
  (`xl`), the card stays put and the sheet starts level with it;
  otherwise it scrolls away with the page, over the canvas above the
  sheet, so it never covers what sticks to the top.
- **A place's or a category's page** (`ProjectCollection`): a
  `text-display` headline in the words people search with ("Byutvikling
  og infrastruktur i Oslo", "Jernbaneprosjekter i Norge"; `placeHeadline`,
  `categoryHeadline`), no kicker; the intro, ending in a text link to the
  same projects on the map ("Se dem på kartet"); a plate of how many stand
  in each status, ruled as a project's plate, each cell leading to its
  section. A count row ("72 prosjekter") with the sort (Status, Ferdig,
  Nyeste, Alfabetisk; kept in `?sorter=`). By Status, projects sit under
  headings with their mark and, at the end, their count in mono, ruled off
  in ink; sorted otherwise, under the count row. Either is held at the top
  of the screen while its rows pass (`StickyHead`), and once held the
  page's title rides above it on a strip of paper ruled off from it in
  ink: a cell at the sheet's left edge, its text condensed and semibold
  as a tab's (in `ink`), ruled off on its right. The strip keeps its room while the bar isn't held, so
  nothing moves as it shows; pressed, the title goes back to the top. Sorted otherwise, each row
  names its status at the end of its first line. Rows: place and category
  in `text-xs muted` (status and budget at the line's end), the title in
  `text-item`, two lines of the description in `text-sm ink-soft`, then
  across the row's full width the project's phase timeline drawn small
  (`PhaseLine`): the project page's Gantt band and ticks, the tick of the
  phase it's in longer and heavier in its colour, each phase's name
  (condensed, `ink` for the one it's in) over its year in mono under its
  tick, Ferdig's at the end. The whole row presses; its wash stops 8px
  short of the hairlines between rows (6px on phones) and bleeds past the
  text, as the list's cards do.
- **A project opened from a place's or a category's page** has a row
  above its title in the header: a chevron and the page's title,
  condensed, `text-ui font-semibold` in `ink`, ruled off from the title in ink, leading
  back to the page (by the history when it's the entry before, so it comes
  back as it was left). The ⋯ and ✕ cells stand the full height of both
  rows. Opened any other way, the header is as always
  (`lib/collection-origin.ts`).
- **Link previews** (`share-image.tsx`) are drawn as the app is: paper,
  ink, the square mark (`app/icon.svg`, the header's `BrandMark` in light
  mode) and the wordmark in condensed capitals; titles condensed; the
  status by its square mark; the phases as ticks across a square line,
  the one it's in longer and heavier in its colour, names condensed and
  years in mono; shapes outlined in ink as the map's are.
- **Photo viewer** (the gallery's lightbox): neutral `black/90`, not the
  scrim's green, so nothing tints the photo; blurred behind. One centred
  column: a 3:2 frame as large as fits, the photo in it sized to itself with
  square corners, and its bars against the frame's edges. Above, the
  caption (`text-body`) and credit (`text-xs`) beside a round close; right
  under it, ‹ "2 / 3" › centred, bare. Nothing sits on the photo, and the bar
  above is as tall as the longest caption so the photo never moves.
  Photos swipe past with a 24px gap. On a phone, a drag down takes the
  photo with it and closes past 110px (or a quick flick); its touches never
  reach the sheet underneath.
- **Editing a project** (new, or in place in its post): written as the
  page it will become, never a boxed form. One component lays out both
  (`ProjectFields`, with `TitleField`):
  - **Fields have no box.** The title is a bare field in the title's own
    type; the description reads as body text; facts are **rows** (a 16px
    muted icon and name in a fixed column, the value written in place,
    hairlines between). Map, timeline, description and photos are sections
    under a `text-item` heading, "Valgfritt" beside the optional ones.
  - **The rail** (`rail`) is the one mark of editing: a 2px line in the
    gutter beside a part: `ink/40` while focused, `accent` once changed, `danger` when it can't be saved. A
    changed part also ends in a revert (↺, "Tilbakestill …"); a section
    says "Endret" by its heading. Errors sit under the value with an
    alert icon.
  - **The dock** floats over the end of the scroll, 12px clear of the
    edges (`max-w-xl`, square, `shadow-float`), the page passing
    under paper ruled off above it (a bottom `EdgeBlur`). Status on the left, actions on the right, the primary last.
    Editing, the status is the change count as an accent number; pressed,
    it unfolds a tray above with each change, old struck through over new,
    to revert or go to. "Lagre" saves at once; a member's "Send" opens the
    tray for a note and sends from there. "Forkast" (and ✕ or Escape)
    asks in the dock itself: "Forkaste N endringer?", Behold / Forkast.
    New, the status is a ring filling with what's required ("Gjenstår
    kart"), pressed to go there, closing to a check when it's all in.
  - On desktop the drawing has no section in the form: its tools and the
    point count (in `danger` when it can't be saved) float over the
    explorer's map. Phones keep the small map as a section. Points are
    only ever drawn, never typed.
  - **"Nå" on the timeline** stands over the latest event or post that has
    happened in the phase it's in or after, else over the phase. Put by
    hand on an event, a post or a phase (`nowAt`), the line is solid that
    far and no further. Unchosen, an event offers it as a dot-sized dashed
    ring above its dot, so close neighbours never cover each other.
  - ⌘/Ctrl+Enter saves a new project from anywhere in it.
- **Notes** (`noteFrame`, `noteFlag`): something said to the reader on the
  sheet (the list's welcome, an open consultation) has no frame of its
  own: a 4px band of diagonal hatching down its left edge flags it, as a
  drawing flags a note in its margin; its ✕ is a plain button at the top
  right. A consultation closing soon flags in `danger`.
- **Ways into comments** (the toggle under an update, the notice of the
  newest update's comments in Kommentarer): a quiet link, a muted icon,
  then the count underlined, 44px to touch.
- **Empty states** (`EmptyState`): centred, a `text-body font-medium`
  title, a `text-ui muted` line, then text-link actions.
- **Badges**: count badges are 18px accent pills, `text-2xs` semibold,
  "99+" past 99. Status badges use `statusTone.badge`.
- **Avatars**: initials on an `avatar-*` tone, square.

## Writing

- Bokmål, sentence case. Buttons are verbs ("Lagre", "Logg ut", "Opprett
  prosjekt").
- A confirmation's title is the question ("Slette kommentaren?"); its
  confirming button repeats the verb ("Slett"), never "OK" or "Ja".
- Say what will happen, briefly, under the question ("Svarene blir
  stående.").
- Busy labels are the verb in progress, a space, then "…" ("Sletter …").
- Every icon-only control has an `aria-label`, and on desktop the same text
  as its tooltip.
