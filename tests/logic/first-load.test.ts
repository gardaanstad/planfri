import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { firstLoad } from "../../scripts/first-load.mjs";

const root = resolve(import.meta.dir, "../..");
const files = firstLoad(root);
const has = (file: string) => files.has(resolve(root, file));

test("what a page waits for is left as written, what it loads later is compiled", () => {
  // Loaded with the page, on some address or device, and what those import.
  for (const file of ["explorer.tsx", "project-post.tsx", "phone-drawers.tsx", "drawer.tsx", "explorer-bars.ts", "account-menu.tsx", "map-shell.tsx", "map-controls.tsx"])
    expect([file, has(`app/components/${file}`)]).toEqual([file, true]);
  expect(has("shims/next/link.tsx")).toBe(true);
  // Fetched by import(), or only named for a type.
  for (const file of ["project-editor.tsx", "search-results.tsx", "suggestion-list.tsx", "transit-panel.tsx", "map-editor.ts"])
    expect([file, has(`app/components/${file}`)]).toEqual([file, false]);
});
