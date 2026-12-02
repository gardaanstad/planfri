# Planfri design

How Planfri looks and behaves, as rules to follow. The tokens live in
`app/globals.css` (`@theme`), the shared control classes in `app/lib/ui.ts`.
Use those before writing new classes; a value that isn't here or there is a
deviation and needs a reason.

The interface is in Norwegian Bokmål, calm and quiet: a green-tinted neutral
palette, one accent, few borders, no decoration. The map is the page; every
list, project and menu sits over or beside it.

## Principles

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
- **Nothing jumps.** Things that change size fold, things that appear fade or
  slide, and a scrollbar appearing never shifts layout (`scrollbar-thin`
  keeps its gutter). With reduced motion, only opacity changes.
- **Content runs under its edges.** Headers have no surface or rule of
  their own: what scrolls passes under a progressive blur instead
  (`EdgeBlur`), and where more runs on past an end, it blurs out there
  rather than fading or stopping at a line. See [Edges](#edges).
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

- The **sidebar** (results list) sits beside the **map**. Its width is
  resizable and remembered; the 12px grab strip lies over the map, just
  outside the edge, so it never covers the list's scrollbar. Below 450px it goes **narrow**: Kategori and
  Status fold into one filter button, labels down to their icons. Logg inn
  keeps its name at every width.
- The sidebar **collapses** with the toggle beside the logo ("Skjul
  prosjektlisten" / "Vis prosjektlisten"), leaving the map; collapsed,
  panels still open at their normal width, over the map's left edge. The
  toggle and logo then sit on a card floating 8px in from the corner,
  bordered and shadowed as the map's controls are, `rounded-[14px]`; they
  stay exactly where the header had them.
- The list header's **toolbar buttons** (search, filters, the Kompakt /
  Utvidet pair) are 36px squares, `rounded-lg`, rising to 44px on a coarse
  pointer.
- **Panels** (a project, a profile, Lagret, Forslag, the editor) stack as
  layers over the list in the sidebar. They slide in from the left edge
  (`animate-panel-in`, 320ms) and slide back out on close. The list stays
  mounted underneath, scroll position kept.
- Escape, Back and ✕ close the panel on top.
- A panel's own actions (save, suggest a change, share) sit in its ⋯ menu,
  beside ✕, so the title has the bar to itself. A panel whose only action
  is editing (a profile) shows a pencil button beside ✕ instead.
- One's own profile edits in place in its panel: a "Rediger profil" view
  with back, wherever the profile was opened from.
- The list's header (logo, account; stuck at the top of the list's sheet
  on phones too) and every panel's header float over their scroll (`useFloatingHeader`); the list blurs out along its bottom
  while there is more. See [Edges](#edges).
- Drawing a project takes the **map area** beside the sidebar
  (`DrawSurfaceContext`), its tools in a small bar floating over the
  map's top.
- Content gutter inside panels is **24px** each side (`px-gutter-scroll`,
  which accounts for the scrollbar).

### Phones

- The map fills the screen. The results list is a **sheet** (see below)
  resting at its middle height.
- Panels are sheets of their own, stacked over the list's sheet; the one
  under stays where it was.
- Content gutter is **18px** (`px-4.5`).
- Modal sheets and dialogs **push the page back** (`useBackgroundPush`): it
  scales down slightly and rounds its corners against the scrim.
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
  down to its header (the list to its filters at 124px, a project to its
  header and phase timeline) when the map is touched; a tap on a folded
  sheet unfolds it a step.
- Below full height, a wheel or trackpad scroll on a sheet unfolds it a
  step, as a tap on a folded one does.
- **Full height only** for pages that stand on their own: Lagret, Forslag,
  Innstillinger, the editor, and a project opened from the list, which
  covers the list it came from.
- A sheet with a middle height opens there, unless the user asked for the
  whole page (a deep link, "Les mer", writing a comment), which takes it to
  `full`.
- **Grip** (`SheetGrip`, the same as every drawer's), centred in a 20px
  strip (`gripStrip`) that the content rises all the way under, to the
  sheet's top edge, the grip drawn over it; only the grip's middle takes a
  press. Nothing solid sits behind the grip: content scrolls up under it.
- **Header** (`PanelHeader`): back (if any), the title, the panel's actions,
  close. Its ink stands as far below the sheet's top edge as it is in from
  the sides: the title's capitals and the close glyph alike. It floats over
  the content, with no surface or border of its own; content scrolling
  under it blurs in behind it (see [Edges](#edges)), right up to the
  sheet's top edge, its blur rounded to the sheet's corners.
- A project led by its photo takes the photo to the sheet's edges, its ⋯
  and ✕ on discs over it; scrolled past, the title docks into the header
  and the blur comes in as the photo leaves.
- Below full height, a swipe on the content moves the sheet; at full height
  it scrolls. A blur along the screen's bottom edge says there is more.
- Swiping below the lowest height closes it. Never a scrim: the map stays
  live.
- Floating at `middle`, a sheet stands 8px clear of the screen edges and
  grows into them on its way to `full`; its text doesn't reflow as it does.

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
- **Grip** (`SheetGrip`): 36×4px, `ink/15`, darkening under a pointer. No
  close button on phones: it closes by a swipe down, a tap on the scrim,
  Escape, or choosing a row. A drawer that must be answered (choosing a
  username) has no grip and doesn't close.
- **Short forms** on phones (login) are drawers built on `BottomSheet`,
  swiping closed like every drawer.
- **Scrim**: `scrim/25`, fading in; the page behind is pushed back.
- **Rows** (`ActionSheet`): 48px tall (`min-h-12`), `text-body`, a 20px
  muted icon on the left, 12px gap. Destructive rows are in `danger`, icon
  too. A group divides from the one above with a hairline. Guests see
  locked rows muted, with a login icon at the end.
- A drawer that **asks a question** ends with a neutral "Avbryt" row,
  divided from the action above (`ActionSheet`'s cancel option).
- Opens with a slide from the bottom (`animate-sheet-in`, 320ms,
  `ease-out-soft`); closes sliding back down before its action runs, so
  focus is back on the trigger.
- Scrolls only if its content is taller than the screen allows; a swipe in
  the scroller waits until it's at its top. Scrolled, options pass under
  the grip and title through a blur, and blur out at the bottom while there
  is more (see [Edges](#edges)).
- **Editing its rows** (pinning places in "Sted"): a switch row ("Rediger
  listen") is held at the bottom of the drawer, styled as "Mørk modus" is
  in the account drawer (a 20px muted icon, `text-body`, `SwitchTrack`),
  with no surface or divider: the rows scroll on under it through the
  bottom blur. Switched on, each row that can be edited shows its control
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

Every desktop dropdown, menus, `ChoiceSelect` and `FilterPopover` alike,
behaves one way:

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

- **Popup** (`menuPopup`): `rounded-xl border bg-surface p-1.5 text-ui
  shadow-popover`. 208px wide at least; `min-w-60` for menus with long rows
  or switches.
- **Rows** (`menuItem`, `menuItemDanger`): 36px (44px on a coarse
  pointer), `rounded-lg px-2.5 py-1.5`, 10px gap, a 16px muted icon.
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
  prosjekt her" / "Foreslå prosjekt her") or open the spot in Google Maps
  ("Åpne Google Maps her").

### Dialogs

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

### Toasts and tooltips

- **Toasts** use the inverse colours, `rounded-2xl`, `shadow-float`,
  `text-ui`. A success leads with a check on an `on-inverse` disc, an error
  with an alert icon, an info toast with nothing. One action at most
  (usually "Angre", `font-medium`), plus close. They stack with the newest
  in front and fan out on hover. Bottom centre on desktop, top on phones;
  swipe away.
- Feedback a control's own label can give stays there instead of a toast
  ("Kopier lenke" turns to "Lenke kopiert").
- **Tooltips** (`data-tooltip`, `TooltipLayer`) name icon-only controls and
  explain compact stats. Inverse colours, `rounded-md`, `text-xs` medium,
  `animate-tooltip-in` (90ms). They show after 200ms; explanatory ones
  (`data-tooltip-delay="long"`: a clipped card title, a stat) after 600ms;
  moving to another tooltipped control within 500ms skips the delay.
- Every icon-only control's tooltip is the same text as its `aria-label`,
  ✕ included.
- Tooltips are desktop only. Anything a phone can't hover says what it is
  in words instead, except a count beside an icon that names itself
  (comments, updates, votes): its accessible name says it.

## Typography

IBM Plex Sans throughout (`font-sans`), Geist Mono for code and coordinates.
`antialiased`. Numbers that line up or change in place are `tabular-nums`.

### Roles

Headings use a role class that sets size, leading, tracking and weight at
once. Never build a heading from `text-* font-semibold`.

| Role            | Size / leading | Tracking | Weight | For                                    |
| --------------- | -------------- | -------- | ------ | -------------------------------------- |
| `text-display`  | 26px / 1.16    | −0.02em  | 600    | A page's or panel's title: a project, Lagret, Forslag, Innstillinger (`panelTitle`; 24px on phones) |
| `text-title`    | 20px / 1.3     | −0.015em | 600    | A dialog's title, a profile's name     |
| `text-heading`  | 18px / 1.35    | −0.01em  | 600    | A section or entry inside a page; a drawer's title |
| `text-item`     | 16px / 1.35    | −0.005em | 600    | A row's or card's title; a compact bar's question; an entry's title on phones |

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
  and placeholders `muted`. The accent is for links, unread marks and the
  primary action, not for emphasis in text.

## Colour

All colours are tokens and all have dark values; never use raw hex or
Tailwind's palette (`text-white` only on photos, over `scrim`).

| Token                      | Use                                            |
| -------------------------- | ---------------------------------------------- |
| `canvas`                   | Page behind everything; browser chrome         |
| `surface`                  | Panels, sheets, cards, menus, dialogs          |
| `surface-subtle`           | Quiet inset boxes; trigger hover               |
| `surface-muted`            | Row and menu hover/press wash; disabled fields |
| `ink` / `ink-soft` / `muted` | Titles / reading text / metadata             |
| `accent` / `-strong` / `-soft` | Primary action, links, unread; its hover; its tint |
| `danger` / `-strong` / `-soft` | Destructive actions; their hover; their tint |
| `brand` / `-strong` / `on-brand`, `brand-*` | The logo (`BrandMark`, with the mark's own `brand-*`) and the "Logg inn" pill only |
| `warning`                  | Caution text                                   |
| `border` / `border-strong` | Hairlines and dividers / outlined controls and fields |
| `focus`                    | Keyboard focus ring                            |
| `inverse` / `on-inverse`   | Tooltips and toasts                            |
| `scrim`                    | Behind modals, over photos (never lightens)    |
| `status-*` / `status-*-ink` | Project status: fills and dots / text      |
| `avatar-*`                 | Avatar backgrounds and initials                |
| `diff-*`                   | Suggestion diffs                               |

Status colours are mirrored in `statuses` (`lib/data.ts`) for Leaflet;
change both together. Use `statusTone` for status dots, fills and badges.

On the map a project's area fills in its status colour. A
Byutviklingsområde, a whole district such as Ensjøbyen, instead draws as a
boundary: a thin line in its status colour with a soft band inside it, no
fill and no dashes, beneath every other project so those inside it still
take the click. Anywhere inside the boundary hovers and opens it.

The transit layer is context, so it stays under the projects and takes no
accent: lines in their operators' colours over the base map's roads and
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
with a press, `rounded-xl` with the card's border and `shadow-popover`,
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

Dark mode: canvas and surface are pure black; borders do the lifting that
shadows do in light mode. Every new colour needs a dark value in the
`@variant dark` block.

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
- Examples: the place picker's rows, `ChoiceSelect`'s rows, the list's tabs
  (Prosjekter / Nytt), the project's tabs (Oppdateringer / Kommentarer) and
  the density switch (Kompakt / Utvidet).

### Controls

| Class                 | Look                                                    |
| --------------------- | ------------------------------------------------------- |
| `primaryButton`       | Filled accent, 44px, `rounded-xl`, `text-sm` medium. One per view. |
| `secondaryButton`     | Outlined `border-strong`, transparent                   |
| `dangerButton`        | Filled danger: the confirming step of a destructive action |
| `dangerOutlineButton` | Outlined danger: the first step, which asks before it acts |
| `textButton`          | Accent text, 44px, underlines on hover                  |
| `textLink`            | Inline link in text: faint underline that darkens       |
| `pillButton`          | Outlined pill, 36px, `text-ui`: a project's actions, beside filter pills |
| `iconButton`          | 44px, borderless, muted icon                            |
| `mapControls`         | The map's controls: a 44px-wide `rounded-xl` box, bordered, `shadow-control`, of square `mapControlButton`s (`rounded-lg`), groups split by `mapControlDivider` |
| `fieldControl`        | Text input: 44px, `rounded-xl`, `border-strong`         |
| `composer`            | The round comment box; its border carries focus         |

### Icons

Lucide, default stroke, on an even scale:

| Size | For                                                    |
| ---- | ------------------------------------------------------ |
| 12   | Inside small chips and status marks                    |
| 14   | Inline in metadata (place, stats), small text buttons  |
| 16   | Desktop menu rows, pills, buttons, tabs                |
| 18   | Desktop icon buttons, checks in drawers, field adornments |
| 20   | Phone icon buttons, drawer rows, header controls       |
| 24   | Empty states, illustrations                            |

A glyph inside a mark smaller than 16px (a checkbox's tick, a badge's
icon) is sized to fit its mark instead, and may take a heavier stroke to
read.

Icons in rows are `muted` and `shrink-0`; an icon takes the row's colour
only when the row is destructive (`danger`).

### Radii

| Radius                 | For                                        |
| ---------------------- | ------------------------------------------ |
| `rounded-sm` 4px       | Tiny marks: checkboxes, map labels         |
| `rounded-md` 6px       | Segments, tooltips, map hints              |
| `rounded-lg` 8px       | Rows, menu items, header and toolbar buttons, map controls' buttons |
| `rounded-xl` 12px      | Buttons, fields and choice triggers, icon buttons, the map's controls, menus, photos, cards' hover wash |
| `rounded-2xl` 16px     | Toasts                                     |
| `rounded-[20px]`       | The composer, concentric with its 32px round send |
| `rounded-dialog` 18px  | Dialogs, and the cards standing in for them on desktop |
| `rounded-sheet` 22px   | Every sheet and drawer from a phone's bottom edge |
| `rounded-panel` 24px   | Floating panels; standalone pages' card    |
| `rounded-full`         | Pills, chips, avatars, dots, badges, the composer's send |

### Elevation

Shadows share the ink-green shadow colour; pick by role, not by look:
`control` (map buttons), `overlay`, `popover` (menus), `float` (toasts,
floating bars), `bar` (bottom sheets, cast upward), `card`, `panel`,
`dialog`.

### Edges

Wherever content scrolls under something or runs on past an end, it passes
under a **progressive blur** (`EdgeBlur`), never a solid bar, a rule or a
plain fade. Headers stay readable over it; what's under them reads as
"there's more", softly.

- **Build**: the mobile photo post's bar, everywhere. Four stacked layers
  blurring 1, 2, 4 and 8px, masked to hold across 70, 50, 30 and 10% of
  what they cover and gone by 100, 85, 70 and 55%: the heaviest gone first,
  all gone by the far end (no hard line where text leaves the blur). Over
  them a wash of `surface` (lightening; darkening in the dark theme), 90% at
  the edge, about 75% just past halfway, out to nothing. Every ramp is
  eased, flat where it starts and stops thinning: a corner in a gradient
  reads as a band.
- **Under a header, not below it**: the blur starts at the header's top
  edge, strongest there, and thins out across the header and 32px
  (`edgeReach`) past it. A bottom edge is 48–64px tall.
- **Coming in**: by strength (`--edge-in`, 0–1), never by opacity, under
  which a blur blurs nothing. It follows the scroll: in full once the reach
  has scrolled under the edge, gone (not drawn) at the end it marks.
- **Floating headers** (`useFloatingHeader`, `floatingHeader`): the header
  stays in the flow and gives its height back below it; its scroller
  (`underHeader`) starts its content below the header and lands whatever is
  scrolled to below it too. A page rendered on the server stands exactly
  where it will.
- **What stands over it**: as the scroll brings images under a header's
  blur, its icon buttons go from `muted` to `ink`, as its title, and an
  avatar takes on a `shadow-control`, so neither sinks into the wash. In
  step with the scroll, not over time: none at the top, in full once the
  first image reaches the header's bottom (`setOverBlur`, `--over-blur`;
  `overBlurInk`, which `iconButton` has built in). A hover still inks at
  once.
- **Scrollbars** stay clear of it: it stops short of a `scrollbar-thin`
  gutter (`--scrollbar-thin`), so the scrollbar runs whole and unblurred
  beside it. Where scrollbars overlay (no gutter, as in Firefox and Zen), it
  stops 8px short of the edge with a fine pointer anyway; on touch it runs
  to the edge.
- **Rounding**: nothing that holds a blur may clip round (`overflow-hidden`
  with a radius, or `clip-path`): Chrome then drops its masks or its blur.
  Round the blur itself (`corners`) and clip the scroller beside it.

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
- **List rows and cards** (projects, Nytt, suggestions, a profile's
  comments): the borderless buttons' `ink/[0.05]` wash, `surface-muted/65`
  in dark mode, bleeding 12px past the text (8px on phones), so the text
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

- **Single choice** (sort, layer): a radio at the row's end, ring always
  shown, filled when chosen; the chosen row in `font-medium`.
- **Multiple choice** (status): a checkbox (`Checkbox`, beside `Radio` in
  `choice-mark.tsx`) at the row's end, always shown: an empty `rounded-sm`
  box in `border-strong` unchosen, filled accent with a check chosen;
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
  drawers alike. Never a check.
- **A state an action toggles** (saving): in menus and sheets the label
  says what pressing does next ("Lagre", "Fjern fra lagrede"); no mark. On a
  card, the save toggle may name its state ("Lagret", accent, icon filled),
  its tooltip saying what pressing does.
- **Settings rows** (Innstillinger): a list row's wash and bleed, 44px
  (48px on phones), a muted icon, the label in `text-body` with an optional
  `text-xs muted` line under it, then a radio or switch at the end, as
  above. Groups are named in `text-item`.
- **The view switch** (list view): on desktop a pair of 36px icon buttons
  (Kompakt / Utvidet) after the sort, a hairline rule between; the chosen
  one washed `ink/[0.08]`, its icon in `ink`. On phones, a `ChoiceSelect`
  in the count row.
- **Tabs**: `text-sm font-medium muted`; the current one in `ink` with a
  2px `ink` underline on the tab bar's hairline.
- **Icon toggles** (save, vote up): the icon in `accent` when pressed;
  vote down in `danger`.
- **A set filter**: its pill gets a firmer border and medium weight.
- **A set control**: an icon button whose filter, search or map overlay is
  set carries an 8px accent dot at its corner, cut out of the surface by a
  ring.
- **Unread**: a 6px accent dot, with a count in accent ("• 2 nye").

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

| What                          | Duration | Easing              |
| ----------------------------- | -------- | ------------------- |
| Colour, border, wash changes (not hover) | 150ms | default |
| Menu enter                    | 140ms    | ease-out            |
| Tooltip enter                 | 90ms     | ease-out            |
| Dialog enter, content fade    | 180ms    | ease-out            |
| Narrow/wide fold              | 220ms    | `ease-out-soft`     |
| Choice group opening          | 250ms    | `ease-out-soft`     |
| Panel slide, drawer enter     | 320ms    | `ease-out-soft`     |
| Sheet between heights         | 450ms    | Base UI's drawer    |
| Page push back / return       | 500 / 520ms | `--push-ease` / `ease-out-soft` |
| Theme cross-fade              | 360ms    | `ease-out-soft`     |
| Account view, dock stage (`preview-in`): fade, 7px rise | 180ms | ease-out |
| Toast stack: transform / opacity | 420 / 260ms | `ease-out-soft` / default |
| Lightbox fade; a drawer's scrim | 160ms; 200ms | default        |
| Photo-led header's discs and grip giving way to the bar | 240ms | `ease-out-soft` |
| A linked comment's highlight fading out | 2.4s | default        |
| The logo's rail and road, while hovered | loops | (still with reduced motion) |

- Hover tints change at once, on buttons, rows and menus alike: a wash
  that eases lags behind the pointer.
- Reduced motion: no slides, scales or translations; opacity fades only.
  Every transition has `motion-reduce:transition-none` or a reduced-motion
  branch.
- Don't scale pages of text; it shimmers. Fade them.

## Components

- **Count row**: the list's count ("N synlige prosjekter · P i sted"), the
  reset link and the sort at its end (`sortChoice`: muted, borderless,
  chevron on the content edge). The same row heads comments and Lagret.
- **List rows** (compact): a `text-xs muted` place line, the `text-item`
  title (up to three lines, two in a narrow sidebar), then status and
  stats; no photo, so the default list loads no images. **Cards**
  (expanded) add a two-line `text-sm ink-soft` excerpt, photos and the
  comment, update and save actions. A photo that hasn't loaded shows a
  muted spinner in its frame, faded in after 300ms so a quick load shows
  none (white in the lightbox). No thumbnails anywhere: photos come only
  at gallery widths. Hovering a row or card, or focusing it
  from the keyboard, highlights its project on the map.
- **Nytt**: no count row; one row per project, at what last happened on
  it. "Siden sist" (projects opened before with unread news) comes first,
  then "I dag", "I går", "Siste uke", "Siste måned", "Tidligere", each under
  the list's centred group heading (as "Ikke synlige på kartet"). A row
  has the project's name and time in `text-xs muted` on top; an update or
  a new project its icon and its title on up to two lines, no photo;
  comments the writer's avatar (20px) by name and time. Every row presses to the
  dividers; grouped comments each press on their own. Opening the tab
  clears its unread dot, which comes back only with news newer than the
  last visit.
- **Project page**: "Les mer" / "Vis mindre" (and phones' "Skjul
  kommentarer") stick to the bottom while their spot is below, as a
  floating pill (`bg-surface`, `border`, `shadow-float`). The update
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
- **Account menu**: its first row is split, "Din profil" with an
  Innstillinger icon button beside it.
- **Innstillinger**: the Visning tab holds theme, list view and the map
  legend ("Tegnforklaring"). Deleting the account asks in place, in a
  `danger-soft` box, for the username to be typed before "Slett konto
  permanent" acts.
- **Standalone pages** (/logg-inn, /konto, /personvern; `AuthShell`): a
  centred card (`rounded-panel`, `shadow-card`) on `canvas`, under the logo
  and name as the header sets them.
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
    edges (`max-w-xl`, `rounded-2xl`, `shadow-float`), the page blurring
    out under it (a bottom `EdgeBlur`). Status on the left, actions on the right, the primary last.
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
- **Empty states** (`EmptyState`): centred, a `text-body font-medium`
  title, a `text-ui muted` line, then text-link actions.
- **Badges**: count badges are 18px accent pills, `text-2xs` semibold,
  "99+" past 99. Status badges use `statusTone.badge`.
- **Avatars**: initials on an `avatar-*` tone, `rounded-full`.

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
