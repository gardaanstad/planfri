/**
 * The built server's app: pages point at the client build's files, as its
 * manifest names them. api/server.ts serves it on Vercel, server/start.ts
 * locally (adding the static files Vercel serves itself).
 */
import manifest from "virtual:client-manifest";
import type { PageName } from "../web/pages";
import { createApp, type AppOptions } from "./app";
import type { Assets } from "./render";

type Chunk = { file: string; css?: string[]; imports?: string[]; dynamicImports?: string[] };
const chunks = manifest as Record<string, Chunk>;
const entry = "web/entry-client.tsx";

/** A chunk and everything it imports statically. */
function closure(key: string, seen = new Set<string>()) {
  if (seen.has(key) || !chunks[key]) return seen;
  seen.add(key);
  for (const next of chunks[key].imports ?? []) closure(next, seen);
  return seen;
}

const filesOf = (page: PageName) => [...closure(entry), ...closure(`web/pages/${page}.tsx`)].map((key) => chunks[key]);

export const assets: Assets = {
  bootstrap: [`/${chunks[entry].file}`],
  styles: (page) => [...new Set(filesOf(page).flatMap((chunk) => chunk.css ?? []))].map((file) => `/${file}`),
  modules: (page) => [...new Set(filesOf(page).map((chunk) => chunk.file))].filter((file) => file !== chunks[entry].file).map((file) => `/${file}`),
};

export function createProductionApp(options: Omit<AppOptions, "assets" | "production"> = {}) {
  return createApp({ assets, production: true, ...options });
}

export default createProductionApp();
