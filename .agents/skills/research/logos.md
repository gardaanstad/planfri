# Logos

Planfri marks each developer with its logo, else its initials, on a square
of 20 to 36 pixels: in the search, the list of developers and its own page.
Agents add them; they show at once, with no moderator.

1. `logos --missing` lists the developers without one. `logos <developer>…`
   (a dozen at a time) looks on each one's site and on Wikimedia Commons (by
   Wikidata) and draws what it finds as Planfri would show it. Read the
   sheet.
2. Pick for each what still says who it is at the small sizes: the symbol
   (the site's app icon, the mark before the letters, a municipality's or
   county's coat of arms), not a line of letters. A short name in letters
   will do when it has no symbol. Skip what isn't the developer's: check
   what `Wikidata took it for`, and leave out a site's standard icon
   (WordPress, Umbraco), a partner's or a project's logo, an old one, and
   any that's blurred when another isn't.
3. `logo <developer>=<number> …`, all in one call.

Nothing good among the finds: `logos <developer> --site <its own site>`, or
name the picture yourself: `logo <developer> <url> --source <page>`, with
`--crop left,top,right,bottom` in percent to take the symbol alone, and
`--ground <#hex>` for a pale logo made for a dark ground (the colour its own
site has under it), `--ink <#hex>` for one drawn black because its page
gives it its colour (that colour). Add `--out <png>` to look before sending. Take them only
from the developer's own pages or Wikimedia Commons, never a logo
collection, and never draw, recolour or put one together. With none to be
had, the initials stand: a company set up for one project often has no logo
of its own, and its owner's isn't its (a municipality's agency or KF does
go by the municipality's). `logo <developer> --remove` takes one away.
