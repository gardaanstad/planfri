import { markdownResponse, readProjectMarkdown } from "@/app/lib/server/agent";

/**
 * A project's page as Markdown: `/prosjekt/<id>.md`, or its page asked for
 * with `Accept: text/markdown`, comes here (server/app.ts).
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  let param: string;
  try {
    param = decodeURIComponent((await params).id);
  } catch {
    param = "";
  }
  const markdown = param ? await readProjectMarkdown(param) : null;
  if (!markdown)
    return new Response("Prosjektet finnes ikke.\n", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8", Vary: "Accept" },
    });
  return markdownResponse(markdown);
}
