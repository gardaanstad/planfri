import type { Metadata, Viewport } from "next";
import { IBM_Plex_Sans } from "next/font/google";
import localFont from "next/font/local";
import { cookies } from "next/headers";
import { memberViewCookie } from "./lib/member-view";
import "./globals.css";
import { parseTheme, themeCookie, themeColors } from "./lib/theme";
import { getPageSession, googleConfigured, siteURL } from "./lib/auth";
import { pageMetadata, siteName } from "./lib/share";
import { isModerator } from "./lib/server/http";
import { devLoginEnabled } from "./lib/server/dev-login";
import { AuthProvider } from "./components/auth-provider";
import TooltipLayer from "./components/tooltip-layer";
import { Toaster } from "./components/toast";
import PressLayer from "./components/press-layer";
import { ThemeColorSync } from "./components/theme-toggle";

const plexSans = IBM_Plex_Sans({
  variable: "--font-plex-sans",
  subsets: ["latin"],
});

// Condensed and mono come from IBM's own builds (app/fonts, the Latin-1
// subsets of @ibm/plex-mono 2.5 and @ibm/plex-sans-condensed 3.0, SIL OFL),
// which are hinted: Google's are not, and at the small sizes these run at
// (labels, tabs) round capitals smudged into the pixel row above them on
// Windows at 100% zoom.

// Headings (the `text-*` heading roles) and tabs.
const plexCondensed = localFont({
  variable: "--font-plex-condensed",
  src: [
    { path: "./fonts/IBMPlexSansCondensed-Medium-Latin1.woff2", weight: "500", style: "normal" },
    { path: "./fonts/IBMPlexSansCondensed-SemiBold-Latin1.woff2", weight: "600", style: "normal" },
  ],
});

// Figures and labels (`text-label`), and code.
const plexMono = localFont({
  variable: "--font-plex-mono",
  src: [
    { path: "./fonts/IBMPlexMono-Regular-Latin1.woff2", weight: "400", style: "normal" },
    { path: "./fonts/IBMPlexMono-Medium-Latin1.woff2", weight: "500", style: "normal" },
  ],
  fallback: ["ui-monospace", "monospace"],
  adjustFontFallback: false,
});

// Read per request: the site's origin comes from the environment.
export function generateMetadata(): Metadata {
  return {
    metadataBase: new URL(siteURL()),
    ...pageMetadata({ title: siteName, path: "/" }),
    // Pages name their own canonical URL; others have none.
    alternates: undefined,
  };
}

async function chosenTheme() {
  return parseTheme((await cookies()).get(themeCookie)?.value);
}
async function memberView() {
  return (await cookies()).get(memberViewCookie)?.value === "1";
}

// The browser's own chrome matches the canvas. Kept static (reading the
// cookie here broke in-place flows such as choosing a username in the
// account panel); ThemeColorSync applies a chosen theme on the client.
export const viewport: Viewport = {
  colorScheme: "light dark",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: themeColors.light },
    { media: "(prefers-color-scheme: dark)", color: themeColors.dark },
  ],
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const [session, theme, viewAsMember] = await Promise.all([
    getPageSession(),
    chosenTheme(),
    memberView(),
  ]);
  return (
    <html
      lang="nb"
      data-theme={theme}
      className={`${plexSans.variable} ${plexCondensed.variable} ${plexMono.variable} h-full bg-canvas font-sans text-ink antialiased`}
      // The scripts below set a variable and an attribute on it before hydration.
      suppressHydrationWarning
    >
      <head>
        {/*
          How wide a thin scrollbar is here (0 where they overlay), for
          `px-gutter-scroll`: the same box as a `scrollbar-thin` scroller's,
          off-screen rather than hidden, since hidden boxes get no scrollbar.
        */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(()=>{const d=document.createElement("div");d.style.cssText="position:absolute;top:-200px;width:100px;height:100px;overflow-y:scroll;scrollbar-width:thin;scrollbar-gutter:stable";document.documentElement.append(d);document.documentElement.style.setProperty("--scrollbar-thin",d.offsetWidth-d.clientWidth+"px");d.remove()})()`,
          }}
        />
        {/*
          Whether the last input was a press (`data-pointer`) or the
          keyboard, so focus rings show for the keyboard only. Browsers
          count focus a script moves as visible after a tap, or after a
          click on something that doesn't take focus itself. Shortcuts
          (and a held Cmd for Cmd-click) don't count as the keyboard, nor
          does Escape: closing what a click opened returns focus to what
          was clicked, without a ring.
        */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(()=>{const r=document.documentElement;addEventListener("pointerdown",()=>r.setAttribute("data-pointer",""),true);addEventListener("keydown",e=>{if(!e.metaKey&&!e.ctrlKey&&!e.altKey&&e.key!=="Escape")r.removeAttribute("data-pointer")},true)})()`,
          }}
        />
        {/*
          Browsers with swipe navigation anywhere on the page (Arc Search)
          take a sideways drag as back or forward unless the page cancels
          its first move. A sideways start is cancelled everywhere except
          over a field or a scroller that can still scroll that way, so
          dragging the map, a sheet or a card never leaves the page. The map
          claims all of its moves itself (project-map.tsx).
        */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(()=>{let s=null;const o={capture:true,passive:false};addEventListener("touchstart",e=>{const t=e.touches[0];s=e.touches.length===1?{x:t.clientX,y:t.clientY}:null},{capture:true,passive:true});addEventListener("touchmove",e=>{if(!s)return;const t=e.touches[0],dx=t.clientX-s.x,dy=t.clientY-s.y;if(!dx&&!dy)return;s=null;if(!e.cancelable||Math.abs(dx)<=Math.abs(dy))return;for(let n=e.target;n instanceof Element;n=n.parentElement){if(n.matches("input,textarea,select,[contenteditable]"))return;const x=getComputedStyle(n).overflowX;if((x==="auto"||x==="scroll")&&(dx>0?n.scrollLeft>0:n.scrollLeft<n.scrollWidth-n.clientWidth-1))return}e.preventDefault()},o)})()`,
          }}
        />
      </head>
      <body className="flex min-h-full flex-col bg-canvas text-ink">
        <AuthProvider
          initialUser={session?.user ?? null}
          isModerator={!!session && isModerator(session.user)}
          initialMemberView={viewAsMember}
          googleEnabled={googleConfigured()}
          devLogin={devLoginEnabled()}
        >
          {children}
        </AuthProvider>
        <TooltipLayer />
        <Toaster />
        <PressLayer />
        <ThemeColorSync />
      </body>
    </html>
  );
}
