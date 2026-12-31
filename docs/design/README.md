# Planfri design

How Planfri looks and behaves, as rules to follow. The tokens live in
`app/globals.css` (`@theme`), the shared control classes in `app/lib/ui.ts`.
Use those before writing new classes; a value that isn't here or there is a
deviation and needs a reason.

Join classes with `cx` (`app/lib/cn.ts`), which only joins them: there is
no tailwind-merge. Two classes that set the same property never override
one another by their order, since Tailwind orders its rules by property,
not as they are written. So pick one per case (`active ? "text-ink" :
"text-muted"`), and where a shared class needs another size or look, build
on its parts (`button(tone, size)` with `primaryTone` or `secondaryTone`
and `controlSize`; `iconFrame` + `iconHover` + `iconSize`; `fieldFrame` +
`fieldTone` + `fieldSize`; `menuPopupFrame`; `sortChoiceFrame`) rather
than adding a class against it. A component's `className` adds to its own
classes; one whose callers vary a property takes that as a prop or as a
default `className` they replace (`ProfileAvatar`'s size, `Dialog`'s
width).

The interface is in Norwegian Bokmål, calm and quiet: a green-tinted neutral
palette, one accent, few borders, no decoration. The map is the page; every
list, project and menu sits over or beside it.

## Index

Read this file for every change to the interface: the principles, the
breakpoints, type, colour, sizing, every control's states and the
wording. Then read the file for the part you work on:

- [desktop.md](desktop.md): the desktop explorer: the sidebar over the map, its bar, quick filters, search results, foot, panels and their headers.
- [phones.md](phones.md): the phone explorer: the map, the list's sheet and head, the dock over its foot, the search, gutters and safe areas.
- [overlays.md](overlays.md): which overlay to use, phone sheets and drawers, desktop menus (the map's context menu too), dialogs, toasts and tooltips, the filter sheet and popover.
- [entries.md](entries.md): entries beside the map (developers, plans, places, categories, the lists, Tall), Lesemodus, an entry's panel and the projects' timelines.
- [map.md](map.md): what the map draws: projects by status and kind, the base map (its land, roads and names), the transit layer, its bar, vehicles and station and line panels.
- [lists.md](lists.md): the count row, list rows and cards, a programme in the list.
- [project.md](project.md): a project's page: its plate, phase timeline, galleries, "Les mer" and the photo viewer.
- [editor.md](editor.md): editing or adding a project: fields, the rail, the dock, drawing, "Nå" and the timeline's steps.
- [account.md](account.md): the account menu, Innstillinger, a profile, and the standalone pages (/logg-inn, /konto, /personvern, /apne-data).
- [review.md](review.md): Forslag and Ettersyn, the moderators' queue.
- [edges.md](edges.md): anything that scrolls or floats over content: progressive blurs, floating headers, scrollbars.
- [motion.md](motion.md): anything that animates: durations, easings, reduced motion.

## Principles

- **Quiet by default, firm when it matters.** Metadata is muted, reading text
  soft, titles full ink. Chosen, set or unread things get weight or the
  accent; nothing else does.
- **Shown before told.** What a colour, a count or an order can show takes
  no sentence: how projects stand is a bar in the statuses' colours, what's
  missing is a chip that puts it on, a choice is there without a drawer to
  open first. A title that says it has no line under it; a field that isn't
  required doesn't say so; what goes with a value (its source) comes with it.
- **One way per job.** A kind of overlay, row, button or state looks and
  moves the same wherever it appears. Reach for the shared component
  (`BottomSheet`, `ActionSheet`, `Dialog`, `ChoiceSelect`, `PanelHeader`,
  `EmptyState`) instead of a local copy.
- **Pointer and touch are different devices.** Hover is for a fine pointer
  only; touch gets a press wash instead. Phones get sheets, desktop gets
  anchored menus and dialogs.
- **Nothing jumps.** Things that change size fold, things that appear fade or
  slide, and a scrollbar appearing never shifts layout (`scroller` keeps its
  gutter). With reduced motion, only opacity changes.
- **Content runs under its edges.** Headers have no surface or rule of
  their own: what scrolls passes under a progressive blur instead
  (`EdgeBlur`), and where more runs on past an end, it blurs out there
  rather than fading or stopping at a line. See [Edges](edges.md).
- **No dead strips.** Hit areas reach across the gaps between neighbouring
  rows and controls (`before:`/`after:` reaches), so a press between two rows
  lands on one of them. See [Gaps between targets](#gaps-between-targets).

## Breakpoints

| Name   | Width          | Use                                                   |
| ------ | -------------- | ----------------------------------------------------- |
| `xs`   | < 370px        | Very small phones: drop secondary icons and labels    |
| `sm`   | < 640px        | Dialog goes edge to edge; button rows stack           |
| `md`   | < 768px        | **The phone layout.** `max-md:`; `explorer.tsx` matches it in JS |
| `xl`   | < 1200px       | Desktop sidebar room                                  |
| `narrow:` | sidebar < 450px | Desktop sidebar's narrow mode (a container query) |

Style mobile with `max-md:`. Only use `max-sm:` for things that depend on
the screen being truly small (dialogs, button stacking).

## Typography

IBM Plex Sans throughout (`font-sans`), Geist Mono (`font-mono`) for code,
coordinates and raw input only. `antialiased`. Numbers that line up or
change in place (figures, counts, years, budgets) are `tabular-nums`, in
sans.

### Roles

Headings use a role class that sets size, leading, tracking and weight at
once. Never build a heading from `text-* font-semibold`.

| Role            | Size / leading | Tracking | Weight | For                                    |
| --------------- | -------------- | -------- | ------ | -------------------------------------- |
| `text-display`  | 26px / 1.16    | −0.02em  | 600    | A page's or panel's title: a project, an entry, Lagret, Forslag, Innstillinger (`panelTitle`; 24px on phones) |
| `text-title`    | 20px / 1.3     | −0.015em | 600    | A dialog's title, a profile's name     |
| `text-heading`  | 18px / 1.35    | −0.01em  | 600    | A section or entry inside a page; a drawer's title |
| `text-item`     | 16px / 1.35    | −0.005em | 600    | A row's or card's title; a compact bar's question; an entry's title on phones |

A desktop menu or popover may name itself in a first line set
`text-body font-semibold`: a label, not a heading.

Titles that can wrap use `wrapTitle` with `text-balance` or `text-pretty`,
and a line clamp where room is fixed, with `clampRoom` so the clamp doesn't
cut a capital Å's ring above the first line.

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
- Tabs, the sort and the count are words in sentence case, as written;
  nothing in the interface is set in capitals.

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
| `accent` / `-strong` / `-soft` | Primary action, links, unread; its hover; its tint (notes, the profile card's cover) |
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
| `street-*`                 | A street's ground and what's on it: cross-sections and planned streets (mirrored in `lib/street-look.ts`); today's streets on the map are quieter (`street-palette.ts`) |

Status colours are mirrored in `statuses` (`lib/data.ts`) for the map,
which draws with them and can't read CSS variables; change both together. Use `statusTone` for status dots (`mark`,
`statusMarkSized`), a timeline's bars (`bar`, `barFill`), fills and
badges. A status named in text leads with its dot.

Dark mode: canvas and surface are pure black; borders do the lifting that
shadows do in light mode. Every new colour needs a dark value in the
`@variant dark` block.

**Choosing the theme**: "Mørk modus" in the settings menu at the end of
the sidebar's foot (the drawer from the dock's ⚙ on phones), signed in or
out, and under Visning in Innstillinger.

## Sizing and spacing

### Hit targets

- **44px** minimum for any control on its own (`min-h-11`, `size-11`).
- **48px** for rows in phone drawers (`min-h-12`).
- **36px** for desktop menu rows and pills (`min-h-9`, `h-9`), rising to
  44px on a coarse pointer (`pointer-coarse:min-h-11`).
- Smaller visible controls (32px composer buttons, 28px chips) get a reach
  (`after:` inset) or a `pointer-coarse:` size so the target is still 44px.
  A name or a link on a line of its own takes `touchReach` (`loneTextLink`),
  which is there on touch alone.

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
- A run ends at its group: a heading between two groups ("Byer" in "Sted")
  is no target, and the pointer on it hovers nothing.
- Don't widen the target with padding when that would move what's drawn on
  it: a tab's underline, a row's wash, a chip's border.
- The reach is part of the element, so `hover:`, `active:` and the tooltip
  follow it with no extra code. Focus outlines stay on the element.
- Examples: the place picker's rows, `ChoiceSelect`'s rows, the project's
  tabs (Oppdateringer / Kommentarer) and the density switch (Kompakt /
  Utvidet).

### Controls

| Class                 | Look                                                    |
| --------------------- | ------------------------------------------------------- |
| `primaryButton`       | Filled accent, 44px, `rounded-xl`, `text-sm` medium. One per view. |
| `secondaryButton`     | Outlined `border-strong`, transparent                   |
| `dangerButton`        | Filled danger: the confirming step of a destructive action |
| `dangerOutlineTone`   | Outlined danger (`button(dangerOutlineTone, size)`): the first step, which asks before it acts |
| `textButton`          | Accent text, 44px, underlines on hover                  |
| `textLink`            | Inline link in text: faint underline that darkens       |
| `pillButton`          | Outlined pill, 36px, `text-ui`: a project's actions, beside filter pills |
| `keptButton`          | `pillButton` for something kept on or off (Lagre, Følg Oslo): on, its icon in the accent, a bookmark filled, and its label says so ("Lagret", "Følger Oslo"), its tooltip what pressing does |
| `answerPill`          | `pillButton` on the paper, for a choice in a box on a wash (the question's "Ja") |
| `keyHint`             | The keys that do what a control does, at its end ("Ctrl K"); for a fine pointer alone |
| `iconButton`          | 44px, borderless, muted icon                            |
| `tileCell`, `cellWash`, `tileButton` | A control in a tile or the sidebar's bar and foot: its hit area its cell, a 36px `rounded-lg` wash under the pointer |
| `dockButton`, `dockFieldFrame`, `dockWord` | The phones' dock over the list's foot: 44px targets, 36px round washes, a filled 40px field |
| `segmentedOption`     | Two or three options side by side (Prosjekt / Program): the chosen one a raised pill in a `surface-muted` track (`segmentedFrame`); `SegmentedChoice` is the whole control, with the arrows' stepping |
| `mapControls`         | The map's controls: a 44px-wide `rounded-xl` box, bordered, `shadow-control`, of square `mapControlButton`s (`rounded-lg`), groups split by `mapControlDivider` |
| `mapTile` | A card over the map (`rounded-[14px]`, `shadow-control`) |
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
| `rounded-lg` 8px       | Rows, menu items, header, toolbar and tile buttons' washes, map controls' buttons |
| `rounded-xl` 12px      | Buttons, fields and choice triggers, icon buttons, the map's controls and legend, menus, photos, notes, cards' hover wash |
| `rounded-[14px]`       | Cards over the map (`mapTile`): the sidebar's foot, the corner card; standalone pages' back card |
| `rounded-2xl` 16px     | Toasts                                     |
| `rounded-[18px]`       | The sidebar's sheet and its panels, floating over the map |
| `rounded-[20px]`       | The composer, concentric with its 32px round send |
| `rounded-dialog` 18px  | Dialogs, and the cards standing in for them on desktop |
| `rounded-sheet` 28px   | Every sheet and drawer from a phone's bottom edge, concentric with the dock's 40px pills 8px in from it |
| `rounded-[22px]`       | A mode's bar over a phone's map (`phoneBar`), whose contents are `rounded-full` |
| `rounded-panel` 24px   | Standalone pages' card                     |
| `rounded-full`         | Pills, chips, avatars, dots, badges, the composer's send |

### Elevation

Shadows share the ink-green shadow colour; pick by role, not by look:
`control` (map buttons, cards over the map), `overlay`, `popover` (menus),
`float` (toasts, floating bars), `bar` (bottom sheets, cast upward),
`card`, `panel` (the sidebar, a project's sheet), `dialog`.

## States

### Hover (fine pointer only)

`hover:` already means "hover with a mouse or trackpad" (see the custom
variant); never use `@media (hover)` by hand.

- **Menu items, outlined buttons**: wash to `bg-surface-muted`.
- **Borderless buttons** (icon buttons, the place, the sort, the search and
  filter buttons, a tile's cells): wash to `bg-ink/[0.05]` (translucent, so
  it works on any surface), text or icon from `muted` to `ink`. The place
  and sort tint at once. An icon alone washes in a 36px `rounded-lg`
  square (`cellWash`, `tileButton`, `iconChoiceCell`), never a circle: round
  is for pills, chips and avatars.
- **Text controls** (tabs, stats): `muted` → `ink`, no wash.
- **Links**: underline darkens (`textLink`) or appears (`textButton`).
- **Filled buttons**: to their `-strong` colour.
- **Destructive outlined**: to `danger-soft` with a firmer border.
- **List rows and cards** (projects, suggestions, a place's rows, a
  profile's comments): the borderless buttons' `ink/[0.05]` wash,
  `surface-muted/65` in dark mode, bleeding 12px past the text (8px on
  phones), so the text edge never moves. A touch shows the same wash while
  pressed (`pointer-coarse:active:`).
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
  shown, filled when chosen; the chosen row in `font-medium`. A menu that
  goes somewhere (the place) has no radios: where one is shows in `ink`
  and `font-medium`, nothing at the row's end (`ChoiceSelect`'s
  `current`).
- **Multiple choice** (a project's categories): a checkbox (`Checkbox`, beside `Radio` in
  `choice-mark.tsx`) at the row's end, always shown: an empty `rounded-sm`
  box in `border-strong` unchosen, filled accent with a check chosen;
  chosen rows in `font-medium`.
- **The status filter** (`StatusFilter`): a chip each, "Alle" first, a
  status's led by its dot, so the filter is the map's key too; chosen as a
  category's chips are (`FilterChip`), pressed by the quick filters' rule.
- **The category filter** (`CategoryFilter`): each main is a row,
  muted (its icon faded) while another main is chosen and ink again under
  the pointer,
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
- **The quick filters** (`StatusKey`, "Hurtigfiltre"): Alle, picked while
  nothing is filtered (every status shown, no category, from a chip or
  Filtre), a press on it undoing both;
  Under bygging ("Bygges" on the chip, read out in full), the key to that
  status's dot too, then Samferdsel and Byutvikling. A chip each, its mark
  (a status's dot, a category's 12px icon) and name, 28px tall, round,
  outlined in `border-strong`. A status's press follows the status
  filter's rule: with all shown, a press shows that one alone; with one
  alone, a press on it shows all again; otherwise it adds or takes away
  its status, never leaving none. A category's press adds or takes away
  that main category (all of it), as the filter's own row does. Picked, a
  chip is set as a chosen chip is (`ink` border, `ink/[0.08]`,
  `font-medium`), its width kept as it was (`SteadyLabel` reserves the
  medium weight's), so nothing beside it moves; a status left out goes
  muted with its dot faded. The other statuses, and every other
  category, are in Filtre. One row, 4px apart, which scrolls sideways out
  to the sheet's edges where they don't fit, the wheel's turn too, fading
  out on a side with more past it and not at an end it has reached. On
  phones the chips are 32px tall, starting on the gutter. No tooltips.
- **On/off settings** (dark mode, moderator mode, map overlays, hiding
  projects): a switch (`SwitchTrack`) at the row's end, in menus and
  drawers alike. Never a check.
- **A state an action toggles** (saving): in menus and sheets the label
  says what pressing does next ("Lagre", "Fjern fra lagrede"); no mark. A
  `keptButton`, and a card's save toggle, name the state ("Lagret", accent, icon filled),
  its tooltip saying what pressing does.
- **Settings rows** (Innstillinger): one setting per row, 48px, its name
  in `text-body`, its control at the end: a segmented control (`segmentedFrame`,
  `segmentedOption`, an icon in each) for two or three choices, a switch
  for on/off (the whole row the switch, a list row's wash and bleed), or a
  small button (`smallControlSize`) for an action. No leading icons. Groups
  are named quietly in `text-ui font-medium muted`.
- **The view switch** (list view): on desktop in Innstillinger's menu, a
  group of its own first in it, named "Prosjektlisten", Kompakt and Utvidet as
  rows with their icons and a radio at the end, the chosen one in
  `font-medium`; the menu stays open as one is chosen, so the two can be
  compared. On phones, in the drawer from the dock's ⚙.
- **Tabs** (`tabLabel`): `text-sm font-medium muted`; the current one in
  `ink` with a 2px `ink` underline on the tab bar's hairline.
- **Icon toggles** (save, vote up): the icon in `accent` when pressed;
  vote down in `danger`.
- **A set filter**: its pill gets a firmer border and medium weight.
- **A set control**: an icon button whose filter, sort, search or map
  overlay is set (not at its default) carries an 8px accent dot at its
  corner, cut out of the surface by a ring, and its icon goes from `muted`
  to `ink` (`data-active`: `tileCell`, `washChoice`, `iconChoiceCell`); so does the bell
  while alerts are new. The dot and the ink come together.
- **The map's modes** (Tidsreise, which brings up the time rail,
  Kollektivtransport, which brings the network forward, a moderator's Nye
  veier og baner): a button each at the top of the map's controls, one at a
  time, washed with its dot while on. Over them, close in,
  "Planlagte gater", the same but no mode: on or off beside any.
- **"Nær meg"**: the location arrow (`Navigation`) over the map's zoom
  buttons, on touch in their place; a phone's search offers it too. Pressed,
  it frames the map round where one is, pulsing while that's being found.
  While the map stands there the arrow is filled, in the accent, and a press
  goes closer in, then out again; moved away, it's an outline. No dot or
  wash: it's where the map is, not a mode.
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
- Locked for guests (`data-locked`): the control still shows, muted, with
  the not-allowed cursor (`lockedCursor`, `menuItemLocked`) and no login
  icon; using it asks them to log in rather than doing nothing, and a menu
  it sits in stays open.

### Loading and busy

- **Loading**: a `LoaderCircle` at 18px, `muted`, spinning (with reduced
  motion too), beside a `text-sm muted` line ending " …" ("Henter profilen
  …"); centred when it stands for a whole page.
- **The map** while it loads: a pulsing building icon over `surface-muted`,
  with "Laster kartet …". Where the browser can't draw it (no WebGL), an
  empty state in its place says so ("Kartet kan ikke vises her") and what to
  try; the list and the rest go on.
- **A busy button** keeps its place and says what's happening ("Sletter …",
  "Logger ut …").

## Components

- **Notes** (the list's welcome, `WelcomeRow`): a quiet `rounded-xl` box on
  `accent-soft`, as wide as a row's wash, its ✕ at the top right. The
  welcome is one line and the key to the map's colours, a dot and a name
  for each status.
- **Adding what's missing** (`addChip`): a dashed chip, a plus and its name
  ("+ Budsjett", "+ Ferdig"), that opens or puts on just that.
- **Empty states** (`EmptyState`): centred, a `text-body font-medium`
  title, then text-link actions; a `text-ui muted` line between only where
  it says what to do.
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
