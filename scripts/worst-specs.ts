/**
 * The specs that failed a first try most often over the last days, in whole
 * runs on any branch, and the slowest (from scripts/results.ts): where to
 * look when the suite is to be made steadier or quicker.
 *
 *   bun scripts/worst-specs.ts [days, 7 by default]
 */
import { db } from "./results";

/** The specs worth a look: a first try that fails often is one agents wait for, and learn to wave through. */
function worst(days: number) {
  // Whole runs alone: a repeated test tells of the hunt, not the suite.
  const rows = db()
    .prepare(
      `SELECT file, test, COUNT(*) AS runs, SUM(outcome = 'flaky') AS flaky, SUM(outcome = 'failed') AS failed, COUNT(DISTINCT CASE WHEN outcome NOT IN ('passed', 'skipped') THEN branch END) AS branches, AVG(duration) AS duration, MAX(at) AS last
       FROM results WHERE at > ? AND run IN (SELECT run FROM results GROUP BY run HAVING COUNT(DISTINCT test) > 150)
       GROUP BY file, test`,
    )
    .all(Date.now() - days * 24 * 3600_000) as { file: string; test: string; runs: number; flaky: number; failed: number; branches: number; duration: number; last: number }[];
  const name = (row: { file: string; test: string }) => `${row.file.replace(/^tests\//, "")} › ${row.test}`;
  const unsteady = rows.filter((row) => row.flaky + row.failed > 0 && row.branches > 1).sort((a, b) => b.flaky + b.failed - (a.flaky + a.failed));
  console.log(`Failed a first try on more than one branch, last ${days} days:`);
  for (const row of unsteady.slice(0, 15)) console.log(`  ${row.flaky} flaky, ${row.failed} failed of ${row.runs}  ${name(row)}`);
  if (!unsteady.length) console.log("  none");
  console.log("Slowest, on average:");
  for (const row of [...rows].sort((a, b) => b.duration - a.duration).slice(0, 15)) console.log(`  ${(row.duration / 1000).toFixed(1)} s  ${name(row)}`);
}

worst(Number(process.argv[2]) || 7);
