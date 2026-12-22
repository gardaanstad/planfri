# Account, settings and profiles

- **Account menu**: on phones a drawer headed by who one is (the avatar,
  the name, "Se profil" under it), then Lagret and Varsler, a moderator's
  Moderatormodus, Ettersyn og forslag (counting both) and Brukere, then
  "Logg ut": the account alone. How things look is the ⚙ beside it: a
  drawer with the list's view, then Tegnforklaring, Mørk modus and
  Lesemodus, then Innstillinger, as desktop's settings menu holds them. On
  desktop, the foot's profile card and settings menu (see
  [Desktop](desktop.md)).
- **Innstillinger** is one page, no tabs: Visning (Tema: Auto / Lys /
  Mørk; Prosjektlisten: Kompakt / Utvidet; Tegnforklaring) and Konto (the
  Google account with Logg ut at its end, then Slett konto, whose "Slett"
  asks in place, in a `danger-soft` box folding open under it, saying what
  goes, for the username to be typed before "Slett konto permanent" acts), then one line
  on the e-mail and Personvern. On desktop it's a `Dialog` over the map
  (`SettingsDialog`, standing from a fixed top so the box folds open
  downwards), on phones a full-height sheet, and `/konto` a card of its
  own. The profile is edited on the profile itself.
- **A profile** opens with a who-block: the account card's `accent-soft`
  cover, the avatar standing on its edge, then name, place and bio.
- **Standalone pages** (/logg-inn, /konto, /personvern, /apne-data;
  `AuthShell`): a card (`rounded-panel`,
  `shadow-card`) on `canvas`, centred for a short form, from the top for a
  page to read (edge to edge on small screens). Back (a chevron, "Tilbake")
  and the mark and name stand on a card in the top-left corner, as the
  explorer's do with its list collapsed: 8px in, 48px tall,
  `rounded-[14px]`, `shadow-control`. Beside a page to read with room for
  it (`xl`), the card stays put and the page starts level with it;
  otherwise it scrolls away with the page.
