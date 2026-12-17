/**
 * A whole database copied into an empty one: every table's schema and
 * rows, then its indexes and triggers. For moving production between hosts
 * (docs/hosting.md, "Cutover" and "Rollback"): Turso to a file, which
 * Litestream then sends to the new host's replica, and back.
 *
 *   bun scripts/db-copy.ts <from> <to>
 *
 * Each is `file:<path>` or `libsql://…` (a token in FROM_AUTH_TOKEN or
 * TO_AUTH_TOKEN). It refuses a target that has tables already. Rows go in
 * pages by rowid, small for tables with photos, so no one request is
 * large; it checks the counts after.
 */
import { createClient, type InValue } from "@libsql/client";

const [from, to] = process.argv.slice(2);
if (!from || !to) {
  console.error("bun scripts/db-copy.ts <from> <to>   (file:… or libsql://…; FROM_AUTH_TOKEN, TO_AUTH_TOKEN)");
  process.exit(1);
}
const source = createClient({ url: from, authToken: process.env.FROM_AUTH_TOKEN || undefined });
const target = createClient({ url: to, authToken: process.env.TO_AUTH_TOKEN || undefined });

const own = "name not like 'sqlite_%' and name not like 'libsql_%' and name not like '_litestream%'";
const existing = await target.execute(`select name from sqlite_master where type = 'table' and ${own}`);
if (existing.rows.length) {
  console.error(`${to} has tables already (${existing.rows.map((row) => row.name).join(", ")}): copy into an empty database.`);
  process.exit(1);
}
if (to.startsWith("file:")) await target.execute("PRAGMA journal_mode = WAL");
await target.execute("PRAGMA foreign_keys = OFF");

const schema = await source.execute(
  `select type, name, sql from sqlite_master where sql is not null and ${own}
   order by case type when 'table' then 0 else 1 end`,
);
const tables = schema.rows.filter((row) => row.type === "table");
for (const row of tables) await target.execute(String(row.sql));

// Parents before the tables that refer to them: a remote database checks
// foreign keys on every request, whatever a pragma said on another.
const names = tables.map((row) => String(row.name));
const parents = new Map<string, string[]>();
for (const name of names)
  parents.set(
    name,
    (await source.execute(`pragma foreign_key_list("${name.replaceAll('"', '""')}")`)).rows
      .map((row) => String(row.table))
      .filter((parent) => parent !== name && names.includes(parent)),
  );
const ordered: string[] = [];
const visit = (name: string, path = new Set<string>()) => {
  if (ordered.includes(name) || path.has(name)) return;
  path.add(name);
  for (const parent of parents.get(name) ?? []) visit(parent, path);
  ordered.push(name);
};
for (const name of names) visit(name);

const started = performance.now();
for (const table of ordered) {
  const quoted = `"${table.replaceAll('"', '""')}"`;
  const columns = (await source.execute(`select * from ${quoted} limit 0`)).columns;
  const blobs = table === "upload";
  const page = blobs ? 20 : 500;
  const insert = `insert into ${quoted} (rowid, ${columns.map((name) => `"${name}"`).join(", ")}) values (?, ${columns.map(() => "?").join(", ")})`;
  let last: InValue = BigInt("-9223372036854775808");
  let count = 0;
  for (;;) {
    const { rows } = await source.execute({
      sql: `select rowid as __rowid, * from ${quoted} where rowid > ? order by rowid limit ${page}`,
      args: [last],
    });
    if (!rows.length) break;
    await target.batch(
      [
        // A reply before its parent in the same page waits for the page's end.
        "PRAGMA defer_foreign_keys = ON",
        ...rows.map((row) => ({ sql: insert, args: [row.__rowid as InValue, ...columns.map((name) => row[name] as InValue)] })),
      ],
      "write",
    );
    last = rows.at(-1)!.__rowid as InValue;
    count += rows.length;
    if (rows.length < page) break;
  }
  const [{ n }] = (await target.execute(`select count(*) as n from ${quoted}`)).rows;
  const [{ n: expected }] = (await source.execute(`select count(*) as n from ${quoted}`)).rows;
  if (Number(n) !== Number(expected)) throw new Error(`${table}: copied ${n} of ${expected} rows.`);
  console.log(`${table}: ${count} rows`);
}
for (const row of schema.rows.filter((row) => row.type !== "table")) await target.execute(String(row.sql));
const check = (await target.execute("PRAGMA integrity_check")).rows[0];
console.log(`Copied ${tables.length} tables in ${Math.round(performance.now() - started)} ms; integrity: ${Object.values(check)[0]}.`);
source.close();
target.close();
