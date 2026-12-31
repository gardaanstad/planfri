import "server-only";
import { createHash } from "node:crypto";
import { ZodError } from "zod";
import { forgetCachedSession, readSession, siteURL } from "../auth";
import { memberViewOn } from "../member-view";
import { devLoginEnabled, isDevModerator } from "./dev-login";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export function json(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}
/**
 * A response to a change of the account's own fields: it also expires the
 * session's cached copy, which still has the old ones.
 */
export async function accountChanged(request: Request, response: Response) {
  for (const cookie of await forgetCachedSession(request.headers))
    response.headers.append("Set-Cookie", cookie);
  return response;
}
/**
 * JSON with an ETag: a client that sends back the tag of what it holds gets
 * an empty 304 when nothing changed, sparing the transfer and its parsing.
 */
export function conditionalJson(request: Request, data: unknown) {
  const body = JSON.stringify(data);
  return taggedJson(
    request,
    `"${createHash("sha1").update(body).digest("base64url")}"`,
    () => body,
  );
}
/**
 * JSON tagged by the caller, who knows what changes it more cheaply than
 * hashing the whole: the body is only made when the tag doesn't match.
 */
export function taggedJson(request: Request, etag: string, body: () => string) {
  const headers = { "Cache-Control": "private, no-store", ETag: etag };
  if (matchesTag(request, etag))
    return new Response(null, { status: 304, headers });
  return new Response(body(), {
    headers: { ...headers, "Content-Type": "application/json" },
  });
}
/**
 * Whether the request's `If-None-Match` names `etag`, weakly: a server or
 * CDN that compresses a response marks its tag weak (`W/"…"`, as the local
 * server does, server/compress.ts), and the browser sends that back.
 */
export function matchesTag(request: Request, etag: string) {
  const sent = request.headers.get("if-none-match");
  if (!sent) return false;
  const bare = (tag: string) => tag.trim().replace(/^W\//, "");
  return sent === "*" || sent.split(",").some((tag) => bare(tag) === bare(etag));
}
/**
 * JSON that may take minutes (the OSM refresh asks Overpass, up to two
 * minutes a query): its headers go out at once and a space every 15 s
 * until it comes, as a proxy that hears nothing for a while ends the
 * request (Cloudflare's after 100 s, docs/hosting.md). Its status is sent
 * before the answer is known: a failure comes as its JSON with `failed`,
 * which `apiRequest` reads as one.
 */
export function heldJson(answer: Promise<Response>) {
  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | undefined;
  // Whoever asked may leave before it comes: a send to them then throws,
  // which from the timer would stop the server.
  let gone = false;
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (text: string) => {
        if (gone) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          gone = true;
          clearInterval(timer);
        }
      };
      timer = setInterval(() => send(" "), 15_000);
      try {
        const response = await answer;
        const text = await response.text();
        send(response.ok ? text : JSON.stringify({ ...JSON.parse(text || "{}"), failed: true }));
      } catch {
        send(JSON.stringify({ error: "Noe gikk galt. Prøv igjen.", failed: true }));
      } finally {
        clearInterval(timer);
        if (!gone) controller.close();
      }
    },
    cancel() {
      gone = true;
      clearInterval(timer);
    },
  });
  return new Response(body, {
    headers: {
      "Content-Type": "application/json",
      // Not compressed on the way (server/compress.ts), which would hold the spaces back.
      "Cache-Control": "private, no-store, no-transform",
    },
  });
}
export async function api(action: () => Promise<Response>) {
  try {
    return await action();
  } catch (error) {
    if (error instanceof HttpError)
      return json({ error: error.message }, error.status);
    if (error instanceof ZodError)
      return json(
        {
          error:
            error.issues[0]?.message || "Kontroller feltene og prøv igjen.",
        },
        400,
      );
    console.error(
      "Application request failed",
      error instanceof Error ? error.message : "Unknown error",
    );
    return json(
      { error: "Kunne ikke lagre endringen. Prøv igjen om litt." },
      500,
    );
  }
}
/**
 * All application mutations require the configured origin, including
 * signed-in requests. In development a worktree's dev server also takes its
 * own: it runs on a port of its own, which scripts and agents' browsers open
 * directly. Through the preview router (scripts/preview.ts) a page's origin
 * reaches it as http://localhost:3000, whatever address it was opened on.
 */
export function requireOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (origin === new URL(siteURL()).origin) return;
  if (origin && devLoginEnabled() && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return;
  throw new HttpError(403, "Ugyldig forespørsel. Last siden på nytt.");
}
/** As much as a page sends at once, in characters: a project with all its roads drawn, twice over (a suggestion says what it changes too). */
const mostBody = 400_000;
export async function readBody(request: Request) {
  if (!request.headers.get("content-type")?.startsWith("application/json"))
    throw new HttpError(415, "Ugyldig forespørsel.");
  requireOrigin(request);
  const body = await request.text();
  if (body.length > mostBody)
    throw new HttpError(413, "Innholdet er for stort.");
  try {
    return JSON.parse(body);
  } catch {
    throw new HttpError(400, "Ugyldig forespørsel.");
  }
}
/**
 * The signed-in member. A write reads the session from the database, past
 * its cached cookie, so a session ended elsewhere can't act; a read may
 * take the cookie.
 */
export async function requireUser(request: Request, onboarded = true) {
  const writes = request.method !== "GET" && request.method !== "HEAD";
  const session = await readSession(request.headers, writes);
  if (!session) throw new HttpError(401, "Logg inn for å fortsette.");
  if (!session.user.emailVerified)
    throw new HttpError(
      403,
      "Google-kontoen må ha en bekreftet e-postadresse.",
    );
  if (onboarded && !session.user.username)
    throw new HttpError(403, "Velg et brukernavn først.");
  return session.user;
}
export function isModerator(user: { email: string; emailVerified: boolean }) {
  return (
    user.emailVerified &&
    ((process.env.MODERATOR_EMAILS || "")
      .split(",")
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean)
      .includes(user.email.toLowerCase()) ||
      isDevModerator(user.email))
  );
}
/**
 * Whether the user acts as a moderator now: a moderator who views the app as
 * a member has a member's rights until they switch back.
 */
export function moderates(
  user: { email: string; emailVerified: boolean },
  headers: Headers,
) {
  return isModerator(user) && !memberViewOn(headers.get("cookie"));
}
/** The signed-in member, if they act as a moderator now; else a 403. */
export async function requireModerator(request: Request) {
  const member = await requireUser(request);
  if (!moderates(member, request.headers))
    throw new HttpError(403, "Bare moderatorer har tilgang.");
  return member;
}
