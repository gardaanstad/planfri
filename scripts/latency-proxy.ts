/**
 * A TCP proxy that holds every chunk back by half a round trip each way:
 * a database or an origin a given distance away, on this machine
 * (scripts/prodlike.ts). Order is kept; bandwidth isn't limited.
 *
 *   bun scripts/latency-proxy.ts <listen port> <target port> <rtt ms>
 */
import { createConnection, createServer, type Server, type Socket } from "node:net";
import { Transform } from "node:stream";

/** Passes chunks on `ms` later, in order. */
function delay(ms: number) {
  return new Transform({
    transform(chunk, _encoding, done) {
      setTimeout(() => this.push(chunk), ms);
      done();
    },
    flush(done) {
      setTimeout(done, ms + 1);
    },
  });
}

/** Listens on `listen` and forwards to `target` on 127.0.0.1, `rtt` ms away. */
export function latencyProxy(listen: number, target: number, rtt: number): Promise<Server> {
  const half = rtt / 2;
  const server = createServer((client: Socket) => {
    const upstream = createConnection({ host: "127.0.0.1", port: target });
    client.setNoDelay(true);
    upstream.setNoDelay(true);
    const end = () => {
      client.destroy();
      upstream.destroy();
    };
    client.on("error", end);
    upstream.on("error", end);
    client.pipe(delay(half)).pipe(upstream);
    upstream.pipe(delay(half)).pipe(client);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(listen, "127.0.0.1", () => resolve(server));
  });
}

if (import.meta.main) {
  const [listen, target, rtt] = process.argv.slice(2).map(Number);
  if (!listen || !target || Number.isNaN(rtt)) {
    console.error("bun scripts/latency-proxy.ts <listen port> <target port> <rtt ms>");
    process.exit(1);
  }
  await latencyProxy(listen, target, rtt);
  console.log(`127.0.0.1:${listen} → 127.0.0.1:${target}, ${rtt} ms round trip`);
}
