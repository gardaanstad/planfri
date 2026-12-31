"use client";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  blankProject,
  centroid,
  norwayBounds,
  type Point,
  type Project,
  withPhotos,
} from "../lib/data";
import { extentPoints, placeExtent, placesAt } from "../lib/places";
import type { MapView } from "../lib/explore-state";
import { errorMessage } from "../lib/api-client";
import { radioKeys, radioTab } from "./radio-keys";
import { cx } from "../lib/cn";
import { panelTitle, segmentedOption, underHeader } from "../lib/ui";
import { PanelHeader, usePanelExpand, usePanelUnfold } from "./panel";
import ProjectFields, { TitleField } from "./project-fields";
import { usePhotoCredits } from "./photo-credit";
import {
  CreateBar,
  finalize,
  focusField,
  invalidFields,
  ProjectEditContext,
} from "./project-edit";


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
  const [start] = useState(() => ({ ...blankProject, ...initial }));
  const [draft, setDraft] = useState(start);
  const [images, setImages] = useState<string[]>([]);
  const credits = usePhotoCredits();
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
      const [place] = placesAt(centroid(geometry));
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
    setSaving(true);
    setSaveError("");
    try {
      await onSave({
        ...project,
        id: `prosjekt-${crypto.randomUUID().slice(0, 8)}`,
        // A programme stands where its sections do; until it has any, in
        // its place.
        center: project.programme
          ? centroid(
              (() => {
                const extent = placeExtent(project.city);
                return extent ? extentPoints(extent) : norwayBounds;
              })(),
            )
          : centroid(project.geometry),
        ...withPhotos(project, credits.photos(images, project.title)),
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
  // Phones: the sheet up to its full height; and whether it's folded.
  const expandPanel = usePanelExpand();
  const folded = usePanelUnfold() !== null;
  function close() {
    // Folded, the question isn't in sight: it's asked again.
    if (discarding && !folded) return setDiscarding(false);
    if (!written()) return onClose();
    setDiscarding(true);
    // Asked in the dock at its foot: from a sheet swiped away, once it has come back.
    if (expandPanel) requestAnimationFrame(() => setTimeout(expandPanel));
  }
  useLayoutEffect(() => {
    closeRef.current = close;
    if (dirtyRef) dirtyRef.current = written;
  });
  // The tab closed or reloaded: the browser asks.
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (dirtyRef?.current?.()) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirtyRef]);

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
        className={cx(
          `min-h-0 flex-1 overflow-y-auto overscroll-contain scroller`,
          underHeader,
          // What scrolls into view stops clear of the dock (its card, 12px
          // below it and 12px above).
          "scroll-pb-24",
        )}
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
            // ⌘/Ctrl+Enter from anywhere in it, as in the composers. Enter
            // alone in a field ends that field, not the whole project.
            if (event.key !== "Enter") return;
            if (event.metaKey || event.ctrlKey) {
              event.preventDefault();
              void save();
            } else if (event.target instanceof HTMLInputElement) event.preventDefault();
          }}
        >
          <div className="flex flex-1 flex-col gap-6 px-4.5 pt-2 pb-4 md:px-gutter-scroll">
            <KindChoice
              programme={Boolean(draft.programme)}
              onChange={(programme) =>
                change({
                  programme: programme || undefined,
                  partOf: programme ? undefined : draft.partOf,
                })
              }
            />
            <TitleField
              autoFocus={!start.title}
              titleClassName={panelTitle}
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
                credits,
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

/**
 * A project, or a programme made of sections (InterCity, E39 without
 * ferries): two options side by side, the chosen one raised.
 */
function KindChoice({
  programme,
  onChange,
}: {
  programme: boolean;
  onChange: (programme: boolean) => void;
}) {
  return (
    <div
      className="-mb-2 flex max-w-72 gap-0.5 rounded-lg bg-surface-muted p-0.5"
      role="radiogroup"
      aria-label="Type"
      onKeyDown={radioKeys}
      data-kind-choice=""
    >
      <button
        type="button"
        role="radio"
        aria-checked={!programme}
        tabIndex={radioTab(!programme)}
        className={cx(segmentedOption, "flex-1 text-ui")}
        onClick={() => onChange(false)}
      >
        Prosjekt
      </button>
      <button
        type="button"
        role="radio"
        aria-checked={programme}
        tabIndex={radioTab(programme)}
        className={cx(segmentedOption, "flex-1 text-ui")}
        onClick={() => onChange(true)}
      >
        Program
      </button>
    </div>
  );
}
