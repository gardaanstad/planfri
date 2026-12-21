import type { Project } from "./data";

/** An edit of a project under way: what it began from, and what it's become. */
export type KeptEdit = { draft: Project; original: Project };

/**
 * Edits left with their project (Back, another project picked on the map,
 * Lagret opened) before they were saved, by the project's id: editing it
 * again in the same visit goes on from them. For the page's life alone, as
 * closing or reloading the page asks first.
 */
const kept = new Map<string, KeptEdit>();

export const keepEdit = (id: string, edit: KeptEdit) => void kept.set(id, edit);

/** The edit kept for a project, handed over: whoever takes it holds it now. */
export function takeEdit(id: string) {
  const edit = kept.get(id);
  kept.delete(id);
  return edit;
}
