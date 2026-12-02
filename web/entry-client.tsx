/**
 * The browser's entry: hydrates the document the server rendered
 * (server/render.tsx) with the same data, once the page's code is in.
 */
import "@vitejs/plugin-react/preamble";
import { hydrateRoot } from "react-dom/client";
import { Document, type PageData } from "./document";
import { loadPage } from "./pages";

// A page left open across a deploy asks for code that is gone: load the
// new version instead (docs/vite-migration.md, "After a deploy").
addEventListener("vite:preloadError", (event) => {
  event.preventDefault();
  location.reload();
});

/** Dates went over as `{ $date }` (server/render.tsx): made dates again, in place. */
function revive(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  const object = value as Record<string, unknown>;
  if (typeof object.$date === "string") return new Date(object.$date);
  for (const key in object) object[key] = revive(object[key]);
  return object;
}

const data = revive((self as unknown as { __PAGE__: PageData }).__PAGE__) as PageData;
const Page = await loadPage(data.page);

hydrateRoot(
  document,
  <Document data={data}>
    <Page {...data.props} />
  </Document>,
);
