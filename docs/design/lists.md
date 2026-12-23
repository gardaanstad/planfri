# Lists and rows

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
  line's end. **It says why it's on top**: what "Aktuelt" ranks by is told on
  the row (`lib/project-news.ts`). A status it came to this month or the two
  before says so ("Lagt på is i desember", "Under bygging siden november";
  done lately, the month stands in the year's place), a budget that has moved
  says by how much after it ("35,6 mrd. kr +37 %", since when in its
  tooltip), and a post from the last 90 days has a line of its own under the
  figures, its day first in `muted`, then its title in `ink-soft`, cut short
  on one line ("18. november: Tunnelboremaskinen er gjennom ved Skøyen"). It hangs
  from the status as a reply does: in line with the status's name, a
  `border-strong` hairline (`NewsElbow`) down from the dot's middle and round
  into the middle of its line, the two lines 22px apart in either view,
  on a card too, where the dot stands after the budget; a programme, which
  has no dot, has the line alone. The day is the
  server's as the page is drawn (`DayContext`), so nothing moves as it
  hydrates. In another year (Tidsreise) none of it is told. No photo, so the default list loads no images. **Cards**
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
