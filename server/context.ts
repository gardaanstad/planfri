/**
 * The request being served, for code that asks for it without being handed
 * it: `headers()` and `cookies()` from next/headers, `after()` from
 * next/server (shims/next/), and per-request memos.
 */
import { AsyncLocalStorage } from "node:async_hooks";

export type RequestContext = {
  request: Request;
  /** Set-Cookie values `cookies().set()` adds to the response. */
  setCookies: string[];
  /** Work `after()` left to finish once the response is sent. */
  pending: Promise<unknown>[];
  memo: Map<unknown, unknown>;
};

const storage = new AsyncLocalStorage<RequestContext>();

export function runWithRequest<T>(request: Request, fn: (context: RequestContext) => T) {
  const context: RequestContext = { request, setCookies: [], pending: [], memo: new Map() };
  return storage.run(context, () => fn(context));
}

export function requestContext() {
  const context = storage.getStore();
  if (!context) throw new Error("Called outside a request (server/context.ts).");
  return context;
}

/** `fn`'s result once per request and key, as React's `cache()` gives in Next. */
export function perRequest<A extends unknown[], R>(fn: (...args: A) => R) {
  return (...args: A): R => {
    const { memo } = requestContext();
    let byArgs = memo.get(fn) as Map<string, R> | undefined;
    if (!byArgs) memo.set(fn, (byArgs = new Map()));
    const key = JSON.stringify(args);
    if (!byArgs.has(key)) byArgs.set(key, fn(...args));
    return byArgs.get(key)!;
  };
}
