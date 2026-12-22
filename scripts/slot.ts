/**
 * The machine's few slots for heavy jobs (spec runs, perf.ts), shared by
 * every worktree: two by default (PLANFRI_SLOTS), each a `flock`ed file under
 * ~/.cache/planfri/slots, held for as long as the job runs and let go when it
 * ends, however it ends. A job with none free waits its turn, first come
 * first served, and says for whom.
 */
import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cacheDir } from "./dev-server";

const slots = Math.max(1, Number(process.env.PLANFRI_SLOTS) || 2);
const dir = join(cacheDir, "slots");
/** flock's exit code when the slot is taken. */
const taken = 75;

/** The jobs waiting, each a file named by when it came, written again each time it looks: one not written lately is a job that was stopped. */
const queue = join(dir, "queue");
/** Whether another job has waited longer than the one with this ticket. */
const behind = (ticket: string) =>
  readdirSync(queue).some((other) => {
    if (other >= ticket) return false;
    const written = statSync(join(queue, other), { throwIfNoEntry: false })?.mtimeMs ?? 0;
    if (Date.now() - written < 15_000) return true;
    rmSync(join(queue, other), { force: true });
    return false;
  });

/** Runs `command` once a slot is free; resolves with its exit code. */
export async function inSlot(command: string[], options: { cwd: string; env?: NodeJS.ProcessEnv; who: string }) {
  mkdirSync(queue, { recursive: true });
  const ticket = `${Date.now()}-${process.pid}`;
  const done = () => rmSync(join(queue, ticket), { force: true });
  process.on("exit", done);
  let said = false;
  for (;;) {
    writeFileSync(join(queue, ticket), options.who);
    for (let i = 0; i < slots && !behind(ticket); i++) {
      const lock = join(dir, String(i));
      const child = spawn(
        "flock",
        // The next in line waits at the slots by turns, there as one is let go.
        [...(said ? ["-w", "1"] : ["-n"]), "-E", String(taken), lock, "sh", "-c", `printf '%s' "$PLANFRI_SLOT_WHO" > "$0.who"; exec "$@"`, lock, ...command],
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
      // Under way once it's past flock, which gives up within a second on a slot that's taken.
      const under = setTimeout(done, 1500);
      const code = await new Promise<number>((resolve) => child.on("close", (c) => resolve(c ?? 1)));
      clearTimeout(under);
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
    if (behind(ticket)) await Bun.sleep(1000);
  }
}
