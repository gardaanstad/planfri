/**
 * Every page component by name, loaded when a page of its kind hydrates
 * (web/entry-client.tsx). server/pages.tsx names the page each URL renders.
 */
export const pages = {
  explore: () => import("./explore"),
  "not-found": () => import("./not-found"),
  personvern: () => import("./personvern"),
  "apne-data": () => import("./apne-data"),
  collection: () => import("./collection"),
  "logg-inn": () => import("./logg-inn"),
  konto: () => import("./konto"),
  embed: () => import("./embed"),
};

export type PageName = keyof typeof pages;
