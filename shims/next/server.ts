/**
 * The parts of `next/server` route handlers use, without Next.js: `after()`
 * runs work once the response is on its way. The server is one long-lived
 * process, so the work just runs on; a failure is logged, never thrown.
 */
export function after(task: Promise<unknown> | (() => unknown)) {
  void Promise.resolve()
    .then(() => (typeof task === "function" ? task() : task))
    .catch((error) => console.error("after():", error));
}
