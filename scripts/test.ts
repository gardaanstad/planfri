/**
 * The tests: those of the logic (tests/logic/), run by Bun in about a
 * second with no browser, build or server, then the specs, `playwright
 * test`, in one of the machine's slots for heavy jobs (scripts/slot.ts), so
 * runs from many worktrees take turns.
 *
 *   bun run test [files…] [-g <title>] [Playwright's options]
 *   bun run test --affected [Playwright's options]
 *
 * Files name either kind, by path or any part of it (`transit` is
 * tests/transit.spec.ts and tests/logic/transit.test.ts); one that names
 * only logic tests takes no slot. `--affected` runs the specs this branch's
 * changes reach (scripts/spec-map.ts), and every logic test.
 */
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hostLabel, worktree } from "./dev-server";
import { logicCommand } from "./logic";
import { affected } from "./spec-map";
import { inSlot } from "./slot";

const dir = worktree();
const args = process.argv.slice(2);
const branch = Bun.spawnSync(["git", "branch", "--show-current"], { cwd: dir }).stdout.toString().trim();

// Which files are named: whatever isn't an option or an option's value.
const taking = /^(-[cgj]|--(config|grep|grep-invert|global-timeout|max-failures|output|project|repeat-each|reporter|retries|shard|test-list|test-list-invert|timeout|trace|tsconfig|update-snapshots|workers))$/;
const named = args.filter((arg, i) => !arg.startsWith("-") && !taking.test(args[i - 1] ?? ""));
const filesIn = (folder: string, ending: string) => readdirSync(join(dir, folder)).filter((file) => file.endsWith(ending)).map((file) => `${folder}/${file}`);
const matches = (files: string[], name: string) => files.filter((file) => join(dir, file).includes(name.replace(/^\.\//, "").replace(/(:\d+)+$/, "")));
const [logic, specs] = [filesIn("tests/logic", ".test.ts"), filesIn("tests", ".spec.ts")];
const grep = args.includes("-g") ? args[args.indexOf("-g") + 1] : undefined;

let failed = 0;
const logicNamed = named.flatMap((name) => matches(logic, name));
// Options that pick from the specs alone leave the logic tests out.
if (logicNamed.length || (!named.length && !args.some((arg) => /^--(last-failed|only-changed|test-list|list|grep)\b/.test(arg)))) {
  const run = Bun.spawnSync(logicCommand(logicNamed, grep), { cwd: dir });
  const output = `${run.stdout}${run.stderr}`.trim();
  const none = grep !== undefined && /matched 0 tests/.test(output);
  if (!none) {
    const count = output.match(/Ran (\d+) tests? across/)?.[1];
    if (run.exitCode === 0) console.log(`✓ ${output.match(/(\d+) pass\b/)?.[1] ?? count} logic tests`);
    else console.log(output);
    failed = run.exitCode ?? 1;
  }
}
const names = named.filter((name) => matches(specs, name).length || !matches(logic, name).length);
if (named.length && !names.length) process.exit(failed);
for (const name of named) if (!names.includes(name)) args.splice(args.indexOf(name), 1);

if (args.includes("--affected")) {
  args.splice(args.indexOf("--affected"), 1);
  const reach = affected(dir);
  if ("all" in reach) console.log(`Running every spec: ${reach.all}.`);
  else if (!reach.tests.length) {
    console.log("No spec reaches what this branch changed.");
    process.exit(failed);
  } else {
    const list = join(dir, ".dev", "affected-tests.txt");
    mkdirSync(join(dir, ".dev"), { recursive: true });
    writeFileSync(list, `${reach.tests.join("\n")}\n`);
    console.log(`The changes reach ${reach.tests.length} tests in ${reach.specs} spec files.`);
    args.push("--test-list", list);
  }
}

const code = await inSlot([join(dir, "node_modules", ".bin", "playwright"), "test", ...args], {
  cwd: dir,
  env: { ...process.env, PATH: `${join(dir, "node_modules", ".bin")}:${process.env.PATH}` },
  who: `${hostLabel(branch) || dir}: specs`,
});
process.exit(code || failed);
