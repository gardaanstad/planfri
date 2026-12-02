/**
 * `next/headers` without Next.js, on the request server/context.ts holds:
 * `headers()` reads the request's, `cookies()` reads its cookies and adds
 * Set-Cookie headers to the response (Hono's parser and serializer, with
 * `Path=/` unless told otherwise, as Next sets them).
 */
import { generateCookie } from "hono/cookie";
import { parse, type CookieOptions } from "hono/utils/cookie";
import { requestContext } from "../../server/context";

export async function headers(): Promise<Headers> {
  return requestContext().request.headers;
}

type Cookie = { name: string; value: string };

export async function cookies() {
  const context = requestContext();
  const jar = new Map(Object.entries(parse(context.request.headers.get("cookie") ?? "")));
  const nameOf = (cookie: string | Cookie) => (typeof cookie === "string" ? cookie : cookie.name);
  const store = {
    get(name: string | Cookie): Cookie | undefined {
      const value = jar.get(nameOf(name));
      return value === undefined ? undefined : { name: nameOf(name), value };
    },
    getAll: (name?: string): Cookie[] =>
      [...jar].filter(([key]) => !name || key === name).map(([key, value]) => ({ name: key, value })),
    has: (name: string) => jar.has(name),
    set(name: string, value: string, options?: CookieOptions) {
      jar.set(name, value);
      context.setCookies.push(generateCookie(name, value, options));
      return store;
    },
    delete(name: string, options?: CookieOptions) {
      jar.delete(name);
      context.setCookies.push(generateCookie(name, "", { ...options, expires: new Date(0) }));
      return store;
    },
  };
  return store;
}
