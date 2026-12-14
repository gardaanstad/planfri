/**
 * The browser's entry: hydrates the document the server rendered
 * (server/render.tsx) with the same data, once the page's code is in.
 */
import "@vitejs/plugin-react/preamble";
import { hydrateRoot } from "react-dom/client";
import { Document, type PageData } from "./document";
import { loadPage } from "./pages";

// A page left open across a deploy asks for code that is gone: load the
// new version instead (docs/vite-migration.md, "After a deploy"). Not
// offline, nor again within a minute: the page would be the same, and fail
// the same way.
addEventListener("vite:preloadError", (event) => {
  if (!navigator.onLine) return;
  try {
    if (Date.now() - Number(sessionStorage.getItem("planfri:reloaded") ?? 0) < 60_000) return;
    sessionStorage.setItem("planfri:reloaded", String(Date.now()));
  } catch {
    // Without sessionStorage, reload anyway.
  }
  event.preventDefault();
  location.reload();
});

/**
 * The page's data, as the server sent it (server/render.tsx). JSON has no
 * dates: the user's, as better-auth gives them, are made dates again.
 */
function pageData(): PageData {
  const data = JSON.parse(document.getElementById("page-data")!.textContent!) as PageData;
  userDates(data.root.user);
  // The account page's own copy of the user.
  if (data.page === "konto") userDates(data.props.user as PageData["root"]["user"]);
  return data;
}

function userDates(user: PageData["root"]["user"]) {
  if (!user) return;
  user.createdAt = new Date(user.createdAt);
  user.updatedAt = new Date(user.updatedAt);
}

/**
 * The props the page reads from addresses of their own (`PageData.external`),
 * laid into its props: fetched as the head's preloads asked for them, while
 * its code loads. Once more if the first try fails.
 */
async function readExternal(data: PageData) {
  const read = async (url: string) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url}: ${response.status}`);
    return response.json();
  };
  await Promise.all(
    Object.entries(data.external ?? {}).map(async ([key, url]) => {
      data.props[key] = await read(url).catch(() => read(url));
    }),
  );
}

const data = pageData();
const [Page] = await Promise.all([loadPage(data.page), readExternal(data)]);

hydrateRoot(
  document,
  <Document data={data}>
    <Page {...data.props} />
  </Document>,
);
