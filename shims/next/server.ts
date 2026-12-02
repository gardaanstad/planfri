/**
 * The parts of `next/server` route handlers use, without Next.js: `after()`
 * runs work once the response is sent, through Vercel's `waitUntil` there
 * (it keeps the function alive) and on its own elsewhere.
 */
import { waitUntil } from "@vercel/functions";
import { requestContext } from "../../server/context";

export function after(task: Promise<unknown> | (() => unknown)) {
  const promise = Promise.resolve()
    .then(() => (typeof task === "function" ? task() : task))
    .catch((error) => console.error("after():", error));
  requestContext().pending.push(promise);
  waitUntil(promise);
}
