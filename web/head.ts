/**
 * What every page's <head> carries besides its own title and tags, as data:
 * the fonts (their @font-face rules, the CSS variables Tailwind reads, and
 * which files to preload in the HTTP `Link` header), the icons, and the
 * inline scripts that run before the page paints.
 *
 * Changing the type means changing `fonts` below, and the files in
 * web/fonts/, only.
 */
import { themeColors } from "../app/lib/theme";
import { leftSharedKey, ownCookies, ownParam } from "../app/lib/shared-page";
import favicon from "../app/favicon.ico?url";
import icon from "../app/icon.svg?url";

/** A font file's URL in the build, by its name in web/fonts/. */
const fontFiles = import.meta.glob("./fonts/*.woff2", { query: "?url", import: "default", eager: true }) as Record<string, string>;
function font(name: string) {
  const url = fontFiles[`./fonts/${name}.woff2`];
  if (!url) throw new Error(`web/fonts/${name}.woff2 is missing.`);
  return url;
}

// Google Fonts' unicode ranges for each subset, as next/font split them.
const ranges = {
  cyrillicExt: "U+460-52F,U+1C80-1C8A,U+20B4,U+2DE0-2DFF,U+A640-A69F,U+FE2E-FE2F",
  cyrillic: "U+301,U+400-45F,U+490-491,U+4B0-4B1,U+2116",
  greek: "U+370-377,U+37A-37F,U+384-38A,U+38C,U+38E-3A1,U+3A3-3FF",
  symbols: "U+2000-2001,U+2004-2008,U+200A,U+23B8-23BD,U+2500-259F",
  vietnamese:
    "U+102-103,U+110-111,U+128-129,U+168-169,U+1A0-1A1,U+1AF-1B0,U+300-301,U+303-304,U+308-309,U+323,U+329,U+1EA0-1EF9,U+20AB",
  latinExt:
    "U+100-2BA,U+2BD-2C5,U+2C7-2CC,U+2CE-2D7,U+2DD-2FF,U+304,U+308,U+329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C4,U+2113,U+2C60-2C7F,U+A720-A7FF",
  latin:
    "U+0-FF,U+131,U+152-153,U+2BB-2BC,U+2C6,U+2DA,U+2DC,U+304,U+308,U+329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD",
};

type Font = {
  family: string;
  /** The CSS variable globals.css reads (`--font-sans`, `--font-mono`). */
  variable: string;
  /** The weights every file covers, unless a file names its own. */
  weight?: string;
  stretch?: string;
  /** Arial adjusted to the font's metrics, shown until it loads, as next/font did. */
  fallback?: { ascent: string; descent: string; lineGap: string; sizeAdjust: string };
  /** Shown until it loads when there's no adjusted Arial. */
  fallbackFamilies?: string[];
  /** Each file, its weight and the characters it covers; `preload` ones go in the `Link` header. */
  files: { url: string; weight?: string; range?: string; preload?: boolean }[];
};

export const fonts: Font[] = [
  {
    family: "IBM Plex Sans",
    variable: "--font-plex-sans",
    // Trimmed to the weights the site sets (scripts/fonts.ts).
    weight: "400 600",
    stretch: "100%",
    fallback: { ascent: "101.32%", descent: "27.18%", lineGap: "0.0%", sizeAdjust: "101.17%" },
    files: [
      { url: font("plex-sans-cyrillic-ext"), range: ranges.cyrillicExt },
      { url: font("plex-sans-cyrillic"), range: ranges.cyrillic },
      { url: font("plex-sans-greek"), range: ranges.greek },
      { url: font("plex-sans-vietnamese"), range: ranges.vietnamese },
      { url: font("plex-sans-latin-ext"), range: ranges.latinExt },
      { url: font("plex-sans-latin"), range: ranges.latin, preload: true },
    ],
  },
  // Only the project editor's raw input and suggestion diffs use it, so it
  // loads when they show rather than with every page.
  {
    family: "Geist Mono",
    variable: "--font-geist-mono",
    weight: "100 900",
    fallback: { ascent: "74.67%", descent: "21.92%", lineGap: "0.0%", sizeAdjust: "134.59%" },
    files: [
      { url: font("geist-mono-cyrillic-ext"), range: ranges.cyrillicExt },
      { url: font("geist-mono-cyrillic"), range: ranges.cyrillic },
      { url: font("geist-mono-symbols"), range: ranges.symbols },
      { url: font("geist-mono-vietnamese"), range: ranges.vietnamese },
      { url: font("geist-mono-latin-ext"), range: ranges.latinExt },
      { url: font("geist-mono-latin"), range: ranges.latin },
    ],
  },
];

/** The fonts' @font-face rules and variables, for a <style> in the head. */
export const fontCss = fonts
  .map(({ family, variable, weight, stretch, fallback, fallbackFamilies, files }) =>
    [
      ...files.map(
        (file) =>
          `@font-face{font-family:"${family}";font-style:normal;font-weight:${file.weight ?? weight};${stretch ? `font-stretch:${stretch};` : ""}font-display:swap;src:url(${file.url}) format("woff2")${file.range ? `;unicode-range:${file.range}` : ""}}`,
      ),
      ...(fallback
        ? [
            `@font-face{font-family:"${family} Fallback";src:local(Arial);ascent-override:${fallback.ascent};descent-override:${fallback.descent};line-gap-override:${fallback.lineGap};size-adjust:${fallback.sizeAdjust}}`,
          ]
        : []),
      `:root{${variable}:${[`"${family}"`, ...(fallback ? [`"${family} Fallback"`] : []), ...(fallbackFamilies ?? [])].join(", ")}}`,
    ].join("\n"),
  )
  .join("\n");

/** The HTTP `Link` header's font preloads. */
export const fontPreloadHeader = fonts
  .flatMap(({ files }) => files.filter((file) => file.preload))
  .map(({ url }) => `<${url}>; rel=preload; as="font"; crossorigin=""; type="font/woff2"`)
  .join(", ");

/** The site's icons: app/favicon.ico and app/icon.svg (vite.config.mts serves them). */
export const icons = [
  { rel: "icon", href: favicon, sizes: "48x48", type: "image/x-icon" },
  { rel: "icon", href: icon, sizes: "any", type: "image/svg+xml" },
];

/** The browser's own chrome matches the canvas. */
export const viewportMeta = [
  { name: "theme-color", content: themeColors.light, media: "(prefers-color-scheme: light)" },
  { name: "theme-color", content: themeColors.dark, media: "(prefers-color-scheme: dark)" },
  { name: "color-scheme", content: "light dark" },
];

/** Inline scripts that run before the page paints, in this order. */
export const headScripts = [
  // A browser's own page asked for (app/lib/shared-page.ts): the mark comes
  // out of the address. The page everyone shares, in a browser whose
  // cookies make its page its own (signed in, a theme, Lesemodus): its own
  // is asked for instead, before anything paints. Once a page, at most.
  `(()=>{const l=location,p=${JSON.stringify(ownParam)},q=l.search.slice(1).split("&").filter(x=>x),k=q.filter(x=>x.split("=")[0]!==p),at=s=>l.pathname+(s.length?"?"+s.join("&"):"")+l.hash;if(k.length<q.length){history.replaceState(history.state,"",at(k));return}if(!document.documentElement.hasAttribute("data-shared"))return;const o=${JSON.stringify(ownCookies)};if(!document.cookie.split(";").some(c=>o.includes(c.split("=")[0].trim())))return;try{const t=${JSON.stringify(leftSharedKey)};if(Date.now()-Number(sessionStorage.getItem(t))<3e4)return;sessionStorage.setItem(t,String(Date.now()))}catch{}l.replace(at([...k,p+"="]))})()`,
  // How wide a thin scrollbar is here (0 where they overlay), for
  // `px-gutter-scroll`: the same box as a `scroller`'s,
  // off-screen rather than hidden, since hidden boxes get no scrollbar.
  // Where globals.css draws its own (Chromium and Safari with a fine
  // pointer), they are 10px, whether or not the stylesheet has loaded yet.
  `(()=>{const r=document.documentElement;if(matchMedia("(hover:hover) and (pointer:fine)").matches&&CSS.supports("selector(::-webkit-scrollbar)")){r.style.setProperty("--scrollbar-size","10px");return}const d=document.createElement("div");d.style.cssText="position:absolute;top:-200px;width:100px;height:100px;overflow-y:scroll;scrollbar-width:thin;scrollbar-gutter:stable";r.append(d);r.style.setProperty("--scrollbar-size",d.offsetWidth-d.clientWidth+"px");d.remove()})()`,
  // Whether the last input was a press (`data-pointer`) or the keyboard, so
  // focus rings show for the keyboard only. Browsers count focus a script
  // moves as visible after a tap, or after a click on something that doesn't
  // take focus itself. Shortcuts (and a held Cmd for Cmd-click) don't count
  // as the keyboard, nor does Escape: closing what a click opened returns
  // focus to what was clicked, without a ring. The focused element says the
  // same (`data-focus-target`: "pointer" or "keyboard"), which is what the
  // focus rings read (globals.css): read off the page, every switch
  // restyled every element with a ring of its own.
  `(()=>{const r=document.documentElement,a="data-focus-target";let p=!1;const s=(t,v)=>{t instanceof Element&&t.getAttribute(a)!==v&&t.setAttribute(a,v)},o=()=>{const t=document.activeElement;t&&t.hasAttribute(a)&&s(t,p?"pointer":"keyboard")};addEventListener("pointerdown",()=>{if(!p){p=!0;r.setAttribute("data-pointer","");o()}},!0);addEventListener("keydown",e=>{if(p&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&e.key!=="Escape"){p=!1;r.removeAttribute("data-pointer");o()}},!0);addEventListener("focusin",e=>s(e.target,p?"pointer":"keyboard"),!0);addEventListener("focusout",e=>e.target instanceof Element&&e.target.removeAttribute(a),!0)})()`,
  // Browsers with swipe navigation anywhere on the page (Arc Search) take a
  // sideways drag as back or forward unless the page cancels its first move.
  // A sideways start is cancelled everywhere except over a field or a
  // scroller that can still scroll that way, so dragging the map, a sheet or
  // a card never leaves the page. The map claims all of its moves itself
  // (project-map.tsx).
  // The first visit's welcome (welcome-row.tsx) is rendered on the server
  // for everyone; where it has been closed, globals.css hides it from the
  // first paint by this mark, until the list drops it as it hydrates.
  `try{localStorage.getItem("planfri-welcome-dismissed")==="1"&&document.documentElement.setAttribute("data-welcome-dismissed","")}catch{}`,
  `(()=>{let s=null;const o={capture:true,passive:false};addEventListener("touchstart",e=>{const t=e.touches[0];s=e.touches.length===1?{x:t.clientX,y:t.clientY}:null},{capture:true,passive:true});addEventListener("touchmove",e=>{if(!s)return;const t=e.touches[0],dx=t.clientX-s.x,dy=t.clientY-s.y;if(!dx&&!dy)return;s=null;if(!e.cancelable||Math.abs(dx)<=Math.abs(dy))return;for(let n=e.target;n instanceof Element;n=n.parentElement){if(n.matches("input,textarea,select,[contenteditable]"))return;const x=getComputedStyle(n).overflowX;if((x==="auto"||x==="scroll")&&(dx>0?n.scrollLeft>0:n.scrollLeft<n.scrollWidth-n.clientWidth-1))return}e.preventDefault()},o)})()`,
];
