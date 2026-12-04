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
import { isExplorerPath } from "../app/lib/explore-route";
import { categoryTree, findRouteProject, isMainCategory, norwayBounds, projectHref, type Point, type Project } from "../app/lib/data";
import { profileHref } from "../app/lib/profiles";
import { markdownHref } from "../app/lib/project-markdown";
import { collectionGraph, projectGraph, siteGraph } from "../app/lib/structured-data";
import { authorComments, projectComments } from "../app/lib/community";
import { readRouteProject, readSharedProfile } from "../app/lib/server/share";
import { readComments, readCommunity } from "../app/lib/server/community";
import { readUnread, readViews } from "../app/lib/server/unread";
import { readOpenProject, readOpenProjects } from "../app/lib/server/open-data";
import { projectSnapshot, shortPoint } from "../app/lib/server/project-snapshot";
import { authBackHref, loginHref, safeReturnPath } from "../app/lib/account-rules";
import {
  categoriesWithProjects,
  categoryBySlug,
  categoryHeadline,
  categoryHref,
  inCategoryPage,
  inPlacePage,
  parentCategory,
  placeBySlug,
  placeHeadline,
  placeHref,
  placesWithProjects,
} from "../app/lib/landing";
import { filterOpenData, parseOpenDataFilters } from "../app/lib/open-data";
import { extentPoints, placeExtent } from "../app/lib/places";
import { exploreSearch } from "../app/lib/explore-state";
import { collectionRows, collectionSummary, type CollectionLink } from "../app/components/project-collection";
import { searchOf } from "../app/embed/embed-theme";
import type { RootProps } from "../web/document";
import type { PageName } from "../web/pages";
import type { ExploreProps } from "../web/pages/explore";
import type { CollectionProps } from "../web/pages/collection";
import type { EmbedProps } from "../web/pages/embed";
import { perRequest } from "./context";
import type { Metadata } from "./metadata";
import { isMobile } from "./user-agent";

export type PageResult = {
  page: PageName;
  props: Record<string, unknown>;
  metadata: Metadata;
  status?: number;
  /** Its own Cache-Control; pages are the viewer's own otherwise (server/render.tsx). */
  cacheControl?: string;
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

const openDataMetadata: Metadata = {
  title: "Åpne data · Planfri",
  description:
    "Last ned prosjektene på Planfri som GeoJSON eller CSV, hent dem fra et API, eller bygg inn et kart.",
};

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
 * Every explorer view (`/`, `/forslag`, `/prosjekt/<slug>`, `/profil/<name>`):
 * the explorer with what its layout reads (the community, unread marks, the
 * page's comments), and the view's metadata and structured data; any other
 * path is the not-found page in it.
 */
export const explorerPage: Loader = async (c) => {
  const segments = new URL(c.req.url).pathname.split("/").filter(Boolean);
  const [kind, value] = segments;
  const known = isExplorerPath(segments);
  // A project's or a profile's name: a project's slug, now or before a rename.
  const name = known && value !== undefined ? decode(value) : "";
  // One round of queries after the session: what's everyone's (the
  // projects, the page's project and comments) is asked for while it's read.
  const reading = pageSession();
  const views = reading.then((session) => (session ? readViews(session.user.id) : []));
  // Awaited by the reads below; one that fails first mustn't leave it unhandled.
  views.catch(() => {});
  const [session, project, profile, comments, read, unread, snapshot] = await Promise.all([
    reading,
    kind === "prosjekt" && name ? readRouteProject(name) : undefined,
    kind === "profil" && name ? readSharedProfile(name) : undefined,
    // A project's page, or a profile, renders with its comments.
    !name ? null : readComments(kind === "prosjekt" ? { slug: name } : authorComments(name)),
    readCommunity(
      reading.then((session) => ({
        userId: session?.user.id,
        moderator: !!session && moderates(session.user, c.req.raw.headers),
      })),
      { views },
    ),
    reading.then((session) => (session?.user.username ? readUnread(session.user.id, { views }) : null)),
    // The page's project's full record (see `lib/list-project.ts`).
    kind === "prosjekt" && name ? projectSnapshot() : undefined,
  ]);
  const userId = session?.user.id;
  const member = session?.user.username ? userId : undefined;
  const list = !name ? null : kind === "prosjekt" ? (project ? projectComments(project.id) : null) : authorComments(name);
  const page = (metadata: Metadata, more?: Partial<ExploreProps>): PageResult => ({
    page: "explore",
    props: {
      community: read.data,
      // The poll's first read is empty if nothing changed since.
      communityTag: read.etag,
      userId,
      member,
      unread,
      comments: list && comments ? { [list]: comments } : undefined,
      // Its panel renders in full: the list leaves out what only it shows.
      records: project && snapshot ? [snapshot.record(project.id)?.project].filter((item) => !!item) : undefined,
      // Phones get the mobile layout in the first HTML, so it doesn't swap after load.
      mobileHint: isMobile(c.req.header("user-agent")),
      routeProject: project?.id,
      ...more,
    } satisfies ExploreProps,
    metadata,
    status: more?.notFound ? 404 : undefined,
  });

  if (!known || (kind === "prosjekt" && !project)) return page(notFoundMetadata404, { notFound: true });
  if (kind === "forslag") return page(pageMetadata({ title: `Forslag · ${siteName}`, path: "/forslag" }));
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
  return page(pageMetadata({ title: siteName, path: "/" }), { structuredData: siteGraph(siteURL()) });
};

// ---------------------------------------------------------------------------
// Places and categories

/** The projects on a place's or a category's page, by title; not found without any. */
async function collectionProjects(belongs: (project: Project) => boolean) {
  const all = await readOpenProjects();
  const projects = all.filter(belongs).sort((a, b) => a.title.localeCompare(b.title, "nb"));
  if (!projects.length) notFound();
  return { all, projects, summary: collectionSummary(projects) };
}

/**
 * A place's or a category's page: its heading names it in the head and to
 * search engines. The browser gets each project's row, not the project.
 */
function collectionPage({
  heading,
  description,
  path,
  crumbs,
  projects,
  ...props
}: Omit<CollectionProps, "structuredData" | "rows"> & {
  heading: string;
  description: string;
  path: string;
  crumbs: { name: string; path: string }[];
  projects: Project[];
}): PageResult {
  return {
    page: "collection",
    metadata: pageMetadata({ title: `${heading} · ${siteName}`, description, path }),
    props: {
      ...props,
      rows: collectionRows(projects),
      structuredData: collectionGraph({ site: siteURL(), path, title: heading, description, crumbs, projects }),
    } satisfies CollectionProps,
  };
}

/** Links to narrower pages, with how many projects each has; none without any. */
function linkGroup<T>(title: string, items: T[], link: (item: T) => CollectionLink) {
  return items.length ? [{ title, links: items.map(link) }] : [];
}

const place: Loader = async (c) => {
  const found = placeBySlug(c.req.param("slug") ?? "");
  if (!found) notFound();
  const { all, projects, summary } = await collectionProjects((project) => inPlacePage(project, found));
  const withProjects = placesWithProjects(all);
  const county = found.county ? withProjects.find((item) => item.name === found.county) : undefined;
  const path = placeHref(found.name);
  return collectionPage({
    heading: placeHeadline(found.name),
    description: `Byutviklingsprosjekter, vei, bane, kollektiv og sykkel i ${found.name}. ${summary} Se status, når de står ferdige, budsjett og kart.`,
    path,
    crumbs: [...(county ? [{ name: county.name, path: placeHref(county.name) }] : []), { name: found.name, path }],
    title: placeHeadline(found.name),
    intro: `Boliger, byrom, veier, baner og annen infrastruktur som planlegges og bygges i ${found.name}: hvor langt hvert prosjekt har kommet, når det skal stå ferdig og hva det koster.`,
    mapHref: `/?sted=${encodeURIComponent(found.name)}`,
    projects,
    groups: linkGroup(
      `Byer i ${found.name}`,
      withProjects.filter((item) => item.county === found.name),
      (city) => ({
        name: city.name,
        href: placeHref(city.name),
        count: all.filter((project) => inPlacePage(project, city)).length,
      }),
    ),
    others: {
      title: "Andre steder",
      links: withProjects
        .filter((item) => item.name !== found.name)
        .map((item) => ({ name: item.name, href: placeHref(item.name) })),
    },
  });
};

const category: Loader = async (c) => {
  const found = categoryBySlug(c.req.param("slug") ?? "");
  if (!found) notFound();
  const { all, projects, summary } = await collectionProjects((project) => inCategoryPage(project, found));
  const withProjects = categoriesWithProjects(all);
  const main = parentCategory(found);
  const path = categoryHref(found);
  return collectionPage({
    heading: categoryHeadline(found),
    description: `${categoryHeadline(found)}. ${summary} Se status, når de står ferdige, budsjett og kart.`,
    path,
    crumbs: [...(main ? [{ name: main, path: categoryHref(main) }] : []), { name: found, path }],
    title: categoryHeadline(found),
    intro: `Prosjektene innen ${found.toLocaleLowerCase("nb")} som planlegges og bygges i hele Norge: hvor langt hvert har kommet, når det skal stå ferdig og hva det koster.`,
    mapHref: `/?kategori=${encodeURIComponent(found)}`,
    projects,
    showCategory: false,
    groups: linkGroup(
      "Underkategorier",
      isMainCategory(found)
        ? (categoryTree.find((node) => node.name === found)?.subcategories ?? []).filter((sub) =>
            withProjects.includes(sub),
          )
        : [],
      (sub) => ({ name: sub, href: categoryHref(sub), count: all.filter((project) => inCategoryPage(project, sub)).length }),
    ),
    others: {
      title: "Andre kategorier",
      links: withProjects.filter((item) => item !== found).map((item) => ({ name: item, href: categoryHref(item) })),
    },
  });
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
 * Planfri's), so Vercel's CDN keeps each a few minutes.
 */
const embedCacheControl = "public, s-maxage=300, stale-while-revalidate=3600";

/** What neither the embed's map nor its card reads of a project. */
const notEmbedded = [
  "images",
  "imageCredit",
  "imageDate",
  "imageSource",
  "descriptionSource",
  "website",
  "budgetEstimates",
  "yearEstimates",
  "recorded",
  "contributors",
  "related",
] as const satisfies (keyof Project)[];

/**
 * What an embed's map and card read of a project: its shape (rounded), its
 * standing and timeline; not its texts, photos, sources or history.
 */
function embedded(project: Project): Project {
  const shown: Project = {
    ...project,
    image: "",
    description: "",
    developer: "",
    center: shortPoint(project.center),
    geometry: project.geometry.map(shortPoint),
    // Its steps without where their dates are from.
    timeline: project.timeline.map((step) => {
      const shown = { ...step };
      delete shown.source;
      return shown;
    }),
  };
  for (const key of notEmbedded) delete shown[key];
  return shown;
}

const embedMap: Loader = async (c) => {
  const search = searchOf(c.req.queries() as Record<string, string[]>);
  const filters = parseOpenDataFilters(search);
  // What the map draws: no posts either, and no programmes, as in the
  // explorer: their sections are drawn instead.
  const projects = filterOpenData(await readOpenProjects(), filters)
    .filter((project) => !project.programme)
    .map((project) => ({ ...embedded(project), updates: [] }));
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
    props: {
      kind: "map",
      tema: search.get("tema") ?? undefined,
      map: { projects, framePoints, explorerHref: query ? `/?${query}` : "/", site: siteURL() },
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
 * (signedOutRoot).
 */
export const pageRoutes: [path: string, loader: Loader, options?: { signedOut: true }][] = [
  ["/personvern", async () => ({ page: "personvern", props: {}, metadata: privacyMetadata })],
  ["/apne-data", async () => ({ page: "apne-data", props: { site: siteURL() }, metadata: openDataMetadata })],
  ["/sted/:slug", place],
  ["/kategori/:slug", category],
  ["/logg-inn", login],
  ["/konto", account],
  ["/velkommen", welcome],
  ["/embed", embedMap, { signedOut: true }],
  ["/embed/prosjekt/:id", embedProject, { signedOut: true }],
];
