# Edges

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
- **A phone's sheet moving**: how much of its bottom blur shows follows from
  where the sheet is and nothing else (`ScrollFade`, `useEdgeFade`), run by
  the sheet's own slide. It has no fade, time or strength of its own: each it
  had fell out of step with the sheet, so it strayed over the content, popped
  in or lagged. Whole at the middle height, it slides out below the edge as
  the sheet fills the screen, and in again. Folding, it is squeezed between
  the sheet's head and the edge as the head comes down, a photo that leads a
  project counting as its head, so neither is ever washed over. The list's
  is its dock's (`DockBlur`): it stands still, at full height too, and what
  folds down onto it fades out instead (`useFoldAway`); folded, it isn't drawn.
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
  Round the blur itself (`corners`) and clip the scroller beside it. A
  phone's sheet cuts what scrolls 2px below its top border (`--sheet-lip`),
  square, where its round corners are clear of the 18px gutter.
