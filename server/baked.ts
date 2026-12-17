/**
 * The overview baked for the map's own renderer (scripts/bake.ts), served
 * from this machine's .dev/bake/out/ (or BAKED_DIR) where it has one:
 * development and local measurements. Where production serves it from
 * isn't settled; without it, the map draws as before.
 */
import { readFile } from "node:fs/promises";
import { join, normalize } from "node:path";

const root = () => process.env.BAKED_DIR || join(process.cwd(), ".dev", "bake", "out");

const types: Record<string, string> = {
  json: "application/json",
  png: "image/png",
  pft: "application/octet-stream",
};

export async function serveBaked(path: string) {
  const file = normalize(path);
  if (file.startsWith("..") || file.includes("\0")) return new Response(null, { status: 404 });
  try {
    const body = await readFile(join(root(), file));
    return new Response(body, {
      headers: {
        "Content-Type": types[file.split(".").pop() ?? ""] ?? "application/octet-stream",
        // Baked again in place while developing.
        "Cache-Control": "no-cache",
      },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}
