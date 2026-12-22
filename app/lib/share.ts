import type { Metadata } from "../../server/metadata";
import {
  finishYear,
  formatBudget,
  isMainCategory,
  projectPlace,
  statuses,
  type Project,
} from "./data";
import { sentencesOf } from "./sentences";

/** What a link to the site reads as where it's shared. */
export const siteName = "Planfri";
export const siteDescription =
  "Følg og diskuter infrastruktur og byutvikling i hele Norge.";

/** A shared description reads in full on most sites below this. */
const descriptionLength = 200;

/**
 * What a link to a project reads as where it's shared: its facts first
 * ("Under bygging · ferdig 2029 · 4,2 mrd. kr."), then the start of its
 * description, a sentence or two, or its category and place when it has none.
 */
export function shareDescription(project: Project) {
  const facts = `${shareFacts(project).join(" · ")}.`;
  const first = project.description.split(/\n\s*\n/)[0].replace(/\s+/g, " ").trim();
  // The most specific category says the most: "Bolig", not "Byutvikling".
  const category =
    project.categories.find((name) => !isMainCategory(name)) ??
    project.categories[0] ??
    "Prosjekt";
  const rest = first || `${category} i ${projectPlace(project)}.`;
  return `${facts} ${sentences(rest, descriptionLength - facts.length - 1)}`;
}

/** Where it stands, when it's done or due, and its budget if known. */
export function shareFacts(project: Project) {
  const year = finishYear(project);
  return [
    project.status === "completed" && year
      ? `${shareStatus(project)} ${year}`
      : shareStatus(project),
    project.status !== "completed" && year ? `ferdig ${year}` : "",
    project.budget ? formatBudget(project.budget) : "",
  ].filter(Boolean);
}

/** Whole sentences up to `limit`, or the first cut at a word with "…". */
function sentences(text: string, limit: number) {
  let kept = "";
  for (const part of sentencesOf(text)) {
    const next = kept ? `${kept} ${part}` : part;
    if (next.length > limit) break;
    kept = next;
    // Two sentences say enough; one long one is fine alone.
    if (kept.length > limit / 2) break;
  }
  if (kept) return kept;
  const cut = text.slice(0, limit - 1);
  return `${cut.slice(0, cut.lastIndexOf(" ") > 0 ? cut.lastIndexOf(" ") : cut.length).replace(/[\s,;:–-]+$/, "")}…`;
}

/** The project's status as the preview names it; a shelved proposal's is "Lagt på is". */
export function shareStatus(project: Pick<Project, "status" | "shelved">) {
  return project.shelved && project.status === "proposed"
    ? "Lagt på is"
    : statuses[project.status].label;
}

/**
 * The project's preview image. Its `v` changes whenever the project does,
 * so sites that keep a copy fetch a new one after an edit, and each month,
 * as the timeline's fill grows with time.
 */
export function shareImagePath(project: Pick<Project, "id" | "updated">) {
  return `/delingsbilde/${encodeURIComponent(project.id)}?v=${shareVersion(project)}`;
}
// Raised when the image is drawn differently, so cached copies are redrawn.
const drawing = 3;
export const shareVersion = (
  project: Pick<Project, "updated">,
  now = new Date(),
) =>
  `${drawing}_${(Date.parse(project.updated) || 0).toString(36)}_${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, "0")}`;

/** The site's own preview image, for pages that aren't a project's. */
export const siteImagePath = "/delingsbilde";
export const shareImageSize = { width: 1200, height: 630 };
export const shareImageType = "image/jpeg";

/**
 * A page's title, description, canonical URL and preview tags. The tags
 * are given in full each time: a page's `openGraph` replaces the layout's.
 */
export function pageMetadata({
  title,
  description = siteDescription,
  path,
  image = siteImagePath,
  imageAlt = siteName,
  type = "website",
}: {
  title: string;
  description?: string;
  path: string;
  image?: string;
  imageAlt?: string;
  type?: "website" | "article" | "profile";
}): Metadata {
  const images = [
    { url: image, ...shareImageSize, alt: imageAlt, type: shareImageType },
  ];
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: {
      title,
      description,
      url: path,
      siteName,
      locale: "nb_NO",
      type,
      images,
    },
    twitter: { card: "summary_large_image", title, description, images },
  };
}
