import { timingSafeEqual } from "node:crypto";
import { exportDatabase } from "@/app/lib/server/export";

/**
 * Production's public data as a SQLite file, for `bun run db:pull`
 * (lib/server/export.ts): with `Authorization: Bearer <EXPORT_TOKEN>`, on a
 * server whose database is its own file. Elsewhere, or without the token,
 * there's none.
 */
export async function GET(request: Request) {
  const token = process.env.EXPORT_TOKEN;
  const sent = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const allowed =
    !!token && sent.length === token.length && timingSafeEqual(Buffer.from(sent), Buffer.from(token));
  const headers = { "Cache-Control": "private, no-store" };
  if (!allowed) return new Response("Finnes ikke.", { status: 404, headers });
  const file = await exportDatabase();
  if (!file) return new Response("Finnes ikke.", { status: 404, headers });
  return new Response(file as Uint8Array<ArrayBuffer>, {
    headers: { ...headers, "Content-Type": "application/vnd.sqlite3", "Content-Length": String(file.byteLength) },
  });
}
