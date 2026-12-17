import "server-only";
import { onChange, type Change } from "./changes";

/**
 * Open pages told when the community changes (docs/hosting.md):
 * `/api/community/live` holds a stream of server-sent events open, and
 * each change in what everyone reads (the projects, a discussion, votes)
 * sends its kind, a quarter of a second after the last of a burst. The
 * page then reads the community as its poll would (community-provider.tsx),
 * and polls no more while the stream holds.
 *
 * On wherever the server runs, but for `LIVE_UPDATES=0`: the specs', whose
 * workers' writes would have every other worker's pages read again.
 */
export const liveUpdates = process.env.LIVE_UPDATES !== "0";

/** A comment every 25 s: proxies (Cloudflare's after 100 s) close a quiet stream. */
const heartbeat = 25_000;
const settle = 250;

type Stream = { send: (text: string) => void; close: () => void };
const state = globalThis as typeof globalThis & {
  planfriLive?: { streams: Set<Stream>; pending: Set<Change["kind"]>; timer?: ReturnType<typeof setTimeout> };
};
const live = (state.planfriLive ??= { streams: new Set(), pending: new Set() });

function broadcast() {
  live.timer = undefined;
  const kinds = [...live.pending];
  live.pending.clear();
  const text = `data: ${JSON.stringify({ changed: kinds })}\n\n`;
  for (const stream of live.streams) stream.send(text);
}

let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  onChange((change) => {
    live.pending.add(change.kind);
    live.timer ??= setTimeout(broadcast, settle);
  });
}

/** How many streams are open: for the server's health check. */
export const openStreams = () => live.streams.size;

/** A stream of the community's changes, for one page. */
export function liveStream(signal: AbortSignal) {
  listen();
  const encoder = new TextEncoder();
  let stream: Stream | undefined;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      let open = true;
      const timer = setInterval(() => stream?.send(": ping\n\n"), heartbeat);
      stream = {
        send(text) {
          if (!open) return;
          try {
            controller.enqueue(encoder.encode(text));
          } catch {
            stream?.close();
          }
        },
        close() {
          if (!open) return;
          open = false;
          clearInterval(timer);
          live.streams.delete(stream!);
          try {
            controller.close();
          } catch {
            /* Already closed by the reader. */
          }
        },
      };
      live.streams.add(stream);
      // How long a browser waits before asking again, should it drop.
      stream.send("retry: 5000\n\n");
      signal.addEventListener("abort", () => stream?.close(), { once: true });
    },
    cancel() {
      stream?.close();
    },
  });
  return new Response(body, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      // Not kept, nor compressed (server/compress.ts), which would hold events back.
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}

/** Ends every stream: a server stopping waits for open connections. */
export function closeLiveStreams() {
  for (const stream of [...live.streams]) stream.close();
}
