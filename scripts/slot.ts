/**
 * The machine's few slots for heavy jobs (spec runs, perf.ts), shared by
 * every worktree: two by default (PLANFRI_SLOTS), each a `flock`ed file under
 * ~/.cache/planfri/slots, held for as long as the job runs and let go when it
 * ends, however it ends. A job with none free waits, and says for whom.
 */
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cacheDir } from "./dev-server";

const slots = Math.max(1, Number(process.env.PLANFRI_SLOTS) || 2);
const dir = join(cacheDir, "slots");
/** flock's exit code when the slot is taken. */
const taken = 75;

/** Runs `command` once a slot is free; resolves with its exit code. */
export async function inSlot(command: string[], options: { cwd: string; env?: NodeJS.ProcessEnv; who: string }) {
  mkdirSync(dir, { recursive: true });
  let said = false;
  for (;;) {
    for (let i = 0; i < slots; i++) {
      const lock = join(dir, String(i));
      const child = spawn(
        "flock",
        ["-n", "-E", String(taken), lock, "sh", "-c", `printf '%s' "$PLANFRI_SLOT_WHO" > "$0.who"; exec "$@"`, lock, ...command],
        { cwd: options.cwd, env: { ...(options.env ?? process.env), PLANFRI_SLOT: String(i), PLANFRI_SLOT_WHO: `${options.who} since ${new Date().toLocaleTimeString("en-GB")}` }, stdio: "inherit", detached: true },
      );
      const stop = (signal: NodeJS.Signals) => {
        try {
          process.kill(-child.pid!, signal);
        } catch {
          // Gone.
        }
      };
      const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
      for (const signal of signals) process.on(signal, stop);
      const code = await new Promise<number>((resolve) => child.on("close", (c) => resolve(c ?? 1)));
      for (const signal of signals) process.off(signal, stop);
      if (code !== taken) return code;
    }
    if (!said) {
      const holders = [...Array(slots).keys()].map((i) => {
        try {
          return readFileSync(join(dir, `${i}.who`), "utf8");
        } catch {
          return "?";
        }
      });
      console.log(`Waiting for one of ${slots} slots for heavy jobs (held by ${holders.join("; ")}).`);
      said = true;
    }
    await Bun.sleep(2000);
  }
}
