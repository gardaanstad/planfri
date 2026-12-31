/**
 * The site's pages: for each path, what it reads on the server, as props
 * for a page component in web/pages/ and the metadata for its head.
 * server/render.tsx renders the result.
 */
import type { Context } from "hono";
import { cookies } from "../shims/next/headers";
import { notFound, redirect } from "../shims/next/navigation";
import { getPageSession, googleConfigured, siteURL } from "../app/lib/auth";
import { parseTheme, themeCookie } from "../app/lib/theme";
import { memberViewCookie } from "../app/lib/member-view";
import { isModerator, moderates } from "../app/lib/server/http";
import { devLoginEnabled } from "../app/lib/server/dev-login";
import { pageMetadata, shareDescription, shareImagePath, siteName } from "../app/lib/share";
import { isExplorerPath, mapPath } from "../app/lib/explore-route";
import { readingAsked, readingCookie } from "../app/components/reading-mode";
import { entryDescription, entryHeadline, entryOf, gathers, readEntry, type Entry } from "../app/lib/entries";
import { categoryHref, placeHref } from "../app/lib/landing";
import {
  findRouteProject,
  norwayBounds,
  projectHref,
  type Point,
} from "../app/lib/data";
import { profileHref } from "../app/lib/profiles";
import { markdownHref } from "../app/lib/project-markdown";
import { collectionGraph, projectGraph, siteGraph } from "../app/lib/structured-data";
import { authorComments, projectComments } from "../app/lib/community";
import { readRouteProject, readSharedProfile } from "../app/lib/server/share";
import { readComments, readCommunity, readMember, unreadOf } from "../app/lib/server/community";
import { readOpenProject, readOpenProjects } from "../app/lib/server/open-data";
import { projectSnapshot } from "../app/lib/server/project-snapshot";
import { embedded, embedList, embedListUrl } from "../app/lib/server/embed-list";
import { encodeList, firstPartUrl, listUrl } from "../app/lib/project-wire";
import { withProgrammes } from "../app/lib/programmes";
import { firstProjects, opensUnfiltered } from "../app/lib/server/first-projects";
import { authBackHref, loginHref, safeReturnPath } from "../app/lib/account-rules";
import { parseOpenDataFilters } from "../app/lib/open-data";
import { extentPoints, placeExtent } from "../app/lib/places";
import { exploreSearch, parseExploreState } from "../app/lib/explore-state";
import { searchOf } from "../app/embed/embed-theme";
import type { RootProps } from "../web/document";
import type { PageName } from "../web/pages";
import type { ExploreProps } from "../web/pages/explore";
import type { EmbedProps } from "../web/pages/embed";
import { perRequest } from "./context";
import type { Metadata } from "./metadata";
import { pageIsPhone, sharedHeaders } from "./shared-page";
import { stillMarks, stillScript } from "../app/lib/server/map-still";
import type { ListProject } from "../app/lib/data";
import { liveUpdates } from "../app/lib/server/live";
import { osloDay } from "../app/lib/consultations";

export type PageResult = {
  page: PageName;
  props: Record<string, unknown>;
  metadata: Metadata;
  status?: number;
  /** Its own Cache-Control; pages are the viewer's own otherwise (server/render.tsx). */
  cacheControl?: string;
  /** The request headers a cache tells its answers apart by, besides the address. */
  vary?: string;
  /** Headers for the CDN alone (lib/server/cdn.ts): its own Cache-Control, the page's tags. */
  edgeHeaders?: Record<string, string>;
  /**
   * Props the browser reads from an address of their own rather than the
   * page's data, by name: what's the same for everyone and kept for good,
   * so a page seen again doesn't bring it again (server/render.tsx).
   */
  external?: Record<string, string>;
  /** What the page reads as soon as it's live: asked for once its code is in (web/entry-client.tsx). */
  next?: string[];
  /**
   * What machines read of the page (JSON-LD, see `lib/structured-data.ts`):
   * written into its HTML beside the page, not rendered by it, so it isn't
   * sent again in the page's data to hydrate with.
   */
  structuredData?: unknown;
  /**
   * A script that runs as the page's head comes in, before its stylesheets
   * (which hold up any script after them): the map's still asks for its
   * picture there (lib/map-still.ts).
   */
  headScript?: string;
};

type Loader = (c: Context) => Promise<PageResult>;

/**
 * The request's session, read once however often it's asked for: by the
 * root's props and by the page's loader (`getPageSession`'s React `cache()`
 * memoizes only in server components, which this site doesn't have).
 */
const pageSession = perRequest(getPageSession);

/** What every page's document reads: the session, the chosen theme and the member view. */
export async function loadRoot(): Promise<RootProps> {
  const [session, jar] = await Promise.all([pageSession(), cookies()]);
  return {
    user: session?.user ?? null,
    isModerator: !!session && isModerator(session.user),
    memberView: jar.get(memberViewCookie)?.value === "1",
    googleEnabled: googleConfigured(),
    devLogin: devLoginEnabled(),
    theme: parseTheme(jar.get(themeCookie)?.value),
  };
}

/**
 * The root's props as anyone sees them, without the request's cookies: for
 * pages shared caches keep (the embeds), which must not differ by viewer.
 */
export function signedOutRoot(): RootProps {
  return {
    user: null,
    isModerator: false,
    memberView: false,
    googleEnabled: googleConfigured(),
    devLogin: devLoginEnabled(),
    theme: undefined,
  };
}

/** Every page's metadata, under its own; read per request for the origin. */
export function rootMetadata(): Metadata {
  return {
    metadataBase: new URL(siteURL()),
    ...pageMetadata({ title: siteName, path: "/" }),
    // Pages name their own canonical URL; others have none.
    alternates: undefined,
  };
}

/** The not-found page, alone, or in the explorer's layout on its paths. */
// The metadata of the pages without data of their own (web/pages/not-found,
// personvern, apne-data). Kept here rather than beside each component: a
// page module exporting more than its component isn't a Fast Refresh
// boundary, so an edit to what it imports (app/lib/ui.ts) reloaded the page.

// Nothing here to preview.
const notFoundMetadata: Metadata = {
  title: "Fant ikke siden · Planfri",
  description: null,
  openGraph: null,
  twitter: null,
};

const privacyMetadata = pageMetadata({
  title: "Personvern · Planfri",
  description: "Hva Planfri lagrer om deg, hvorfor, og hvordan du får det slettet.",
  path: "/personvern",
});

const openDataMetadata = pageMetadata({
  title: "Åpne data · Planfri",
  description:
    "Last ned prosjektene på Planfri som GeoJSON eller CSV, hent dem fra et API, eller bygg inn et kart.",
  path: "/apne-data",
});

export const notFoundMetadata404: Metadata = { ...notFoundMetadata, robots: { index: false } };

/** A path segment decoded, or `fallback` if it's malformed. */
function decode(value: string, fallback = "") {
  try {
    return decodeURIComponent(value);
  } catch {
    return fallback;
  }
}

// ---------------------------------------------------------------------------
// The explorer

/**
 * The trail to an entry, for search engines: a city's county before it, a
 * subcategory's main before it.
 */
function entryCrumbs(entry: Entry) {
  const own = { name: entry.title, path: entry.path };
  if (entry.kind === "place" && entry.county)
    return [{ name: entry.county.name, path: placeHref(entry.county.name) }, own];
  if (entry.kind === "category" && entry.parent)
    return [{ name: entry.parent, path: categoryHref(entry.parent) }, own];
  return [own];
}

/**
 * Every explorer view (`/`, `/forslag`, `/prosjekt/<slug>`,
 * `/profil/<name>`, an entry such as `/utvikler/<navn>` or `/sted/<navn>`):
 * the explorer with what its layout reads (the community, unread marks, the
 * page's comments), and the view's metadata and structured data; any other
 * path, or an entry nothing names, is the not-found page in it.
 */
export const explorerPage = async (c: Context, shared = false): Promise<PageResult> => {
  const segments = new URL(c.req.url).pathname.split("/").filter(Boolean);
  const [kind, value] = segments;
  const known = isExplorerPath(segments);
  const entryRef = known ? entryOf(segments) : undefined;
  // A project's or a profile's name: a project's slug, now or before a rename.
  // Usernames are kept in lower case, however an address writes one.
  const decoded = known && !entryRef && value !== undefined ? decode(value) : "";
  const name = kind === "profil" ? decoded.toLowerCase() : decoded;
  // One round trip after the session, the member's own in one batch:
  // what's everyone's (the projects, the page's project and comments) is
  // asked for while it's read.
  const reading = pageSession();
  const own = reading.then((session) =>
    session
      ? readMember(
          { userId: session.user.id, moderator: moderates(session.user, c.req.raw.headers) },
          { unread: !!session.user.username },
        )
      : null,
  );
  // Awaited by the reads below; one that fails first mustn't leave it unhandled.
  own.catch(() => {});
  const [session, project, profile, comments, read, unread, snapshot, all, jar] = await Promise.all([
    reading,
    kind === "prosjekt" && name ? readRouteProject(name) : undefined,
    kind === "profil" && name ? readSharedProfile(name) : undefined,
    // A project's page, or a profile, renders with its comments.
    !name ? null : readComments(kind === "prosjekt" ? { slug: name } : authorComments(name)),
    readCommunity({}, { member: own }),
    Promise.all([own, projectSnapshot()]).then(([read, snapshot]) => (read ? unreadOf(read, snapshot) : null)),
    // The page's project's full record (see `lib/list-project.ts`).
    kind === "prosjekt" && name ? projectSnapshot() : undefined,
    // What an entry gathers.
    entryRef ? readOpenProjects() : undefined,
    cookies(),
  ]);
  const entry = entryRef && all ? readEntry(entryRef, all) : undefined;
  // As Cloudflare reads the device, whose copy of a shared page this is.
  const phone = pageIsPhone(c.req.raw.headers);
  const search = new URL(c.req.url).searchParams;
  const asReader = readingAsked(jar.get(readingCookie)?.value);
  // The map and a project's page open with the projects they draw, the rest
  // to follow; pages that gather or filter them wait for them all.
  const first =
    (kind === undefined || project) && !asReader && opensUnfiltered(search)
      ? firstProjects(read.data.projects, read.rest.activity, project?.id)
      : undefined;
  // Close in, shapes are read whole at once, not roughly first.
  const whole = (parseExploreState(search).view?.zoom ?? 0) > 10;
  const userId = session?.user.id;
  const member = session?.user.username ? userId : undefined;
  const list = !name ? null : kind === "prosjekt" ? (project ? projectComments(project.id) : null) : authorComments(name);
  const page = (
    metadata: Metadata,
    { structuredData, ...more }: Partial<ExploreProps> & { structuredData?: unknown } = {},
  ): PageResult => ({
    page: "explore",
    props: {
      community: read.rest,
      projects: first ? encodeList(first.projects) : read.wire,
      list: read.list,
      toCome: first?.toCome,
      whole: (first && whole) || undefined,
      // The poll's first read is empty if nothing changed since.
      communityTag: read.etag,
      userId,
      member,
      unread,
      comments: list && comments ? { [list]: comments } : undefined,
      // Its panel renders in full: the list leaves out what only it shows.
      records: project && snapshot ? [snapshot.record(project.id)?.project].filter((item) => !!item) : undefined,
      // Phones get the mobile layout in the first HTML, so it doesn't swap after load.
      mobileHint: phone,
      day: osloDay(Date.now()),
      // Lesemodus, chosen in this browser: rendered so, the map not loaded.
      reading: asReader,
      shared: shared || undefined,
      live: liveUpdates || undefined,
      routeProject: project?.id,
      ...more,
    } satisfies ExploreProps,
    metadata,
    structuredData,
    status: more.notFound ? 404 : undefined,
    // The projects from their own address, kept by the browser and the CDN
    // until one changes: a page seen again brings only what's the viewer's.
    ...(first ? { next: [whole ? listUrl(read.list) : firstPartUrl(read.list)] } : { external: { projects: listUrl(read.list) } }),
    // The page everyone shares, kept by the CDN; not a page that isn't there.
    ...(shared && !more.notFound && sharedHeaders({ projectId: project?.id, profile: kind === "profil" })),
  });

  if (!known || (kind === "prosjekt" && !project) || (entryRef && !entry))
    return page(notFoundMetadata404, { notFound: true });
  if (kind === "forslag") return page(pageMetadata({ title: `Forslag · ${siteName}`, path: "/forslag" }));
  if (entry) {
    const title = entryHeadline(entry);
    const description = entryDescription(entry);
    const gathered = gathers(entry) ? entry.projects : [];
    return page(pageMetadata({ title: `${title} · ${siteName}`, description, path: entry.path }), {
      structuredData: collectionGraph({
        site: siteURL(),
        path: entry.path,
        title,
        description,
        crumbs: entryCrumbs(entry),
        projects: gathered,
      }),
    });
  }
  if (project) {
    const metadata = pageMetadata({
      title: `${project.title} · ${siteName}`,
      description: shareDescription(project),
      path: projectHref(project.id, project.slug),
      image: shareImagePath(project),
      imageAlt: project.title,
      type: "article",
    });
    // The same page as Markdown, for agents.
    return page(
      { ...metadata, alternates: { ...metadata.alternates, types: { "text/markdown": markdownHref(project) } } },
      { structuredData: projectGraph(project, siteURL()) },
    );
  }
  if (kind === "profil") {
    if (!profile) return page({ title: siteName });
    return page(
      pageMetadata({
        title: `${profile.username} · ${siteName}`,
        description:
          profile.bio || `${profile.username} sine kommentarer om infrastruktur og byutvikling på ${siteName}.`,
        path: profileHref(profile.username),
        type: "profile",
      }),
    );
  }
  // The map's own address opens on Norway, as its still shows it, unless
  // the query says otherwise or Lesemodus puts the map away.
  const still = !new URL(c.req.url).search && !asReader;
  return {
    ...page(pageMetadata({ title: siteName, path: mapPath }), {
      structuredData: siteGraph(siteURL()),
      // All of those the map will draw, though the page opens with a few.
      ...(still && {
        still: (projects: ListProject[]) =>
          stillMarks(first ? withProgrammes(read.data.projects).filter((project) => !project.programme) : projects, phone, read.list),
      }),
    }),
    ...(still && { headScript: stillScript(phone) }),
  };
};

// ---------------------------------------------------------------------------
// Accounts: /logg-inn, /konto, /velkommen

const login: Loader = async (c) => {
  const next = safeReturnPath(c.req.query("next"));
  const reauth = !!c.req.query("reauth");
  const session = await pageSession();
  if (session && !reauth) redirect(session.user.username ? next : authBackHref(next));
  return {
    page: "logg-inn",
    metadata: { title: "Logg inn · Planfri" },
    props: { next, back: authBackHref(next), error: !!c.req.query("error"), reauth },
  };
};

const account: Loader = async () => {
  const session = await pageSession();
  if (!session) redirect(loginHref("/konto"));
  // The explorer asks for a username first.
  if (!session.user.username) redirect("/");
  return { page: "konto", metadata: { title: "Innstillinger · Planfri" }, props: { user: session.user } };
};

/** Former onboarding page: a username is now chosen over the page itself. */
const welcome: Loader = async (c) => redirect(authBackHref(safeReturnPath(c.req.query("next"))));

// ---------------------------------------------------------------------------
// Embeds: /embed and /embed/prosjekt/<id>

/**
 * Embeds render as anyone sees them (other sites' frames get no cookies of
 * Planfri's), so the CDN and browsers keep each five minutes, and the CDN
 * serves it an hour more while it reads it anew.
 */
const embedCacheControl = "public, max-age=300, stale-while-revalidate=3600";

const embedMap: Loader = async (c) => {
  const search = searchOf(c.req.queries() as Record<string, string[]>);
  const filters = parseOpenDataFilters(search);
  const list = await embedList(search);
  const { projects } = list;
  const { bounds, place } = filters;
  const extent = place ? placeExtent(place) : undefined;
  const framePoints: Point[] | undefined = bounds
    ? [
        [bounds.south, bounds.west],
        [bounds.north, bounds.east],
      ]
    : extent
      ? extentPoints(extent)
      : projects.length
        ? undefined
        : norwayBounds;
  // The explorer opens on the same filters, framed on the place.
  const explore = new URLSearchParams(
    exploreSearch({
      query: filters.query,
      status: filters.status,
      category: filters.category,
      sort: "current",
      view: bounds
        ? {
            center: [(bounds.south + bounds.north) / 2, (bounds.west + bounds.east) / 2],
            // About as close as frames the box in a window 1000px wide.
            zoom: Math.min(16, Math.max(4, Math.floor(Math.log2((360 * 4) / (bounds.east - bounds.west))))),
          }
        : null,
    }),
  );
  if (place) explore.set("sted", place);
  const query = explore.toString().replaceAll("%2C", ",");
  return {
    page: "embed",
    metadata: { title: "Prosjektkart · Planfri", robots: { index: false } },
    cacheControl: embedCacheControl,
    // The projects from their own address, kept by browsers and the CDN
    // until one changes.
    external: { projects: embedListUrl(search, list) },
    props: {
      kind: "map",
      tema: search.get("tema") ?? undefined,
      projects,
      map: {
        framePoints,
        explorerHref: query ? `${mapPath}?${query}` : mapPath,
        site: siteURL(),
      },
    } satisfies EmbedProps,
  };
};

const embedProject: Loader = async (c) => {
  // The raw segment, decoded (or read as it came).
  const id = new URL(c.req.url).pathname.split("/").pop() ?? "";
  // Its page's slug, as every other route takes, or its id.
  const key = decode(id, id);
  const found =
    (await readOpenProject(key)) ??
    findRouteProject(key, await readOpenProjects()) ??
    null;
  if (!found) notFound();
  // Only what the card shows: the photos stay on Planfri; its posts mark
  // its timeline.
  return {
    page: "embed",
    metadata: { title: `${found.title} · Planfri`, robots: { index: false } },
    cacheControl: embedCacheControl,
    props: {
      kind: "project",
      tema: c.req.query("tema"),
      project: { project: embedded(found), site: siteURL() },
    } satisfies EmbedProps,
  };
};

// ---------------------------------------------------------------------------

/**
 * Paths and their pages; anything else is the explorer's, or not found
 * there. `signedOut` pages render without the session or cookies
 * (signedOutRoot); `early` ones send their headers first.
 */
export const pageRoutes: [
  path: string,
  loader: Loader,
  options?: {
    signedOut?: true;
    /**
     * Always there: its headers go out first, these (server/early.ts). The
     * same page and Cache-Control as its loader gives.
     */
    early?: Pick<PageResult, "page" | "cacheControl">;
  },
][] = [
  ["/personvern", async () => ({ page: "personvern", props: {}, metadata: privacyMetadata }), { early: { page: "personvern" } }],
  [
    "/apne-data",
    async () => ({ page: "apne-data", props: { site: siteURL() }, metadata: openDataMetadata }),
    { early: { page: "apne-data" } },
  ],
  ["/logg-inn", login],
  ["/konto", account],
  ["/velkommen", welcome],
  ["/embed", embedMap, { signedOut: true, early: { page: "embed", cacheControl: embedCacheControl } }],
  ["/embed/prosjekt/:id", embedProject, { signedOut: true }],
];
