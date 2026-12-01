import { markdownResponse, readLlmsText } from "../lib/server/agent";

// Read per request, so a new project is listed at once.
export const dynamic = "force-dynamic";

/** What Planfri is and where everything is, for AI agents; see llmstxt.org. */
export async function GET() {
  return markdownResponse(await readLlmsText(), "text/plain");
}
