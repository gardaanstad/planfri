/**
 * The overview baked for the map's own renderer (scripts/bake.ts), served
 * at /baked/ as it lies in this machine's .dev/bake/out/ (or BAKED_DIR),
 * read again each time: for the dev server, where it may be baked again in
 * place, and for a build without a copy of its own. A build carries its
 * own, named by its content (scripts/bake/build.ts), which the server
 * serves with the build's other files, for good; production's is baked as
 * its image is built (Dockerfile).
 */
import { readFile } from "node:fs/promises";
import { join, normalize } from "node:path";

const root = () => process.env.BAKED_DIR || join(process.cwd(), ".dev", "bake", "out");

const types: Record<string, string> = {
  json: "application/json",
  webp: "image/webp",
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
