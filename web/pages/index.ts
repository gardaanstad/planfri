/**
 * Every page component by name, loaded when a page of its kind hydrates
 * (web/entry-client.tsx). server/pages.tsx names the page each URL renders.
 */
import type { ComponentType } from "react";

const pages = {
  explore: () => import("./explore"),
  front: () => import("./front"),
  project: () => import("./project"),
  brief: () => import("./brief"),
  directory: () => import("./directory"),
  figures: () => import("./figures"),
  near: () => import("./near"),
  "not-found": () => import("./not-found"),
  personvern: () => import("./personvern"),
  "apne-data": () => import("./apne-data"),
  collection: () => import("./collection"),
  "logg-inn": () => import("./logg-inn"),
  konto: () => import("./konto"),
  embed: () => import("./embed"),
};

export type PageName = keyof typeof pages;

/** A page's component, rendered with the props its loader gave. */
export async function loadPage(name: PageName) {
  return (await pages[name]()).default as ComponentType<Record<string, unknown>>;
}
