# Motion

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
| Sheets coming back from under a project's, from where its top was | 450ms | the sheets' (`sheets-under.ts`) |
| Sheet between heights         | 450ms    | `cubic-bezier(0.22,1,0.36,1)` (drawer.tsx) |
| Sheet let go, settling / leaving | up to 340 / 90–300ms | a spring's, from the finger's speed / on at it |
| The search lifting off the dock / going down | 450 / 400ms | as a sheet between heights / leaving |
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
- **On a phone, a sheet and what it holds move by `transform`, `opacity` or
  `backdrop-filter`**, which the compositor runs beside the map; a height, a
  width or a custom property eased is laid out or drawn by the page on every
  frame (which a short block folding within a page, as comments, can bear).
  What grows is laid out where it ends at once and drawn from where it
  was (`sheet-shape.ts`, `category-fold.ts`). On cubic curves only: Safari's
  compositor takes no `linear()` of points, and none past 0 to 1.
- **Little of a sheet moves on its own.** Safari gives a layer to all that is
  painted after something animated within a moving sheet, out of sight too,
  and draws it as the slide starts: a rule animated in the first row made
  layers of the whole list. So what moves alike moves as one, painted last,
  and rows draw their rules as things of their own (`data-sheet-rule`). A
  list isn't `isolate`: held as one, it is lifted as one. `scripts/sheets.ts`
  counts them.
- **What stands by where a sheet is moves with it**, never on a time of its
  own: the blur along its foot, a folded project's title over its photo
  (`followDrawer`, `drawer-follow.ts`).
- **A slide starts as it is drawn**: what a sheet's slide needs laid out is
  drawn first where it stands, and all that moves with it starts at the same
  time on the page's timeline (`joinSlide`), none ahead of it.
- **A sheet let go goes on at the finger's speed** and settles as a spring
  does (`lib/sheet-spring.ts`), drawers and modal sheets alike. Caught, or
  closed, on its way, it goes on from where it is drawn, never from an end.
- **Nothing moves once a sheet has settled**, scrolled or not: text keeps the
  lines it has in the card, the scroll is held by what is read, and the list
  is sized with its shape (`hold`, `pinAhead`, `size` in `sheet-shape.ts`).
- **What a slide needs is known before the finger comes**: measured at rest and
  kept over a scroll away and back, a quick swipe after a scroll waits for
  nothing (`top` in `sheet-shape.ts`). It never measures, nor writes its
  scroll, while a flick is going: that stops the flick dead. Nor does
  anything over a scroll get a layer for a slide alone: dropped as the sheet
  lands, it does the same in Safari (`FoldAway` keeps its own).
- What measures where things are drawn waits for a sheet to rest
  (`whenSheetRests`).
- A container doesn't ask what it holds with `:has()` in what a phone shows:
  each focus or press in it restyles all of it. What it holds says so instead
  (`markPhoto`).
- **Reads come before writes as a sheet is let go.** A measurement between
  the one that takes it away and the one that gives its slide a length drew
  it gone at once. Its parent hears that it left a frame on, once the slide
  is under way, and has a quarter of a second to close it (a step back in
  the history takes some frames) before it comes back as refused.
- Code that waits on an animation must still finish when there is none
  (`finished` of an animation that never ran, no `transitionend`).
