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

const data = pageData();
const Page = await loadPage(data.page);

hydrateRoot(
  document,
  <Document data={data}>
    <Page {...data.props} />
  </Document>,
);
