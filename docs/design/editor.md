# Editing a project

- **Editing a project** (new, or in place in its post): written as the
  page it will become, never a boxed form. One component lays out both
  (`ProjectFields`, with `TitleField`):
  - **Fields have no box.** The title is a bare field in the title's own
    type; the description reads as body text; facts are **rows** (a 16px
    muted icon and name in a fixed column, the value written in place,
    hairlines between). Map, timeline, description and photos are sections
    under a `text-item` heading. Nothing is marked optional: the dock says
    what's required and left. A fact's source ("Kilde: https://…"), and a
    budget's "Tidligere anslag", unfold under it once it's written
    (`Follows`), so an empty form is its facts alone.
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
    only ever drawn, never typed. On touch, one point picked has a remove
    button by it on the map (`mapPointRemove`, above it, below near the
    map's top), and while points are picked the band drops "Fjern alle
    punkter", so it has one trash and fits a phone.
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
  - ⌘/Ctrl+Enter saves a new project from anywhere in it; Enter alone, in a
    field of one line, never does.
  - **Leaving with edits unsaved** (Back, another project pressed on the
    map) keeps them for the visit: a toast says they aren't saved, with
    "Fortsett", and editing the project again goes on from them. Closing
    or reloading the page asks first.
  - **Someone else saving meanwhile**: only the fields changed here are
    saved, over the project as it now stands, so theirs stay.
