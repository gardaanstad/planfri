/**
 * The browser's entry: hydrates the document the server rendered
 * (server/render.tsx) with the same data, once the page's code is in.
 */
import "@vitejs/plugin-react/preamble";
import { hydrateRoot } from "react-dom/client";
import { Document, type PageData } from "./document";
import { loadPage } from "./pages";
import { askEarly, early } from "../app/lib/early";
import { dataArrived } from "../app/lib/page-data";
import { reportError, watchCodeLoads, type ErrorKind } from "../app/lib/page-errors";

// A page left open across a deploy asks for code that is gone, and a
// phone can lose the network as it asks: the part that needed it loads the
// page again (web/page-error-boundary.tsx, app/lib/page-errors.ts).
watchCodeLoads();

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
 * laid into its props: the head asked for them, while its code loads. Once
 * more if the first try fails.
 */
async function readExternal(data: PageData) {
  const read = async (url: string) => {
    const response = await early(url);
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
const [Page] = await Promise.all([loadPage(data.page), data.external && readExternal(data).then(dataArrived)]);
// Not before: it would take the line from the code.
data.next?.forEach(askEarly);

/** Logs an error React met as it would, and tells the server (production). */
const report = (kind: ErrorKind) => (error: unknown, info: { componentStack?: string }) => {
  console.error(error);
  reportError(kind, error, info.componentStack);
};

hydrateRoot(
  document,
  <Document data={data}>
    <Page {...data.props} />
  </Document>,
  import.meta.env.DEV
    ? {}
    : {
        // Shown in place of the page (web/page-error-boundary.tsx).
        onCaughtError: report("caught"),
        // Past every boundary: the document is gone.
        onUncaughtError: report("uncaught"),
        // A mismatch with the server's HTML, which React rendered over in
        // the browser: past every Suspense boundary, the whole document.
        onRecoverableError: report("recoverable"),
      },
);
