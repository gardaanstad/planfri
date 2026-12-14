import { embedList, heldEmbedList } from "@/app/lib/server/embed-list";

/**
 * The projects an embed's map shows (`/embed`), for the filters in the
 * address: what the page hydrates with. Asked for by the hash the page
 * names, it never changes and is kept for good, by browsers and Vercel's
 * CDN; the snapshot held answers it without asking the database. Any other
 * is the list now, kept by no one.
 */
export async function GET(request: Request) {
  const search = new URL(request.url).searchParams;
  const asked = search.get("v");
  const list = heldEmbedList(search, asked) ?? (await embedList(search));
  return new Response(list.json, {
    headers: {
      "Content-Type": "application/json",
      "Cache-Control":
        list.hash === asked ? "public, max-age=31536000, s-maxage=31536000, immutable" : "no-store",
    },
  });
}
