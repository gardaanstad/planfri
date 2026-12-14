import { matchesTag } from "@/app/lib/server/http";
import { heldSnapshot, projectSnapshot } from "@/app/lib/server/project-snapshot";

/**
 * A project's full record, as its panel reads it: what the explorer's list
 * leaves out (see `lib/list-project.ts`), as the snapshot holds it. Asked
 * for by the `rev` the list names, it never changes and is cached for good;
 * else it's tagged by its `rev` and read again each time.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  let id: string;
  try {
    id = decodeURIComponent((await params).id);
  } catch {
    id = "";
  }
  const asked = new URL(request.url).searchParams.get("rev");
  // The one a `rev` names, if the snapshot held has it, without asking
  // the database whether that snapshot is still current.
  const held = asked ? heldSnapshot()?.record(id) : undefined;
  const record = held?.rev === asked ? held : id ? (await projectSnapshot()).record(id) : undefined;
  if (!record)
    return Response.json(
      { error: "Prosjektet finnes ikke." },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  const etag = `"${record.rev}"`;
  const headers = {
    "Cache-Control":
      asked === record.rev
        ? // Vercel's CDN keeps it too (it caches only with s-maxage).
          "public, max-age=31536000, s-maxage=31536000, immutable"
        : "public, max-age=0, must-revalidate",
    ETag: etag,
  };
  if (matchesTag(request, etag))
    return new Response(null, { status: 304, headers });
  return new Response(record.json, {
    headers: { ...headers, "Content-Type": "application/json" },
  });
}
