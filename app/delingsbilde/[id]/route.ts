import { shareVersion } from "@/app/lib/share";
import { readSharedProject, readSharedSections } from "@/app/lib/server/share";
import { projectImage } from "@/app/lib/server/share-image";

/**
 * A project's preview image, where its page is shared. Its page links it
 * with the project's version, so that URL can be kept for good: an edit
 * links a new one. Vercel's CDN keeps it as browsers do (s-maxage): every
 * scraper that reads a link would otherwise draw it again.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const project = await readSharedProject((await params).id);
  if (!project) return new Response("Not found", { status: 404 });
  const current =
    new URL(request.url).searchParams.get("v") === shareVersion(project);
  return projectImage(
    project,
    {
      "Cache-Control": current
        ? "public, max-age=31536000, s-maxage=31536000, immutable"
        : "public, max-age=300, s-maxage=300, stale-while-revalidate=86400",
    },
    await readSharedSections(project),
  );
}
