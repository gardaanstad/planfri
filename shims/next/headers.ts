/**
 * `next/headers` without Next.js, on the request server/context.ts holds:
 * `headers()` reads the request's, `cookies()` reads its cookies and adds
 * Set-Cookie headers to the response.
 */
import { requestContext } from "../../server/context";

export async function headers(): Promise<Headers> {
  return requestContext().request.headers;
}

type CookieOptions = {
  path?: string;
  domain?: string;
  maxAge?: number;
  expires?: Date | number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: "lax" | "strict" | "none" | boolean;
  partitioned?: boolean;
  priority?: "low" | "medium" | "high";
};
type Cookie = { name: string; value: string };

function parse(header: string | null) {
  const found = new Map<string, string>();
  for (const part of (header ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at < 0) continue;
    const name = part.slice(0, at).trim();
    if (!name || found.has(name)) continue;
    let value = part.slice(at + 1).trim();
    try {
      value = decodeURIComponent(value);
    } catch {
      // Kept as sent.
    }
    found.set(name, value);
  }
  return found;
}

function serialize(name: string, value: string, options: CookieOptions = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=${options.path ?? "/"}`);
  if (options.expires !== undefined)
    parts.push(`Expires=${new Date(options.expires).toUTCString()}`);
  if (options.maxAge !== undefined) parts.push(`Max-Age=${Math.floor(options.maxAge)}`);
  if (options.domain) parts.push(`Domain=${options.domain}`);
  if (options.secure) parts.push("Secure");
  if (options.httpOnly) parts.push("HttpOnly");
  if (options.sameSite)
    parts.push(`SameSite=${options.sameSite === true ? "Strict" : options.sameSite[0].toUpperCase() + options.sameSite.slice(1)}`);
  if (options.partitioned) parts.push("Partitioned");
  if (options.priority) parts.push(`Priority=${options.priority[0].toUpperCase() + options.priority.slice(1)}`);
  return parts.join("; ");
}

export async function cookies() {
  const context = requestContext();
  const jar = parse(context.request.headers.get("cookie"));
  const store = {
    get: (name: string | Cookie): Cookie | undefined => {
      const key = typeof name === "string" ? name : name.name;
      const value = jar.get(key);
      return value === undefined ? undefined : { name: key, value };
    },
    getAll: (name?: string): Cookie[] =>
      [...jar].filter(([key]) => !name || key === name).map(([key, value]) => ({ name: key, value })),
    has: (name: string) => jar.has(name),
    set(...args: [string, string, CookieOptions?] | [Cookie & CookieOptions]) {
      const [name, value, options] =
        typeof args[0] === "string" ? (args as [string, string, CookieOptions?]) : [args[0].name, args[0].value, args[0]];
      jar.set(name, value);
      context.setCookies.push(serialize(name, value, options));
      return store;
    },
    delete(name: string | (CookieOptions & { name: string })) {
      const key = typeof name === "string" ? name : name.name;
      jar.delete(key);
      context.setCookies.push(serialize(key, "", { ...(typeof name === "string" ? {} : name), expires: 0 }));
      return store;
    },
    get size() {
      return jar.size;
    },
  };
  return store;
}
