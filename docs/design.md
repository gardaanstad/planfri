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
  slide, and a scrollbar appearing never shifts layout (`scroller` keeps its
  gutter). With reduced motion, only opacity changes.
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

### Entries beside the map

There are no pages to read apart from the map. A developer, a plan, a
place or a category, the lists of places, categories, developers and
plans, and Tall are **entries** (`lib/entries.ts`): each a panel in the
sidebar on desktop, a drawer on phones (`EntryPanel`), at its own address
(`/utvikler/<navn>`, `/plan/<navn>`, `/sted/<navn>`, `/kategori/<navn>`,
`/steder`, `/kategorier`, `/utviklere`, `/planer`, `/tall`), which the
server renders with the panel open for search engines and link previews.
One opens from the search (its own rows under "Utviklere", "Planer",
"Kategorier" and "Oversikter"; a place with projects opens its entry as
the map goes there; with nothing typed, "Sist åpnet", on desktop "Flest
prosjekter", and the lists), from the list's foot ("Utforsk: Steder ·
Kategorier · …"), the welcome, and any link to it: a project's place,
category, developer and plans, an entry's shares and foot. An entry on
top has Søk in its header ("/" too): the search on a sheet of its own
over the panels, back to the entry by its arrow or Escape, a pick
opening in the entry's place. Back to an entry brings its scroll and
order back; opened, focus goes to its heading. The panel paints first
and the map follows (its marks a deferred value, its fit after the
frame). Over the project it was opened from, it comes back to that project
as it closes; a project opened from it lies over it, and closing that
comes back to the entry. While a developer's, plan's, place's or
category's entry is open, the map shows its projects alone, framed (a
place: the place), and goes back to where it was as it closes, but stays
on a place one leaves for the list. Its panel, its projects first in
weight: the title (`panelTitle`) after its mark (a developer's initials
or logo, a category's icon); one muted paragraph of what it is and what
holds it (a city's county, a subcategory's main), dots between, and how
many projects stand where (`projectsSummary`); its figures
(`FigurePlate`: two side by side, of three the first across both): what
they cost, a median change only where three or more have moved, fewer
said in words in a cell of their own ("Endringer: Budsjett +50 % for 1
av 2"); how its projects share out, quietly (`EntrySections`: columns as
the index's, a small muted heading, five names with their counts, then
"Vis alle 13", each a link to its entry; a main category by its
subcategories, a subcategory by what else its projects are, "Også i",
neither listing itself); its projects with their timelines
(`ProjectTimelines`), their heading, sort and axis staying at the top as
they scroll; and a quiet foot linking the lists.

**Lesemodus** (`reading-mode.tsx`) is the quicker, lighter way through
them, never the default: switched on from an entry's or project's header
(`BookOpen`), the account's card or the settings, it's a plain page. One
bar across the top (`data-reading-nav`, under a hairline): the mark and
name, the search (its results over whatever is open), then "Vis kartet",
Lagret, Varsler, the settings and the account; no card under the sheet,
no blurs (headers on the surface), no shadows or rounded sheet. Under it
the list or the open panel, in a column down the window, 48rem wide,
every line's text and marks on its edges, washes reaching past them: the
logo and the account's name, the heading and the first chip, the place's
and the sort's chevrons, the axis, the cards (`data-reading`,
globals.css); the map
is put away and comes back framed on what's open. It is instant: no
panel pops in or out, no sheet slides, nothing fades or eases
(`data-instant`, and `reducedMotion()` says so, `lib/media.ts`), the
panels' code loads as the page has. The same addresses, panels and
history. A panel is closed by going back: an arrow before its title in
place of the ✕. A header gets a hairline under it once anything has
passed under it (`data-scrolled`, there being no blur to say so). An
entry has its trail over its lead ("Oversikt › Steder › Akershus"). The list is the projects' rows with timelines
(`ProjectTimelines`; its heading, filters, chips and axis staying at the
top) under an index (`WikiIndex`): the places,
categories, developers and plans with most projects, a column each of
names with their counts at the end (three on a narrow page), the list of
them all under each, Tall on a line below; "Sted" filters the list. Rows
fold onto one line and figures sit three across where the column has
room (container queries, `@2xl`). The choice holds in the browser (a
cookie), so the server renders it so and the map isn't loaded until
asked for. On phones, the search's bar stays over everything, with "Vis
kartet" (`Map`) in it, and the panels are flat pages under it: no grip,
no rounded top. Logging in,
`/konto`, Personvern and Åpne data stay on a card (`AuthShell`).

### Desktop

- The **sidebar** (results list) floats over the **map**, which runs on
  under it at the window's full size: a floating panel
  (`rounded-[18px]`, `border`, `shadow-panel`, cast by the lowest layer
  showing alone, so panels stacked on it never darken it twice or shade
  the account's card), 18px in from the window's
  top, left and bottom as the map's controls are (`sidebarInset`). The
  account's **foot** is a card of its own under it (`mapTile`), 8px below.
- The map frames, lists and names what the sidebar leaves in sight
  (`leftInset`), collapsed too, so nothing shifts as it comes back. The
  map's scale, at its bottom left, stands past the sidebar (`--map-start`).
  The page itself never scrolls (`overflow: hidden` on the root while the
  explorer shows), so a menu's scroll lock never reserves a scrollbar's
  gutter and narrows the map.
- Its **width** is resizable and remembered, `clamp(452px, 32vw, 480px)`
  until set, so never narrow by default. It's `--panel-width` on the
  sidebar itself (set on the page, it would restyle every shape on the map
  each frame of a resize), registered with `@property` as not inherited
  (inherited, each frame would restyle every row in the list); while it's
  dragged, rows out of sight skip their layout (`content-visibility: auto`
  under `data-resizing`, each keeping its last height). The 12px grab strip
  runs down the column's right edge, the foot included, just outside it,
  over the map, so it never covers the list's scrollbar. Below 450px it
  goes **narrow**: a long place gives way. Logg inn keeps
  its name at every width.
- The **bar** heads the sheet, 52px, floating over the list
  (`useFloatingHeader`): the toggle ("Skjul prosjektlisten"), the logo
  (32px, where the collapsed corner card has it), a hairline, the search
  across the free width, a hairline, then Filtre (Kategori and Status, in a
  popover) and the place ("Oslo"). Its controls are `tileCell`s, muted,
  inking under the pointer, each washing `ink/[0.05]` in a 36px
  `rounded-lg` square (`cellWash`). Filtre is an icon alone, named by its
  tooltip, at every width.
- **The quick filters** (`StatusKey`) are the list's first line, right
  under the bar and scrolling away with the rows, out to the sheet's edges
  as the bar is, the first chip in line with the toggle's icon, the sort
  ("Sorter prosjekter", `washChoice`: its icon, the order ("Aktuelt") and a
  chevron, as on phones, in the same 36px wash, its menu from its end, set
  while it isn't the default) right-aligned at the list's edge, the
  scrollbar's gutter past it. The scrollbar starts below the line.
  Where the chips don't fit, they scroll sideways (the wheel too) and fade
  out 16px short of the sort, no rule between; with room for all, no fade. The search is
  its own part of the bar: washed faintly under the pointer and a step more
  while typing. Escape empties it, then leaves it.
- **Search results** take the list's place under the bar as soon as
  something is typed (`SearchResults`): "Steder", the places "Sted" offers,
  each with its county and count, which go there as "Sted" does, then
  any town, village, district or municipality Kartverket's place names
  know (`api/steder`, `lib/far-places.ts`: "Jessheim", "By i
  Ullensaker"), which frame the map round it with no place filter; then
  "Prosjekter", best first, two lines each (the title, the query's words
  in it set bold; the place, then the status's dot and name), which open
  the project, and past eight, "Vis alle N treff". Nothing found offers
  "Foreslå prosjekt". Rows are the cards' wash, the arrows moving it and the map
  highlighting the project it's on; Enter takes the row it's on, or, on
  none (as at first), a place when it names one and no project, else
  shows every hit in the list and frames them on the map, which then
  shows only them. Tabbed into, the field shows nothing until a key (an
  arrow, or typing), so the list stays on the way through the page.
  Leaving the field (panning the map, Tab) leaves them
  open and searches nothing; ✕ empties the field and closes them (with
  nothing typed, "Lukk søk", there whenever they're open, as on phones:
  never only Escape), and Escape, out of the field, closes them, the
  search as it was. The search reads words in any order, ignores
  accents (Tromso, Alesund) and, when a word matches nothing, allows a
  typo (`lib/search.ts`; the list and "Last ned data" match the same way).
- The **foot** is 52px, its controls 8px in from its edges. At its start,
  the avatar and name, washed under the pointer in a 36px box rounded
  concentric with the card's corner (`rounded-md`, 14px less 8); it opens a card up from it previewing one's profile
  (a band of `accent-soft` as its cover, the avatar standing on its edge,
  the name, place, "Medlem siden …" and the start of the bio), then "Gå
  til profil" and "Logg ut". At its end, a moderator's shield ("Moderator", an accent dot while
  suggestions wait or projects need a look, held washed while Forslag
  shows), its menu up from it holding Moderatormodus, then, with it on,
  Ettersyn og forslag (the queue and Ettersyn in one panel, its count
  beside it) and Brukere (a panel of every registered user: when they joined
  and were last active, and what they've done; a row opens their profile); then Lagret, Varsler and Innstillinger,
  icons alone, each named by its tooltip. Lagret is held washed with
  its icon filled while it shows, a second press leaving it. Varsler puts
  an accent dot on the bell while there's something new and opens an inbox
  up from it (`AlertsPopover`, built as `FilterPopover` is): a row opens
  its project and closes it. The alerts are fetched as the pointer comes
  to the bell, so it opens at its full height. Innstillinger's menu holds,
  top to bottom, the list's view (see [the view
  switch](#selected-pressed-set)), Tegnforklaring, Mørk modus and
  Lesemodus, then, apart, the way to every setting. Signed out, the foot holds Logg inn,
  the logo's green pill, and Innstillinger's menu with the view and Mørk
  modus alone. Members have no page of their own suggestions: Forslag is
  the moderators' queue (`/forslag` opens the explorer for anyone else).
- The sidebar **collapses** with the toggle, leaving the map; collapsed,
  panels still open in the sheet's place. The foot goes with the list: the
  toggle that brings it back ("Vis prosjektlisten") and the logo, its
  wordmark beside it, stand on a card in the top-left corner (`mapTile`),
  exactly where the bar had them. The toggle is one button over both, under
  the pointer throughout; pressed again on the way, the sidebar turns back
  from where it got to.
- The list has **no tabs** (no Nytt) and **no count**: it shows the
  projects, the rows and the map saying how many (a screen reader hears
  it, from a status kept out of sight). It opens with the welcome note
  until that's closed, then the **quick filters** (`StatusKey`), then the
  rows. In Tidsreise, "N åpner i år" stands under the year's slider, a
  press listing only those.
- **Panels** (a project, a profile, Lagret, Forslag, Brukere, the editor) stack as
  layers over the list in the sidebar's place, each a floating panel; the
  foot below stays in sight. They come in where the sidebar
  is, as the sidebar turning to a new page: out of a blur (10px), from a
  touch smaller (97%) and faded, in 220ms (`animate-panel-in`, the
  `panel-pop` keyframes); closing, back into it in 110ms
  (`animatePanelOut`). The list stays
  mounted underneath, scroll position kept.
- Escape, Back and ✕ close the panel on top.
- A panel's own actions (save, suggest a change, share) sit in its ⋯ menu,
  beside ✕, so the title has the bar to itself. A panel whose only action
  is editing (a profile) shows a pencil button beside ✕ instead.
- **A project's header** is a panel's (`PanelHeader`'s build, in
  `project-post-header.tsx`): floating over its scroll, the title wrapping
  to three lines at most, then save (a bookmark; on phones, in the ⋯
  sheet instead), ⋯ and ✕,
  staying at the top as the title wraps.
- One's own profile edits in place in its panel: a "Rediger profil" view
  with back, wherever the profile was opened from.
- Every other panel's header floats over its scroll (`useFloatingHeader`);
  the list blurs out along its bottom while there is more. See
  [Edges](#edges).
- Drawing a project takes the **map area** beside the sidebar
  (`DrawSurfaceContext`), its tools in a small bar floating over the
  map's top.
- Content gutter inside panels and the list is **24px** each side
  (`px-gutter-scroll`, which accounts for the scrollbar).

### Phones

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
  reaching down to the keyboard and scrolling past it, scrolling putting
  the keyboard away. Empty, it offers Nær meg and the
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
- The map has no zoom buttons on touch, where two fingers zoom: only
  Kartlag shows. Its credits ride with the controls, folded behind ⓘ
  ("Kartkilder"); moving the map folds them again.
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
| Settings (Innstillinger)                  | Sheet, full height          | `Dialog`                         |
| Feedback after an action                  | Toast, top                  | Toast, bottom centre             |
| An icon-only control's name               | —                           | Tooltip (`data-tooltip`)         |

### Sheets: pages of arbitrary length (phones)

A sheet is a non-modal drawer that holds a page and rests at set heights.

- **Heights**: `middle` (58% of the screen, map above) and `full`, for
  pages that go with the map: the list, a project opened from the map, a
  profile, the account. A sheet that sits over the map may also **fold**
  down to its header (the list to its head at 72px, still floating 8px
  clear of the bottom, a project to its
  header alone) when the map is touched; a tap on a folded sheet
  unfolds it a step.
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
  Sheets keep their grips behind a modal drawer; the list at full height,
  which can go no higher, has none.
- **Header** (`PanelHeader`): back (if any), the title, the panel's actions,
  close. Its ink stands as far below the sheet's top edge as it is in from
  the sides: the title's capitals and the close glyph alike. It floats over
  the content, with no surface or border of its own; content scrolling
  under it blurs in behind it (see [Edges](#edges)), right up to the
  sheet's top edge, its blur rounded to the sheet's corners.
- A project with photos leads with them under the header, edge to edge,
  the sheet's corners rounding them.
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
  (a project's ⋯, a comment's ⋯). The account's drawer is headed by who
  one is instead (see [Components](#components)).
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
  is more (see [Edges](#edges)).
- **"Sted" leads with where the map is, zoomed in there**: zoomed in on the
  place the view names ("Norge" for none), past what framing it shows, that
  place leads the menu, above "Nær meg", in ink and medium weight
  (`aria-current`), and not again in its own spot. Its name follows a muted
  back arrow (`Undo2`, 16px, lined up with "Nær meg"'s mark), its tooltip "Vis hele …";
  choosing it frames all of the place again. With all of it in sight, the
  menu opens on "Nær meg" and the place is marked in its own spot.
- **"Sted" sorts its places under headings**: "Nær meg" and "Norge" first,
  under none; then "Byer" (the main cities, then the others with projects,
  A–Å) and "Fylker" (the counties with projects, A–Å), each heading muted in
  `text-xs` as the search's "Steder" is. On phones the drawer lays them two
  to a row (`ChoiceSelect`'s `sheetColumns`), the place leading it while
  zoomed in a row of its own, and may stand up to 85% of the screen, so on
  most phones every place shows at once, without scrolling.
- **A tip** for something only a gesture reveals sits atop the drawer's
  rows: one line in the list welcome's title style over
  `accent-soft`, its ✕ centred on it. It folds away once closed or once the gesture
  has been used, and doesn't come back.

### Desktop menus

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

- **Popup** (`menuPopup`): `rounded-xl border bg-surface p-1.5 text-ui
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
  ✕ included, but for a project's ✕, which stands beside its title.
- A control whose name shows beside its icon (a card's comments) has no
  tooltip while the name shows: the name carries
  `data-tooltip-label`, and a narrow layout hiding it brings the tooltip
  back. The status chips have none.
- Tooltips are desktop only. Anything a phone can't hover says what it is
  in words instead, except a count beside an icon that names itself
  (comments, updates, votes): its accessible name says it.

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

Status colours are mirrored in `statuses` (`lib/data.ts`) for the map,
which draws with them and can't read CSS variables; change both together. Use `statusTone` for status dots (`mark`,
`statusMarkSized`), a timeline's bars (`bar`, `barFill`), fills and
badges. A status named in text leads with its dot.

**Projects on the map**: a project's area fills in its status colour. Once
decided on, a line's shape says its kind and its colour the status, solid:
a road is a double line, the status colour either side of a core in the
base map's tone; a railway, metro or tramway a band of its colour with
short dashes in that tone down its middle; anything else a plain line,
3.5px (5px open). Each lies on a soft casing in the map's tone. A proposal
is a plain dashed line in its neutral grey whatever its kind. They stack by kind and
status: dots over lines over areas, and within each, Under bygging over
Planlegges over Ferdigstilt over Foreslått. Proposals lie beneath every
project decided on, lighter, and come up only when opened (a hovered one
stays where it is); others come up while hovered and go back after. The
logo and "Planfri hjem" go back to the whole of Norway (`showNorway`). The
legend (Tegnforklaring) names the statuses by their lines, then the kinds
(Vei, Bane), then the forms a project takes (Punkt, Område, Gruppe,
Byutviklingsområde) in a neutral grey, hairlines between.

A Byutviklingsområde, a whole district such as Ensjøbyen, instead draws as
a boundary: a thin line in its status colour with a soft band inside it,
no fill and no dashes, beneath every other project so those inside it
still take the click. Anywhere inside the boundary hovers and opens it.

The base map's main roads (`road-style.ts`) stand out from its streets in
warm greys, never a hue, which would read as a status: motorways and trunk
roads furthest from the land's tone, primary roads halfway, tunnels an
outline. Their numbers are on plates as on the road: white on green for
European roads and riksveier, black on white for fylkesveier, round ends
for a ring road.

The transit layer is context, so it stays under the projects and takes no
accent. While projects share the map the network steps back: its strands'
colours mixed toward the paper (not faded, which shows dots where strands
overlap), badges, stations and names a little lighter; lines brought out
and a station picked or hovered keep their full strength. Lines in their
operators' colours over the base map's roads and under its labels (trains
in one deep navy and trams in one blue, so lines sharing a way merge; the
metro keeps its lines apart), a white pill (dark in the dark theme) across
a station's strands, names in `ink` with a halo. A picked station is
marked with an `accent` halo in its pill's shape (both ends of a picked
stretch), one under the pointer with a thin ring in `ink`, and a line
brought out (a picked stretch's, or from a panel) leaves the rest at a
sixth of their strength. A corridor under the pointer is named in a
tooltip as a project's is: a badge and its route for every line on it, by
code; a station whose name the map leaves out, by its name and mode.
Stations and lines take a press's hand, and no tooltip shows while the map
moves. Live vehicles stay quieter than the lines they run on: a train,
metro or tram a capsule turned the way it runs (a train in its line's
colour, a metro in the metro's orange, a tram in the tram's blue), a
chevron in it pointing ahead (a rounded square when its heading isn't
known), put on its own strand of its line and gliding along the track
between reports; a bus a smaller dot with an arrow, where it says it is.
Trains show from zoom 9, metros and trams from 12, buses from 13 and their
arrows from 14; line codes show only close in (zoom 15, buses 16), and a
code that would overlap another is left out. Vehicles of lines not brought
out fade to a quarter and lose their codes. Turned on, the layer clears
the map for itself: projects go off and the sidebar collapses (on phones,
the list's sheet folds down); turned off, both come back as they were.
While it's on, a bar stands over the map's top, centred in the map in
sight: on desktop a `mapTile` 54px tall in line with the corner card, on
phones a tile as the map's bar is, 44px and 8px under it. It holds three
checkbox cells (`tileCell` with `cellWashLabel`, a `CheckBox` and the label
in `text-ui`, muted, in ink while checked): "Prosjekter" (off as the layer
turns on; checked, it brings the sidebar or sheet back too, and unchecked
sends it away), "Linjer" (its lines, stations and names with them) and
"Kjøretøy", then a hairline and ✕, which turns the layer off. Their washes
stand 8px in from the tile's edges on desktop (4px on phones), the
hairline 8px after the last checkbox's wash and 6px before the ✕'s (4px and
2px on phones), so the ✕'s wash reads as far from it as from the tile's edge. With the
sidebar collapsed, Tidsreise's floating slider stands under it. A
vehicle's card opens on it with a press,
with the card's border and `shadow-popover`, over the projects while open.
Projects take the pointer before vehicles, and vehicles before lines.

A picked station opens as a **panel**, in a project's place (picking one
closes an open project, and opening a project closes it): a sidebar layer
on desktop, a sheet on phones resting at `middle` or `full` and carrying
the map controls as a project over the map does; the map moves the
station clear of it. A tap on the map away from stations closes the sheet;
on desktop the panel stays. Its `PanelHeader` holds the station's name;
under it a `text-xs muted` line of modes and what the list shows, then
tabs (Avganger, Linjer). Rows are the list's,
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

**Choosing the theme**: "Mørk modus" in the settings menu at the end of
the sidebar's foot (the drawer from the bar's ⚙ on phones), signed in or
out, and under Visning in Innstillinger.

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
- Examples: the place picker's rows, `ChoiceSelect`'s rows, the project's
  tabs (Oppdateringer / Kommentarer) and the density switch (Kompakt /
  Utvidet).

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
| `tileCell`, `cellWash`, `tileButton` | A control in a tile or the sidebar's bar and foot: its hit area its cell, a 36px `rounded-lg` wash under the pointer |
| `segmentedOption`     | Two or three options side by side (Prosjekt / Program): the chosen one a raised pill in a `surface-muted` track (`segmentedFrame`) |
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
| `rounded-sheet` 22px   | Every sheet and drawer from a phone's bottom edge; the phones' bar over the map |
| `rounded-panel` 24px   | Standalone pages' card                     |
| `rounded-full`         | Pills, chips, avatars, dots, badges, the composer's send |

### Elevation

Shadows share the ink-green shadow colour; pick by role, not by look:
`control` (map buttons, cards over the map), `overlay`, `popover` (menus),
`float` (toasts, floating bars), `bar` (bottom sheets, cast upward),
`card`, `panel` (the sidebar, a project's sheet), `dialog`.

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
  `overBlurInk`, which `iconFrame` has built in). A hover still inks at
  once.
- **Scrollbars** are drawn with a mouse or trackpad (globals.css): a 4px
  rounded bar of `ink` at 22% in a 10px gutter, no track or arrows,
  widening to 6px and firming under the pointer. Touch keeps its overlay
  bars and Firefox its own, thin, in the same tone. Every scrolling panel
  takes `scroller` (the gutter kept, `--scrollbar-size`); never set
  `scrollbar-width` or `scrollbar-color` on one, which turns the drawn bars
  off in Chromium. Under a floating header, the bar starts below it
  (`underHeader` sets the track's top margin). They stay clear of the blur: it stops short of the gutter, so the scrollbar runs
  whole and unblurred beside it. Where scrollbars overlay (no gutter, as in
  Firefox and Zen), it stops 8px short of the edge with a fine pointer
  anyway; on touch it runs to the edge (`flush` where it's clear of one
  already). Every scrolling panel takes `scroller`.
- **Rounding**: nothing that holds a blur may clip round (`overflow-hidden`
  with a radius, or `clip-path`): Chrome then drops its masks or its blur.
  Round the blur itself (`corners`) and clip the scroller beside it.

## States

### Hover (fine pointer only)

`hover:` already means "hover with a mouse or trackpad" (see the custom
variant); never use `@media (hover)` by hand.

- **Menu items, outlined buttons**: wash to `bg-surface-muted`.
- **Borderless buttons** (icon buttons, the place, the sort, the search and
  filter buttons, a tile's cells): wash to `bg-ink/[0.05]` (translucent, so
  it works on any surface), text or icon from `muted` to `ink`. The place
  and sort tint at once. An icon alone washes in a 36px `rounded-lg`
  square (`cellWash`, `tileButton`, `iconChoice`), never a circle: round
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
- **Multiple choice** (status): a checkbox (`Checkbox`, beside `Radio` in
  `choice-mark.tsx`) at the row's end, always shown: an empty `rounded-sm`
  box in `border-strong` unchosen, filled accent with a check chosen;
  chosen rows in `font-medium`.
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
  Planlegges and Under bygging ("Bygges" on the chip, read out in full),
  the key to those status dots too, then Samferdsel and Byutvikling. A chip each, its mark
  (a status's dot, a category's 12px icon) and name, 28px tall, round,
  outlined in `border-strong`. A status's press follows the status
  filter's rule: with all shown, a press shows that one alone; with one
  alone, a press on it shows all again; otherwise it adds or takes away
  its status, never leaving none. A category's press adds or takes away
  that main category (all of it), as the filter's own row does. Picked, a
  chip is set as a chosen chip is (`ink` border, `ink/[0.08]`,
  `font-medium`), its width kept as it was (`SteadyLabel` reserves the
  medium weight's), so nothing beside it moves; a status left out goes
  muted with its dot faded. Foreslått and Ferdigstilt, and every other
  category, are in Filtre. One row, 4px apart, which scrolls sideways out
  to the sheet's edges where they don't fit, the wheel's turn too, fading
  out on a side with more past it and not at an end it has reached. On
  phones the chips are 32px tall, starting on the gutter. No tooltips.
- **On/off settings** (dark mode, moderator mode, map overlays, hiding
  projects): a switch (`SwitchTrack`) at the row's end, in menus and
  drawers alike. Never a check.
- **A state an action toggles** (saving): in menus and sheets the label
  says what pressing does next ("Lagre", "Fjern fra lagrede"); no mark. On a
  card, the save toggle may name its state ("Lagret", accent, icon filled),
  its tooltip saying what pressing does.
- **Settings rows** (Innstillinger): one setting per row, 48px, its name
  in `text-body` with an optional `text-xs muted` line under it, its
  control at the end: a segmented control (`segmentedFrame`,
  `segmentedOption`, an icon in each) for two or three choices, a switch
  for on/off (the whole row the switch, a list row's wash and bleed), or a
  small button (`smallControlSize`) for an action. No leading icons. Groups
  are named quietly in `text-ui font-medium muted`.
- **The view switch** (list view): on desktop in Innstillinger's menu, a
  group of its own ("Visning") under Mørk modus, Kompakt and Utvidet as
  rows with their icons and a radio at the end, the chosen one in
  `font-medium`; the menu stays open as one is chosen, so the two can be
  compared. On phones, in the drawer from the bar's ⚙.
- **Tabs** (`tabLabel`): `text-sm font-medium muted`; the current one in
  `ink` with a 2px `ink` underline on the tab bar's hairline.
- **Icon toggles** (save, vote up): the icon in `accent` when pressed;
  vote down in `danger`.
- **A set filter**: its pill gets a firmer border and medium weight.
- **A set control**: an icon button whose filter, sort, search or map
  overlay is set (not at its default) carries an 8px accent dot at its
  corner, cut out of the surface by a ring, and its icon goes from `muted`
  to `ink` (`data-active`: `tileCell`, `washChoice`, `iconChoice`); so does the bell
  while alerts are new. The dot and the ink come together.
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
| Panel pop in / out (blur, scale 97%, fade) | 220 / 110ms | `ease-out-soft` / ease-in |
| Drawer enter, sidebar collapse | 320ms | `ease-out-soft` |
| Sheets coming back from under a project's | 280ms | `ease-out-soft` |
| Sheet between heights         | 450ms    | `cubic-bezier(0.22,1,0.36,1)` (drawer.tsx) |
| Page push back / return       | 500 / 520ms | `--push-ease` / `ease-out-soft` |
| Theme cross-fade              | 360ms    | `ease-out-soft`     |
| Account view, dock stage (`preview-in`): fade, 7px rise | 180ms | ease-out |
| Toast stack: transform / opacity | 420 / 260ms | `ease-out-soft` / default |
| Lightbox fade; a drawer's scrim | 160ms; 200ms | default        |
| A linked comment's highlight fading out | 2.4s | default        |
| The logo's rail and road, while hovered | loops | (still with reduced motion) |

- Hover tints change at once, on buttons, rows and menus alike: a wash
  that eases lags behind the pointer.
- Reduced motion: no slides, scales or translations; opacity fades only.
  Every transition has `motion-reduce:transition-none` or a reduced-motion
  branch (`reducedMotion()`, `sheetMotion()` in `lib/media.ts`).
- Don't scale pages of text; it shimmers. Fade them.
- Code that waits on an animation must still finish when there is none
  (`finished` of an animation that never ran, no `transitionend`).

## Components

- **Count row**: a count ("72 prosjekter") with the sort at its end
  (`sortChoice`: muted, borderless, chevron on the content edge) heads
  comments and Lagret; an entry's projects head theirs with their count
  in the title ("Prosjekter (7)"). The explorer's list has none: on
  desktop its sort is in the bar, on phones in the list's head.
- **List rows** (compact): a `text-xs muted` place line (its name alone,
  no pin), the `text-item`
  title (up to three lines, two in a narrow sidebar), then the status by
  its dot and name, the finish year and the budget in one quiet line
  parted by middle dots, a missing one left out, with the counts at the
  line's end. No photo, so the default list loads no images. **Cards**
  (expanded) put the budget and the steps on one line in place of those
  values: the budget first, then two steps at most by the timeline's
  names, the ones that matter: the one it's in, marked by its dot in `ink`
  and `font-medium`, then Byggestart while that's ahead and dated, else the
  last dated ahead, most often Ferdig ("Planstart 2024 → Byggestart 2028",
  "Byggestart 2020 → Ferdig 2030", "Lagt på is 2020"; the one it's in alone
  when nothing dated lies ahead), a 12px arrow between, in one row centred on the words. Then a two-line `text-sm
  ink-soft` excerpt, photos, and the comment and save actions (no updates),
  quiet until hovered. A photo that hasn't loaded shows a muted spinner in
  its frame, faded in after 300ms so a quick load shows none (white in the
  lightbox). No thumbnails anywhere: photos come only at gallery widths.
  Hovering a row or card, or focusing it from the keyboard, highlights its
  project on the map.
- **A programme in the list** stands for its sections, which aren't
  listed apart: it's listed wherever any of them is on the map or found by
  the search, ranked by its liveliest part, and its budget is theirs added
  up where it has none of its own. It's done when its last section is,
  and only once every section says when: while any doesn't, it gives no
  year but says since when it's been in its phase ("Under bygging siden
  2020"; on its page "siden" muted), on its row, its card and its plate,
  and its page doesn't ask for a year it can't be given. Under its figures (under the excerpt on
  a card) its sections follow in its order as stops on a line: each its
  status's dot on a `border-strong` hairline joining them, the title in
  `text-ui ink` on one line, no chevron. On a row, the year it's done
  follows the title after a middle dot in `text-xs muted`; 28px rows
  (36px on a coarse pointer). On a card, "Ferdig 2033" stands under the
  title in `text-xs muted`, the dot on the title's line; 4px above and below (8px on a coarse pointer).
  Each is a link of its own that opens the section and highlights it on
  the map, washed on hover or press as rows are, 8px past the text (6px
  on phones), over the card's wash (`ink/[0.06]` in dark mode). The
  programme's own status shows by its name alone, no dot: its sections'
  dots say it. Elsewhere (Lagret) its
  row says how many sections it has at the place line's end ("3
  delstrekninger").
- **Project page**: under the title, two lines. Where it is, who builds it
  ("Utvikler …") and its site, muted; then its **plate** (`ProjectPlate`):
  the status by its dot and name, when it's done ("Ferdig" / "Planlagt
  ferdig") and its budget, names muted and figures in ink, a budget that
  has moved saying by how much beside it, pressed for every earlier
  figure. A figure it lacks is left out, never a dash; a shelved proposal
  says "Lagt på is" after its status. What it lacks is named under them
  with a way to fill it in ("Mangler budsjett og ferdigår. Foreslå
  endring"). Then the phase timeline, or for a programme what its sections
  add up to and its sections over one time axis. A section of a programme
  names it in one row between hairlines ("Del 3 av 3 i Ferjefri E39");
  pressed, it unfolds the programme, then every section in order, this one
  marked.
- **Phase timeline** (`PhaseTimeline`): the project's steps on a line,
  those passed solid, the one it's in in its status colour as far as time
  has come, those ahead hollow; steps named with their dates, events dots
  alone, each named on hover and pressed for its entry in Oppdateringer. A
  phase can come again, named for it ("Lagt på is", "Ny planstart", "Ny
  byggestart", "Foreslått på nytt"); one set aside ends the line, fading
  out. Stretches from a proposal (its first, or one on the shelf) are drawn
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
- **Filter sheet** (`FilterSheet`, and `FilterPopover` on desktop): its
  sections fold, each a row with its name and a summary of what's set at
  the end, all closed as it opens. Options open by growing from nothing and
  close by shrinking away, inside the sheet or popover, which follows; a
  line under the open options fades with them, its room always kept. On
  phones the sheet rides above the on-screen keyboard (`trackKeyboard`).
  On desktop the category rows sit snug as a menu's, a chosen card a
  little apart from the next.
- **Account menu**: on phones a drawer headed by who one is (the avatar,
  the name, "Se profil" under it), then Lagret and Varsler, a moderator's
  Moderatormodus, Ettersyn og forslag (counting both) and Brukere, then
  "Logg ut": the account alone. How things look is the ⚙ beside it: a
  drawer with the list's view, then Tegnforklaring, Mørk modus and
  Lesemodus, then Innstillinger, as desktop's settings menu holds them. On
  desktop, the foot's profile card and settings menu (see
  [Desktop](#desktop)).
- **Innstillinger** is one page, no tabs: Visning (Tema: Auto / Lys /
  Mørk; Prosjektlisten: Kompakt / Utvidet; Tegnforklaring) and Konto (the
  Google account with Logg ut at its end, then Slett konto, whose "Slett"
  asks in place, in a `danger-soft` box folding open under it, for the
  username to be typed before "Slett konto permanent" acts), then one line
  on the e-mail and Personvern. On desktop it's a `Dialog` over the map
  (`SettingsDialog`, standing from a fixed top so the box folds open
  downwards), on phones a full-height sheet, and `/konto` a card of its
  own. The profile is edited on the profile itself.
- **A profile** opens with a who-block: the account card's `accent-soft`
  cover, the avatar standing on its edge, then name, place and bio.
- **Forslag and Ettersyn** are one list, no tabs, in groups under heads
  that name and count them and fold (`ReviewSection`): "Til behandling"
  (suggestions waiting), "Bør sjekkes" (facts likely wrong, such as phases
  dated out of order), then, folded, "Mangler opplysninger" and
  "Behandlet". An empty group leaves out; with nothing waiting, "Alt er
  gjennomgått". Rows have no frame of their own, hairlines between, the
  wash bleeding past the text as the list's does, one open at a time
  across the groups; j / k move through them all. An Ettersyn row reads
  its title and first issue closed; open, its status and place under the
  title, then its issues as a small form, no hairlines inside it: each the
  field's name in a muted column, the fields that fix it in place (status
  and date, a year, a source, Utvikler, Nettside; a drawing or a photo
  links to the editor), and at the end a quiet ✓ ("Godkjenn": it looks
  right) that turns a filled "Lagre" once a field changes, saving that
  issue's fields alone (Enter saves, Escape takes it back). Only a fact
  likely wrong says why, in a line above its fields; a missing one is its
  empty field. Rediger and Åpne prosjekt close it, a copy icon at the
  end ("Kopier for agent") copying its issues as a `$research` prompt,
  each by the skill's JSON keys, for an agent to send fixes for (a
  drawing or a photo is left out; with only those, there's no icon). While rows are worked
  through they keep their place and group. A suggestion opens with who sent it (their avatar
  and name, their note quoted under it), then what it is: a change as
  its fields' diffs, each with a menu to leave it out; a new project as it
  reads. Its actions close it, no hairline above: quiet text buttons
  (Rediger, Åpne prosjekt) at the start, "Avvis" (outlined) and
  "Godkjenn" (filled, a check) at the end; Avvis swaps the row for a
  reason and "Avvis forslag". An agent's change to a project shows as a
  correction does, the change read as the editor would save it, and is
  approved in place ("Åpne i editor" stays beside, quiet); an agent's new
  project, having no drawing, has "Åpne i editor" in Godkjenn's place.
- **Notes** (`noteFrame`: the list's welcome, an open consultation): a
  quiet `rounded-xl` box on `accent-soft`, its ✕ at the top right.
- **Standalone pages** (/logg-inn, /konto, /personvern, /apne-data;
  `AuthShell`): a card (`rounded-panel`,
  `shadow-card`) on `canvas`, centred for a short form, from the top for a
  page to read (edge to edge on small screens). Back (a chevron, "Tilbake")
  and the mark and name stand on a card in the top-left corner, as the
  explorer's do with its list collapsed: 8px in, 48px tall,
  `rounded-[14px]`, `shadow-control`. Beside a page to read with room for
  it (`xl`), the card stays put and the page starts level with it;
  otherwise it scrolls away with the page.
- **An entry** (`EntryPanel`, see Layout § Entries beside the map): its
  sections under `text-heading` heads over a hairline (`SectionHead`), a
  sort at the end of its projects' head (Status, Byggestart, Ferdig,
  Budsjett, Alfabetisk); its shares in quiet columns (two in the sidebar,
  three across a page): a share's row, the whole of it a link
  (`rowWashTight`), its name and how many in muted figures, what they cost
  on hover; past five, "Vis alle 13". A list's rows
  (Steder, Kategorier, Utviklere, Planer) on one line: mark, name, how
  many projects, what they cost; a county's cities and a main category's
  subcategories indented under it; past twenty, a field to filter them,
  and Utviklere and Planer a sort (Flest prosjekter, Størst budsjett,
  Alfabetisk). Rows that are links take `rowWash` (`rowWashTight` with no
  hairlines between, as the index's).
- **Projects' timelines** (`phase-bars.tsx`): a programme's sections
  (`ProgrammeSections`) and an entry's projects (`ProjectTimelines`) as a
  small Gantt chart, each row a link washing as list rows do, its bar
  (`PhaseBar`) along one axis the rows share (`TimeAxis`): each stretch in
  its phase's colour, what lies ahead at 40%, a dot where it was done and
  a ring where it's due, each stretch naming itself on hover. An entry's
  project is a compact card (`rowWash`): the title (`text-item`) with its
  budget at the end, a muted line of its status's dot, when it's done and
  where, then its bar across the card; the axis over the list (under it
  too past eight), twenty years back and fifteen ahead at most, today a
  hairline across each bar. Cards off screen skip layout and paint
  (`content-visibility`); each card's row reaches as far as its wash, so
  the containment doesn't cut it, its hairline the card's own. The
  heading, sort and axis stick under the panel's header (`-top-1`: sticky
  offsets count inside the scroller's padding, which clears the header).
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
