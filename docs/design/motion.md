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
