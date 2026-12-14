import { heldSnapshot, projectSnapshot } from "@/app/lib/server/project-snapshot";

/**
 * Every project as the explorer's list carries them, in the form they
 * travel in (see `lib/project-wire.ts`): what a page hydrates with and what
 * a poll names when they've changed. Asked for by the hash the page or the
 * poll names, it never changes and is kept for good, by browsers and
 * Vercel's CDN (which caches only with s-maxage); the snapshot held answers
 * it without asking the database. Any other is the list now, kept by no one.
 */
export async function GET(request: Request) {
  const asked = new URL(request.url).searchParams.get("v");
  const held = heldSnapshot();
  const snapshot = held && held.hash === asked ? held : await projectSnapshot();
  return new Response(snapshot.wireJson, {
    headers: {
      "Content-Type": "application/json",
      "Cache-Control":
        snapshot.hash === asked
          ? "public, max-age=31536000, s-maxage=31536000, immutable"
          : "no-store",
    },
  });
}
