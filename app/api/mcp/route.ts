import { answer } from "../../lib/server/mcp";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Allow-Headers": "*",
  "Access-Control-Expose-Headers": "Mcp-Session-Id",
};

/**
 * Planfri's MCP server, for AI agents: JSON-RPC over HTTP POST, answered as
 * JSON, with no sessions. See `lib/server/mcp.ts`.
 */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } },
      { status: 400, headers: cors },
    );
  }
  const messages = Array.isArray(body) ? body : [body];
  const answers = (await Promise.all(messages.map((message) => answer(message ?? {})))).filter(
    (item) => item !== null,
  );
  // Only notifications: accepted, nothing to say.
  if (!answers.length) return new Response(null, { status: 202, headers: cors });
  return Response.json(Array.isArray(body) ? answers : answers[0], { headers: cors });
}

/** No stream of messages from the server: it only answers. */
export function GET() {
  return new Response("Bruk POST (MCP Streamable HTTP).\n", {
    status: 405,
    headers: { ...cors, Allow: "POST, OPTIONS" },
  });
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: cors });
}
