"use client";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { centroid, type Point, type Project } from "../lib/data";
import { projectPlaces } from "../lib/places";
import type { MapView } from "../lib/explore-state";
import { errorMessage } from "../lib/api-client";
import { cn } from "../lib/cn";
import { underHeader } from "../lib/ui";
import { PanelHeader } from "./panel";
import ProjectFields, { TitleField } from "./project-fields";
import {
  CreateBar,
  finalize,
  focusField,
  invalidFields,
  ProjectEditContext,
} from "./project-edit";
import { sheetScroll } from "@/app/lib/sheet-scroll";

const blank: Project = {
  id: "",
  title: "",
  description: "",
  website: "",
  city: "",
  district: "",
  categories: [],
  status: "planned",
  year: "",
  developer: "",
  center: [0, 0],
  geometry: [],
  geometryType: "area",
  image: "",
  comments: 0,
  updated: "",
  updates: [],
};

/**
 * A new project, or a member's suggestion of one: a panel in the explorer,
 * written as the page it will become (see `ProjectFields`), with what's
 * still needed and the action floating under it. Closing it with something
 * written asks first; the panel's close button goes through `closeRef`.
 */
export default function ProjectEditor({
  onClose,
  onSave,
  closeRef,
  dirtyRef,
  initial,
  view,
  suggest = false,
}: {
  onClose: () => void;
  onSave: (project: Project) => Promise<void>;
  closeRef: RefObject<(() => void) | null>;
  /** Whether anything has been written since it opened. */
  dirtyRef?: RefObject<(() => boolean) | null>;
  /** A head start, such as a railway from OpenStreetMap. */
  initial?: Partial<Project>;
  /** Where the drawing map opens, in place of the place's preset view. */
  view?: MapView;
  /** A member's suggestion, which waits for a moderator. */
  suggest?: boolean;
}) {
  const [start] = useState(() => ({ ...blank, ...initial }));
  const [draft, setDraft] = useState(start);
  const [images, setImages] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  // Errors wait until saving is first tried, then follow every edit.
  const [attempted, setAttempted] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const ids = useId();
  const change = (
    patch: Partial<Project> | ((draft: Project) => Partial<Project>),
  ) =>
    setDraft((current) => ({
      ...current,
      ...(typeof patch === "function" ? patch(current) : patch),
    }));
  // Until a place is picked, the drawing names it.
  const autoCity = useRef(!start.city);
  function drawn(geometry: Point[]) {
    const patch: Partial<Project> = { geometry };
    if (autoCity.current && geometry.length) {
      const [place] = projectPlaces("", centroid(geometry));
      if (place) patch.city = place;
    }
    change(patch);
  }

  async function save() {
    if (saving || uploading) return;
    setAttempted(true);
    const problems = invalidFields(draft);
    if (problems.length) {
      if (form.current) focusField(problems[0], form.current);
      return;
    }
    const project = finalize(draft);
    const [cover = "", ...more] = images;
    setSaving(true);
    setSaveError("");
    try {
      await onSave({
        ...project,
        id: `prosjekt-${crypto.randomUUID().slice(0, 8)}`,
        center: centroid(project.geometry),
        image: cover,
        images: more.length
          ? more.map((src) => ({ src, alt: project.title }))
          : undefined,
        updated: new Date().toISOString(),
      });
    } catch (failure) {
      setSaveError(errorMessage(failure, "Kunne ikke lagre prosjektet."));
    } finally {
      setSaving(false);
    }
  }
  const written = () =>
    images.length > 0 || JSON.stringify(draft) !== JSON.stringify(start);
  function close() {
    if (discarding) setDiscarding(false);
    else if (written()) setDiscarding(true);
    else onClose();
  }
  useLayoutEffect(() => {
    closeRef.current = close;
    if (dirtyRef) dirtyRef.current = written;
  });

  const edit = {
    draft,
    original: start,
    // A new project has nothing to compare with.
    changed: [],
    change,
    revert: () => {},
    uploading,
    onUploading: setUploading,
    showErrors: attempted,
  };

  return (
    <ProjectEditContext value={edit}>
      <PanelHeader title={suggest ? "Foreslå prosjekt" : "Nytt prosjekt"} />
      <div
        className={cn(`min-h-0 flex-1 ${sheetScroll} scrollbar-thin`, underHeader)}
        data-project-editor=""
        data-drawer-scroll
      >
        <form
          ref={form}
          noValidate
          className="flex min-h-full flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
          onKeyDown={(event) => {
            // ⌘/Ctrl+Enter from anywhere in it, as in the composers.
            if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey))
              return;
            event.preventDefault();
            void save();
          }}
        >
          <div className="flex flex-1 flex-col gap-6 px-4.5 pt-2 pb-4 md:px-gutter-scroll">
            <TitleField
              autoFocus={!start.title}
              titleClassName={cn("text-title", "max-md:text-[1.25rem]")}
            />
            <ProjectFields
              idPrefix={ids}
              rawInput={!suggest}
              view={view}
              autoFocusDescription={Boolean(start.title) && !start.description}
              onGeometry={drawn}
              onFill={(patch) => {
                if (patch.city) autoCity.current = false;
              }}
              onCity={(city) => {
                autoCity.current = false;
                change({ city });
              }}
              photos={{
                value: images,
                onChange: setImages,
                pasteScope: "[data-project-editor]",
              }}
            />
          </div>
          <CreateBar
            discarding={discarding}
            saving={saving}
            saveError={saveError}
            suggest={suggest}
            onFocusField={(id) => {
              setAttempted(true);
              if (form.current) focusField(id, form.current);
            }}
            onKeep={() => setDiscarding(false)}
            onDiscard={onClose}
            onCancel={close}
          />
        </form>
      </div>
    </ProjectEditContext>
  );
}
