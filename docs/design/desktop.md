# Desktop

- The **sidebar** (results list) floats over the **map**, which runs on
  under it at the window's full size: a floating panel
  (`rounded-[18px]`, `border`, `shadow-panel`, cast by the lowest layer
  showing alone, so panels stacked on it never darken it twice or shade
  the account's card), 18px in from the window's
  top, left and bottom as the map's controls are (`sidebarInset`). The
  account's **foot** is a card of its own under it (`mapTile`), 8px below.
- The map frames and names what the sidebar leaves in sight
  (`leftInset`), collapsed too, so nothing shifts as it comes back. The
  list holds the place "Sted" names (all of Norway for none), never the
  map's view: panning and zooming leave it as it is. The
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
  while typing. Escape empties it, then leaves it. "/" or Ctrl K (⌘K) goes to
  it from anywhere, over an open panel too, on a sheet of its own over the
  panels; the keys stand at its end (`keyHint`) while it's empty and not in
  use, but in a narrow sidebar.
- **Search results** take the list's place under the bar as soon as
  something is typed (`SearchResults`): "Steder", the places "Sted" offers,
  each with its county and count, which go there as "Sted" does, then
  any town, village, district or municipality Kartverket's place names
  know (`api/steder`, `lib/far-places.ts`: "Jessheim", "By i
  Ullensaker"), which frame the map round it with no place filter; then
  "Prosjekter", best first, which open the project, and past eight, "Vis alle N treff". A place or an entry is one line, as the lists of them are:
  its name, the query's words in it set bold, a quiet note where the name
  leaves something unsaid (a place's county, a plan's kind), and how many
  projects at the end. A project is two: its title; its place, then its
  status's dot and name. Nothing found says "Ingen treff" and offers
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
  Words for where a project stands or when ("under bygging", "på is",
  "ferdig 2027", "byggestart 2028", "forsinket", "dyrere") hold for the
  projects of which they're true (`lib/search-facts.ts`), the largest first,
  and the heading says how they were read ("Prosjekter · Under bygging ·
  Ferdig 2027").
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
  its project and closes it. What it tells is under
  [Alerts](account.md#alerts). The alerts are fetched as the pointer comes
  to the bell, so it opens at its full height. Innstillinger's menu holds,
  top to bottom, the list's view (see [the view
  switch](README.md#selected-pressed-set)), Tegnforklaring, Mørk modus and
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
  rows. In another year (the map's time rail), "N åpner i 2030" stands
  over them, a press listing only those, and in one gone by the network's
  length and what opened or closed then.
- **Panels** (a project, a profile, Lagret, Forslag, Brukere, the editor) stack as
  layers over the list in the sidebar's place, each a floating panel; the
  foot below stays in sight. They come in where the sidebar
  is, as the sidebar turning to a new page: out of a blur (10px), from a
  touch smaller (97%) and faded, in 220ms (`animate-panel-in`, the
  `panel-pop` keyframes); closing, back into it in 110ms
  (`animatePanelOut`). The list stays
  mounted underneath, scroll position kept.
- Escape, Back and ✕ close the panel on top. Every panel is a step in the
  history, the pages from the foot (Lagret, Varsler, Forslag, Brukere,
  Innstillinger) too: Back returns to what lay under it, forward opens it
  again, and one of those pages opened from another takes its place.
- A panel's own actions (save, suggest a change, share) sit in its ⋯ menu,
  beside ✕, so the title has the bar to itself. A panel whose only action
  is editing (a profile) shows a pencil button beside ✕ instead.
- **A project's header** is a panel's (`PanelHeader`'s build, in
  `project-post-header.tsx`): floating over its scroll, the title wrapping
  to three lines (a longer one is set a size down, `text-title`, on four
  at most: `data-long`), then save by its name ("Lagre", "Lagret":
  `keptButton`, its icon alone in a narrow sidebar; on phones it's the
  first row of the ⋯ sheet instead), as it's what brings one back, ⋯
  (Lesemodus in it) and ✕, staying at the top as the title wraps.
- One's own profile edits in place in its panel: a "Rediger profil" view
  with back, wherever the profile was opened from.
- Every other panel's header floats over its scroll (`useFloatingHeader`);
  the list blurs out along its bottom while there is more. See
  [Edges](edges.md).
- Drawing a project takes the **map area** beside the sidebar
  (`DrawSurfaceContext`), its tools in a small bar floating over the
  map's top.
- Content gutter inside panels and the list is **24px** each side
  (`px-gutter-scroll`, which accounts for the scrollbar).
