/**
 * For scripts/spec-map.ts: with SPEC_MAP naming a folder, each test notes
 * the code it ran, the browser's (its pages' JavaScript coverage) and the
 * server's (V8's, through the inspector SPEC_MAP_INSPECT names), as the start
 * offsets of the functions that ran, in `SPEC_MAP/<worker>.jsonl`. The run
 * has one worker, so what the server ran in a test is that test's.
 */
import { appendFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { BrowserContext, Page, TestInfo } from "@playwright/test";

export const mapping = Boolean(process.env.SPEC_MAP);

type Offsets = Record<string, number[]>;
type Coverage = { url: string; functions: { ranges: { startOffset: number; count: number }[] }[] }[];

const covering = new Map<Page, Promise<unknown>>();
const finished: Offsets[] = [];

function ran(entries: Coverage): Offsets {
  const offsets: Offsets = {};
  for (const { url, functions } of entries) {
    if (!url) continue;
    // The script's own top level (offset 0) runs on load; only functions tell what was used.
    const starts = functions.filter((f) => f.ranges[0]?.count > 0 && f.ranges[0].startOffset > 0).map((f) => f.ranges[0].startOffset);
    if (starts.length) offsets[url] = [...(offsets[url] ?? []), ...starts];
  }
  return offsets;
}

async function stop(page: Page) {
  const started = covering.get(page);
  if (!started) return;
  covering.delete(page);
  await started;
  finished.push(ran(await page.coverage.stopJSCoverage().catch(() => [])));
}

/** Covers a page from now on; its coverage is kept when it or its context closes. */
export function cover(page: Page) {
  if (!mapping || covering.has(page)) return;
  covering.set(page, page.coverage.startJSCoverage({ resetOnNavigation: false }).catch(() => {}));
  const close = page.close.bind(page);
  page.close = async (...args) => {
    await stop(page);
    return close(...args);
  };
}

export function coverContext(context: BrowserContext) {
  if (!mapping) return;
  const close = context.close.bind(context);
  context.close = async (...args) => {
    await Promise.all(context.pages().map(stop));
    return close(...args);
  };
}

let inspector: Promise<WebSocket> | undefined;
let id = 0;
function send(socket: WebSocket, method: string, params = {}) {
  const ask = ++id;
  return new Promise<Record<string, unknown>>((resolve) => {
    const answer = (event: MessageEvent) => {
      const message = JSON.parse(String(event.data));
      if (message.id !== ask) return;
      socket.removeEventListener("message", answer);
      resolve(message.result);
    };
    socket.addEventListener("message", answer);
    socket.send(JSON.stringify({ id: ask, method, params }));
  });
}
function serverInspector() {
  inspector ??= (async () => {
    const [target] = (await (await fetch(`http://127.0.0.1:${process.env.SPEC_MAP_INSPECT}/json/list`)).json()) as { webSocketDebuggerUrl: string }[];
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve) => socket.addEventListener("open", resolve, { once: true }));
    await send(socket, "Profiler.enable");
    await send(socket, "Profiler.startPreciseCoverage", { callCount: true, detailed: false });
    // What ran before this test (starting up) is no test's.
    await send(socket, "Profiler.takePreciseCoverage");
    return socket;
  })();
  return inspector;
}

/** Before a test: the server's counts start from nothing. */
export async function beginTest() {
  await serverInspector();
}

/** After a test: what it ran, written down. */
export async function endTest(context: BrowserContext, info: TestInfo) {
  await Promise.all(context.pages().map(stop));
  // Taking the server's coverage also sets its counts back to nothing.
  const server = ran((await send(await serverInspector(), "Profiler.takePreciseCoverage")).result as Coverage);
  const client: Offsets = {};
  for (const offsets of finished.splice(0))
    for (const [url, starts] of Object.entries(offsets)) client[url] = [...(client[url] ?? []), ...starts];
  const line = {
    file: relative(process.cwd(), info.file),
    test: info.titlePath.slice(1).join(" › "),
    client,
    server,
  };
  appendFileSync(join(process.env.SPEC_MAP!, `${info.workerIndex}.jsonl`), `${JSON.stringify(line)}\n`);
}
