/**
 * The site's pages: for each path, what Next's layouts and page.tsx files
 * read on the server, as props for a page component in web/pages/ and the
 * metadata for its head. server/render.tsx renders the result.
 *
 * Each loader mirrors a Next file: keep them in step until Next.js is
 * removed (docs/vite-migration.md).
 */
import type { Context } from "hono";
import type { Metadata } from "next";
import { cookies, headers } from "../shims/next/headers";
import { notFound, redirect } from "../shims/next/navigation";
import { getPageSession, googleConfigured, siteURL } from "../app/lib/auth";
import { parseTheme, themeCookie } from "../app/lib/theme";
import { memberViewCookie } from "../app/lib/member-view";
import { isModerator, moderates } from "../app/lib/server/http";
import { devLoginEnabled } from "../app/lib/server/dev-login";
import { pageMetadata, shareDescription, shareImagePath, siteName } from "../app/lib/share";
import { isExplorerPath } from "../app/lib/explore-route";
import { categoryTree, isMainCategory, norwayBounds, projectHref, type Point } from "../app/lib/data";
import { profileHref } from "../app/lib/profiles";
import { markdownHref } from "../app/lib/project-markdown";
import { collectionGraph, projectGraph, siteGraph } from "../app/lib/structured-data";
import { parseCommentList, projectComments, type CommentList } from "../app/lib/community";
import { readRouteProject, readSharedProfile } from "../app/lib/server/share";
import { readComments, readCommunity } from "../app/lib/server/community";
import { readUnread } from "../app/lib/server/unread";
import { readOpenProject, readOpenProjects } from "../app/lib/server/open-data";
import { authBackHref, loginHref, safeReturnPath } from "../app/lib/account-rules";
import {
  categoriesWithProjects,
  categoryBySlug,
  categoryHref,
  inCategoryPage,
  inPlacePage,
  parentCategory,
  placeBySlug,
  placeHref,
  placesWithProjects,
} from "../app/lib/landing";
import { filterOpenData, parseOpenDataFilters } from "../app/lib/open-data";
import { extentPoints, placeExtent } from "../app/lib/places";
import { exploreSearch } from "../app/lib/explore-state";
import { collectionSummary } from "../app/components/project-collection";
import { searchOf } from "../app/embed/embed-theme";
import { metadata as notFoundMetadata } from "../app/not-found";
import { metadata as privacyMetadata } from "../app/personvern/page";
import { metadata as openDataMetadata } from "../app/apne-data/page";
import type { RootProps } from "../web/document";
import type { PageName } from "../web/pages";
import type { ExploreProps } from "../web/pages/explore";
import type { CollectionProps } from "../web/pages/collection";
import type { EmbedProps } from "../web/pages/embed";
import { isMobile } from "./user-agent";

export type PageResult = {
  page: PageName;
  props: Record<string, unknown>;
  metadata: Metadata;
  status?: number;
};

type Loader = (c: Context) => Promise<PageResult>;

/** app/layout.tsx: the session, the chosen theme and the member view. */
export async function loadRoot(): Promise<RootProps> {
  const [session, jar] = await Promise.all([getPageSession(), cookies()]);
  return {
    user: session?.user ?? null,
    isModerator: !!session && isModerator(session.user),
    memberView: jar.get(memberViewCookie)?.value === "1",
    googleEnabled: googleConfigured(),
    devLogin: devLoginEnabled(),
    theme: parseTheme(jar.get(themeCookie)?.value),
  };
}

/** app/layout.tsx's `generateMetadata`, read per request for the origin. */
export function rootMetadata(): Metadata {
  return {
    metadataBase: new URL(siteURL()),
    ...pageMetadata({ title: siteName, path: "/" }),
    // Pages name their own canonical URL; others have none.
    alternates: undefined,
  };
}

/** The not-found page, alone, or in the explorer's layout on its paths. */
export const notFoundMetadata404: Metadata = { ...notFoundMetadata, robots: { index: false } };

function decode(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return "";
  }
}

// ---------------------------------------------------------------------------
// The explorer: app/(explore)/layout.tsx, [[...path]]/page.tsx and proxy.ts

/** app/(explore)/layout.tsx's reads; `notFound` renders the not-found page in it. */
async function exploreLayout(c: Context, segments: string[]) {
  const session = await getPageSession();
  const userId = session?.user.id;
  const member = session?.user.username ? userId : undefined;
  const requestHeaders = await headers();
  // A project's page, or a profile, renders with its comments (proxy.ts named
  // them in a header, as layouts can't read the path). A project's address
  // is its slug, now or before a rename.
  const [kind, value] = segments;
  let list: CommentList | null = null;
  if (segments.length === 2 && (kind === "prosjekt" || kind === "profil")) {
    try {
      list = parseCommentList(`${kind === "prosjekt" ? "project" : "author"}:${decodeURIComponent(value)}`);
    } catch {
      // A malformed path renders without comments, and then its not-found page.
    }
  }
  const routeProject = list?.startsWith("project:")
    ? (await readRouteProject(list.slice("project:".length)))?.id
    : undefined;
  if (routeProject) list = projectComments(routeProject);
  const [community, unread, comments] = await Promise.all([
    readCommunity(userId, !!session && moderates(session.user, requestHeaders)),
    member ? readUnread(member) : null,
    list ? readComments(list) : null,
  ]);
  return {
    community,
    userId,
    member,
    unread,
    comments: list && comments ? { [list]: comments } : undefined,
    // Phones get the mobile layout in the first HTML, so it doesn't swap after load.
    mobileHint: isMobile(c.req.header("user-agent")),
    routeProject,
  } satisfies ExploreProps;
}

const explore: Loader = async (c) => {
  const segments = new URL(c.req.url).pathname.split("/").filter(Boolean);
  const layout = await exploreLayout(c, segments);
  const missing = (): PageResult => ({
    page: "explore",
    props: { ...layout, notFound: true },
    metadata: notFoundMetadata404,
    status: 404,
  });
  if (!isExplorerPath(segments)) return missing();
  const [kind, value] = segments;
  const page = (metadata: Metadata, structuredData?: unknown): PageResult => ({
    page: "explore",
    props: { ...layout, structuredData },
    metadata,
  });
  if (kind === "forslag") return page(pageMetadata({ title: `Forslag · ${siteName}`, path: "/forslag" }));
  if (kind === "prosjekt") {
    const project = await readRouteProject(decode(value));
    if (!project) return missing();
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
      projectGraph(project, siteURL()),
    );
  }
  if (kind === "profil") {
    const profile = await readSharedProfile(decode(value));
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
  return page(pageMetadata({ title: siteName, path: "/" }), siteGraph(siteURL()));
};

// ---------------------------------------------------------------------------
// Places and categories: app/sted/[slug] and app/kategori/[slug]

const place: Loader = async (c) => {
  const found = placeBySlug(c.req.param("slug") ?? "");
  if (!found) notFound();
  const all = await readOpenProjects();
  const projects = all
    .filter((project) => inPlacePage(project, found))
    .sort((a, b) => a.title.localeCompare(b.title, "nb"));
  if (!projects.length) notFound();
  const titleOf = (name: string) => `Infrastruktur og byutvikling i ${name}`;
  const descriptionOf = (name: string, summary: string) =>
    `${summary} Følg vei, bane, kollektiv, sykkel og byutvikling i ${name}: status, år, budsjett og kart.`;
  const withProjects = placesWithProjects(all);
  const county = found.county ? withProjects.find((item) => item.name === found.county) : undefined;
  const cities = withProjects.filter((item) => item.county === found.name);
  const summary = collectionSummary(projects);
  return {
    page: "collection",
    metadata: pageMetadata({
      title: `${titleOf(found.name)} · ${siteName}`,
      description: descriptionOf(found.name, summary),
      path: placeHref(found.name),
    }),
    props: {
      kicker: county
        ? { text: "By i", link: { name: county.name, href: placeHref(county.name) } }
        : { text: found.kind === "county" ? "Fylke" : "By" },
      title: found.name,
      intro: `${summary} Her er prosjektene innen samferdsel, byutvikling og annen infrastruktur i ${found.name} som følges på ${siteName}.`,
      mapHref: `/?sted=${encodeURIComponent(found.name)}`,
      projects,
      groups: cities.length
        ? [
            {
              title: `Byer i ${found.name}`,
              links: cities.map((city) => ({
                name: city.name,
                href: placeHref(city.name),
                count: all.filter((project) => inPlacePage(project, city)).length,
              })),
            },
          ]
        : [],
      others: {
        title: "Andre steder",
        links: withProjects
          .filter((item) => item.name !== found.name)
          .map((item) => ({ name: item.name, href: placeHref(item.name) })),
      },
      structuredData: collectionGraph({
        site: siteURL(),
        path: placeHref(found.name),
        title: titleOf(found.name),
        description: descriptionOf(found.name, summary),
        crumbs: [
          ...(county ? [{ name: county.name, path: placeHref(county.name) }] : []),
          { name: found.name, path: placeHref(found.name) },
        ],
        projects,
      }),
    } satisfies CollectionProps,
  };
};

const category: Loader = async (c) => {
  const found = categoryBySlug(c.req.param("slug") ?? "");
  if (!found) notFound();
  const all = await readOpenProjects();
  const projects = all
    .filter((project) => inCategoryPage(project, found))
    .sort((a, b) => a.title.localeCompare(b.title, "nb"));
  if (!projects.length) notFound();
  const titleOf = (name: string) => `${name}: prosjekter i Norge`;
  const descriptionOf = (name: string, summary: string) =>
    `${summary} Prosjekter innen ${name.toLocaleLowerCase("nb")} i hele Norge: status, år, budsjett og kart.`;
  const withProjects = categoriesWithProjects(all);
  const main = parentCategory(found);
  const subcategories = isMainCategory(found)
    ? (categoryTree.find((node) => node.name === found)?.subcategories ?? []).filter((sub) =>
        withProjects.includes(sub),
      )
    : [];
  const summary = collectionSummary(projects);
  return {
    page: "collection",
    metadata: pageMetadata({
      title: `${titleOf(found)} · ${siteName}`,
      description: descriptionOf(found, summary),
      path: categoryHref(found),
    }),
    props: {
      kicker: main ? { text: "Kategori i", link: { name: main, href: categoryHref(main) } } : { text: "Kategori" },
      title: found,
      intro: `${summary} Her er prosjektene innen ${found.toLocaleLowerCase("nb")} i hele Norge som følges på ${siteName}.`,
      mapHref: `/?kategori=${encodeURIComponent(found)}`,
      projects,
      showCategory: false,
      groups: subcategories.length
        ? [
            {
              title: "Underkategorier",
              links: subcategories.map((sub) => ({
                name: sub,
                href: categoryHref(sub),
                count: all.filter((project) => inCategoryPage(project, sub)).length,
              })),
            },
          ]
        : [],
      others: {
        title: "Andre kategorier",
        links: withProjects.filter((item) => item !== found).map((item) => ({ name: item, href: categoryHref(item) })),
      },
      structuredData: collectionGraph({
        site: siteURL(),
        path: categoryHref(found),
        title: titleOf(found),
        description: descriptionOf(found, summary),
        crumbs: [...(main ? [{ name: main, path: categoryHref(main) }] : []), { name: found, path: categoryHref(found) }],
        projects,
      }),
    } satisfies CollectionProps,
  };
};

// ---------------------------------------------------------------------------
// Accounts: app/logg-inn, app/konto, app/velkommen

const login: Loader = async (c) => {
  const next = safeReturnPath(c.req.query("next"));
  const reauth = !!c.req.query("reauth");
  const session = await getPageSession();
  if (session && !reauth) redirect(session.user.username ? next : authBackHref(next));
  return {
    page: "logg-inn",
    metadata: { title: "Logg inn · Planfri" },
    props: { next, back: authBackHref(next), error: !!c.req.query("error"), reauth },
  };
};

const account: Loader = async () => {
  const session = await getPageSession();
  if (!session) redirect(loginHref("/konto"));
  // The explorer asks for a username first.
  if (!session.user.username) redirect("/");
  return { page: "konto", metadata: { title: "Innstillinger · Planfri" }, props: { user: session.user } };
};

/** Former onboarding page: a username is now chosen over the page itself. */
const welcome: Loader = async (c) => redirect(authBackHref(safeReturnPath(c.req.query("next"))));

// ---------------------------------------------------------------------------
// Embeds: app/embed and app/embed/prosjekt/[id]

const embedMap: Loader = async (c) => {
  const search = searchOf(c.req.queries() as Record<string, string[]>);
  const filters = parseOpenDataFilters(search);
  const projects = filterOpenData(await readOpenProjects(), filters).map(
    // What the map draws: no texts, photos or posts.
    (project) => ({ ...project, image: "", images: undefined, description: "", updates: [] }),
  );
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
    props: {
      kind: "map",
      tema: search.get("tema") ?? undefined,
      map: { projects, framePoints, explorerHref: query ? `/?${query}` : "/", site: siteURL() },
    } satisfies EmbedProps,
  };
};

const embedProject: Loader = async (c) => {
  // The raw segment, decoded here as the Next page did.
  const id = new URL(c.req.url).pathname.split("/").pop() ?? "";
  let decoded = id;
  try {
    decoded = decodeURIComponent(id);
  } catch {
    // Read as it came.
  }
  const found = await readOpenProject(decoded);
  if (!found) notFound();
  // Only what the card shows: the photos and posts stay on Planfri.
  const shown = { ...found, image: "", images: undefined, description: "" };
  return {
    page: "embed",
    metadata: { title: `${found.title} · Planfri`, robots: { index: false } },
    props: { kind: "project", tema: c.req.query("tema"), project: { project: shown, site: siteURL() } } satisfies EmbedProps,
  };
};

// ---------------------------------------------------------------------------

/** Paths and their pages; anything else is the explorer's, or not found there. */
export const pageRoutes: [path: string, loader: Loader][] = [
  ["/personvern", async () => ({ page: "personvern", props: {}, metadata: privacyMetadata })],
  ["/apne-data", async () => ({ page: "apne-data", props: { site: siteURL() }, metadata: openDataMetadata })],
  ["/sted/:slug", place],
  ["/kategori/:slug", category],
  ["/logg-inn", login],
  ["/konto", account],
  ["/velkommen", welcome],
  ["/embed", embedMap],
  ["/embed/prosjekt/:id", embedProject],
];

export const explorerPage = explore;
