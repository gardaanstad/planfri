import { markdownResponse, readLlmsText } from "../lib/server/agent";

/** What Planfri is and where everything is, for AI agents; see llmstxt.org. */
export async function GET() {
  return markdownResponse(await readLlmsText(), "text/plain");
}
