import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isExplorerPath } from "../../lib/explore-route";
import { projectHref } from "../../lib/data";
import { profileHref } from "../../lib/profiles";
import {
  pageMetadata,
  shareDescription,
  shareImagePath,
  siteName,
} from "../../lib/share";
import { readRouteProject, readSharedProfile } from "../../lib/server/share";
import { siteURL } from "../../lib/auth";
import { markdownHref } from "../../lib/project-markdown";
import { projectGraph, siteGraph } from "../../lib/structured-data";
import { JsonLd } from "../../components/json-ld";

// Every explorer URL is this one route, so `next dev` compiles the explorer
// once instead of once per URL shape. The shared layout renders the explorer
// and keeps filters, map position and saved collections across URLs.
type Props = { params: Promise<{ path?: string[] }> };

// Browsers get these after the page, streamed; link previewers, which
// don't run scripts, wait for them in the head.
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { path = [] } = await params;
  const [kind, value] = path;
  if (!isExplorerPath(path)) return {};
  if (kind === "forslag")
    return pageMetadata({ title: `Forslag · ${siteName}`, path: "/forslag" });
  if (kind === "prosjekt") {
    const project = await readRouteProject(decode(value));
    // The not-found page's own, with nothing to preview.
    if (!project) notFound();
    const title = `${project.title} · ${siteName}`;
    const metadata = pageMetadata({
      title,
      description: shareDescription(project),
      path: projectHref(project.id, project.slug),
      image: shareImagePath(project),
      imageAlt: project.title,
      type: "article",
    });
    // The same page as Markdown, for agents.
    return {
      ...metadata,
      alternates: {
        ...metadata.alternates,
        types: { "text/markdown": markdownHref(project) },
      },
    };
  }
  if (kind === "profil") {
    const profile = await readSharedProfile(decode(value));
    if (!profile) return { title: siteName };
    return pageMetadata({
      title: `${profile.username} · ${siteName}`,
      description:
        profile.bio ||
        `${profile.username} sine kommentarer om infrastruktur og byutvikling på ${siteName}.`,
      path: profileHref(profile.username),
      type: "profile",
    });
  }
  return pageMetadata({ title: siteName, path: "/" });
}

function decode(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return "";
  }
}

// The page itself is the explorer, in the layout; this adds only what
// machines read: structured data for a project and the front page.
export default async function ExplorePage({ params }: Props) {
  const { path = [] } = await params;
  if (!isExplorerPath(path)) notFound();
  if (path[0] === "prosjekt") {
    const project = await readRouteProject(decode(path[1]));
    if (!project) notFound();
    return <JsonLd data={projectGraph(project, siteURL())} />;
  }
  if (!path.length) return <JsonLd data={siteGraph(siteURL())} />;
  return null;
}
