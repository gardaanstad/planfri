import { markdownResponse, readAllMarkdown } from "../lib/server/agent";

export const dynamic = "force-dynamic";

/** Every project's page as Markdown in one file, for AI agents. */
export async function GET() {
  return markdownResponse((await readAllMarkdown()).join("\n\n"), "text/plain");
}
