import "server-only";
import { timingSafeEqual } from "node:crypto";
import { devLoginEnabled } from "./dev-login";
import { HttpError } from "./http";

/**
 * Agents (the research skill's script) speak for the agent account with
 * `AGENT_TOKEN` as a bearer token; a local dev server takes "dev" until a
 * token is set, nothing else does.
 */
export function requireAgent(request: Request) {
  const expected = process.env.AGENT_TOKEN || (devLoginEnabled() ? "dev" : "");
  const given = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (
    !expected ||
    given.length !== expected.length ||
    !timingSafeEqual(Buffer.from(given), Buffer.from(expected))
  )
    throw new HttpError(401, "Ugyldig agentnøkkel.");
}
