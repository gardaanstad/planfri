/**
 * How the logic tests (tests/logic/) are run: by `bun run test`, each
 * turn's `bun run check` and `bun run land` alike. Only failures print.
 */
export const logicCommand = (files: string[] = [], title?: string) => [
  "bun",
  "test",
  ...(files.length ? files : ["tests/logic"]),
  "--parallel=4",
  "--only-failures",
  // Some days on (tests/later.js).
  ...(process.env.TEST_LATER ? ["--preload", "./tests/later.js"] : []),
  ...(title === undefined ? [] : ["-t", title]),
];
