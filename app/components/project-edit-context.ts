/**
 * The open edit session of a project, for what the page draws whether or
 * not it is being edited (its header, its post): the editor's own code
 * (project-edit.tsx) loads apart, once editing starts or may.
 */
import { createContext, useContext } from "react";
import type { Project } from "../lib/data";

export type FieldId =
  | "title"
  | "description"
  | "images"
  | "timeline"
  | "categories"
  | "place"
  | "developer"
  | "budget"
  | "plans"
  | "website"
  | "partOf"
  | "sections"
  | "related"
  | "geometry";

export type EditStage = "edit" | "review" | "discard";

export type ProjectEdit = {
  draft: Project;
  original: Project;
  /** `changedFields(draft, original)`, computed once per render; none for a new project. */
  changed: FieldId[];
  /** A patch, or one worked out from the latest draft. */
  change: (
    patch: Partial<Project> | ((draft: Project) => Partial<Project>),
  ) => void;
  revert: (id: FieldId) => void;
  /** Photos still uploading hold back saving. */
  uploading: boolean;
  onUploading: (uploading: boolean) => void;
  /** Whether fields say what's wrong: a new project waits until saving is tried. */
  showErrors: boolean;
};
export const ProjectEditContext = createContext<ProjectEdit | null>(null);

/** The open edit session, or null outside edit mode. */
export const useProjectEdit = () => useContext(ProjectEditContext);
