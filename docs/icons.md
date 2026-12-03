# Icons

How Planfri's icons look, where they come from and how to add one. The
sizes, colours and labels around an icon are in `docs/design.md`
([Icons](design.md#icons)); this is about the glyphs themselves.

## The look: sharp

The icons are drawn as the rest of the sheet is, like a working drawing:

- **Thin lines.** A line is 1/16 of the icon: 1px at 16px, 1.25px at 20px,
  thinner than lucide's 2/24 and level with the 1px ink frames around it.
  Lines keep one weight within an icon; no hairline details, no heavy
  accents.
- **Sharp angles.** Corners are square or nearly (a radius of at most 2 on
  the 32 grid). Line ends are cut square, never rounded; joins are mitred.
  Diagonals run at 45° where they can.
- **Outlines, not fills.** An icon is drawn in outline. A filled glyph is
  only a state: the pressed or held form of its outline (Lagret's bookmark
  while saved, a pinned pin), swapped in as its own icon.
- **Plain things.** One object per icon, seen flat from the front or side,
  no perspective, no frame round it (no circle or square behind a glyph),
  no badges unless the badge is the meaning (a plus on a photo: add a
  photo).
- **Round only where round.** Circles appear where the thing is round (a
  wheel, a lens, a head, a dial); everything else is straight lines.

## Where they come from

[IBM Carbon](https://carbondesignsystem.com/elements/icons/library/)
(Apache 2.0), which draws to these rules on a 32-unit grid with 2-unit
lines. Its SVGs are copied into `app/components/icons.tsx` and
`icons-shared.tsx` by `scripts/icons.ts`; the package isn't a dependency
(it runs telemetry on install). The generated files are checked in; don't
edit them by hand.

`icons-shared.tsx` holds the icons used outside the explorer (the
collection pages, Konto, the embed and its map, sign-in, the plain pages),
`icons.tsx` the rest, re-exporting the shared ones beside them. A module
ships whole in one chunk, so this keeps the explorer's hundred icons off
the light pages. Each icon is marked pure, so one nothing imports is
dropped from the build.

A handful of glyphs Carbon doesn't have, or that must take a stroke weight
of their own, are drawn in `app/components/drawn-icons.tsx` to the same
rules (see [Drawing one](#drawing-one)).

## Using one

```tsx
import { CloseIcon, OverflowMenuHorizontalIcon } from "./icons";

<CloseIcon size={18} />
```

- Every icon is `<Name>Icon`, its name Carbon's in PascalCase:
  `overflow-menu--horizontal` → `OverflowMenuHorizontalIcon`,
  `bookmark--filled` → `BookmarkFilledIcon`. The type of an icon component
  is `Icon`, its props `IconProps`.
- Props: `size` (px, default 24), `className` and any SVG attribute. Icons
  are `aria-hidden` unless given an `aria-label`; the control carries the
  name (see design.md).
- Colour is `currentColor`: set it with the text colour (`text-muted`).
- There's no `strokeWidth` and `fill` does nothing: Carbon's glyphs are
  filled outlines. A filled state is its `…Filled` icon.
- Pick by meaning at the call site; the icon's name stays Carbon's. A
  category's icon is chosen in `category-icon.tsx`.
- Tests find an icon by its class, `icon-<carbon-name>`
  (`svg.icon-checkmark`).
- In the explorer, import from `./icons`. A component a light page renders
  (one reached from `web/pages/` other than `explore`, or the map) imports
  from `./icons-shared`, and its icons are in `shared` in
  `scripts/icons.ts`.

## Sizes

On the scale in design.md (12, 14, 16, 18, 20, 24). Carbon's lines thin
out below 16px (0.875px at 14, 0.75px at 12), so:

- 16px and up for anything that stands alone.
- 14px and 12px only inline in muted metadata, beside text that names it.
- A glyph inside a small mark (a checkbox's tick, a chip's ✕, an adornment
  in a field) uses the drawn `TickIcon`, `CrossIcon` or `SearchMarkIcon`,
  whose `strokeWidth` (in 32-grid units, 2 by default) can be raised so it
  reads at 9–12px.

## Adding one

1. Find it in the [Carbon library](https://carbondesignsystem.com/elements/icons/library/)
   (search by meaning and its aliases). Prefer, in order: the plain
   outline (`edit`), an `--alt` outline, then anything else. Skip
   `--filled` unless it's a state of an outline already in use, product
   glyphs (`ibm-…`, `watson-…`, `logo--…`), and icons that fail the look
   above (a glyph in a circle when a bare one exists).
2. Add its Carbon name to `names` in `scripts/icons.ts`, in order, and
   to `shared` too if a light page shows it.
3. Run `bun scripts/icons.ts`. It fetches the pinned `@carbon/icons`
   with `npm pack` (no install scripts run) and rewrites `icons.tsx` and
   `icons-shared.tsx`.
4. Import `<Name>Icon` from `./icons`, or `./icons-shared` (see
   [Using one](#using-one)).

A name no call site imports any more comes out of the list the same way
(and out of `shared` once no light page shows it).
To move to a newer Carbon, change `version` in the script, rerun it and
look over the icons in use: Carbon redraws some between releases.

## Drawing one

When Carbon has nothing that fits, draw it in `drawn-icons.tsx` with
`Drawn`, which sets the grid and pen:

- A 32-unit grid, the glyph inside 28 (2 units clear on every side),
  points on whole units, or half units where a line must be centred.
- A 2-unit stroke (`strokeWidth`), square caps, mitred joins, no fill;
  a closed outline may take `fill="currentColor"` for its pressed state
  (`SaveIcon` while saved). A
  control that carries the layout may be drawn heavier (the sidebar's
  toggle, 2.5); nothing lighter.
- Straight lines and 45° diagonals; arcs only for round things.
- Set it beside its Carbon neighbours at 16px and 20px before using it:
  the same weight, the same size of mass, no corner rounder than theirs.
- Give it a doc comment saying what it draws, and name it `<Name>Icon`.
