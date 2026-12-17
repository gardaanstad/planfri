/**
 * The specs: `playwright test`, in one of the machine's slots for heavy jobs
 * (scripts/slot.ts), so runs from many worktrees take turns.
 *
 *   bun run test [files…] [-g <title>] [Playwright's options]
 *   bun run test --affected [Playwright's options]
 *
 * `--affected` runs the tests this branch's changes reach (scripts/spec-map.ts).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hostLabel, worktree } from "./dev-server";
import { affected } from "./spec-map";
import { inSlot } from "./slot";

const dir = worktree();
const args = process.argv.slice(2);
const branch = Bun.spawnSync(["git", "branch", "--show-current"], { cwd: dir }).stdout.toString().trim();

if (args.includes("--affected")) {
  args.splice(args.indexOf("--affected"), 1);
  const reach = affected(dir);
  if ("all" in reach) console.log(`Running every test: ${reach.all}.`);
  else if (!reach.tests.length) {
    console.log("No test reaches what this branch changed.");
    process.exit(0);
  } else {
    const list = join(dir, ".dev", "affected-tests.txt");
    mkdirSync(join(dir, ".dev"), { recursive: true });
    writeFileSync(list, `${reach.tests.join("\n")}\n`);
    console.log(`The changes reach ${reach.tests.length} tests in ${reach.specs} spec files.`);
    args.push("--test-list", list);
  }
}

process.exit(
  await inSlot([join(dir, "node_modules", ".bin", "playwright"), "test", ...args], {
    cwd: dir,
    env: { ...process.env, PATH: `${join(dir, "node_modules", ".bin")}:${process.env.PATH}` },
    who: `${hostLabel(branch) || dir}: specs`,
  }),
);
