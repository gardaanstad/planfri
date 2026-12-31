"use client";
import { useEffect, useEffectEvent, useState } from "react";
import { Banknote, Building2, Layers, Link2, MapPin, ScrollText, Shapes, Waypoints } from "lucide-react";
import { useDrawSurface } from "./draw-surface";
import type { Point, Project } from "../lib/data";
import { formatBudget, parseBudget, unknownDeveloper } from "../lib/data";
import type { MapView } from "../lib/explore-state";
import { cx } from "../lib/cn";
import CategoryPicker from "./category-picker";
import EstimateInput from "./estimate-input";
import DrawingMap from "./drawing-map";
import ImagePicker from "./image-picker";
import type { PhotoCredits } from "./photo-credit";
import PlacePicker from "./place-picker";
import PlansInput from "./plans-input";
import type { MissingFigure } from "./project-plate";
import ProjectPicker from "./project-picker";
import SectionsInput from "./sections-input";
import RawInput from "./raw-input";
import TimelineInput from "./timeline-input";
import dynamic from "next/dynamic";
import { alongRedrawn } from "../lib/line-redrawn";
import { takesDrawing, takesSections } from "../lib/street";
import {
  bareField,
  bareText,
  EditField,
  factInput,
  FactRow,
  focusField,
  Follows,
  useFieldError,
  useInvalidProps,
  useProjectEdit,
} from "./project-edit";

// A street's sections and map drawing bring their editors: loaded for streets alone.
const CrossSectionInput = dynamic(() => import("./cross-section-input"), { ssr: false });
const MapDrawingInput = dynamic(() => import("./map-drawing-input"), { ssr: false });

/**
 * A project's name, written as its heading: no box, the title's own type,
 * Enter going nowhere since a title is one line.
 */
export function TitleField({
  className,
  autoFocus,
  titleClassName,
}: {
  className?: string;
  autoFocus?: boolean;
  /** The heading's type and leading, so the field reads as the title. */
  titleClassName: string;
}) {
  const edit = useProjectEdit();
  const invalid = useInvalidProps("title");
  if (!edit) return null;
  return (
    <EditField id="title" className={className}>
      <textarea
        {...invalid}
        className={cx(
          bareField,
          "field-sizing-content min-h-0 resize-none",
          titleClassName,
        )}
        aria-label="Prosjektnavn"
        placeholder="Prosjektnavn"
        maxLength={160}
        rows={1}
        autoFocus={autoFocus}
        autoComplete="off"
        value={edit.draft.title}
        onChange={(event) =>
          edit.change({ title: event.target.value.replace(/\n/g, " ") })
        }
        onKeyDown={(event) => {
          if (event.key === "Enter") event.preventDefault();
        }}
      />
    </EditField>
  );
}

const budgetText = (budget: number | undefined) =>
  budget === undefined || Number.isNaN(budget) ? "" : formatBudget(budget, true);

/**
 * The budget as typed, read into kroner as it's written. The text stays as
 * typed while it reads as the draft's budget; a budget set from elsewhere
 * (a revert, pasted research) is written out afresh.
 */
export function BudgetInput({
  value,
  onChange,
  label = "Budsjett",
  className = factInput,
  invalid: marked,
}: {
  value: number | undefined;
  onChange: (budget: number | undefined) => void;
  label?: string;
  className?: string;
  /** An earlier estimate's amount: marked on its own, not as the budget. */
  invalid?: boolean;
}) {
  const fieldInvalid = useInvalidProps("budget");
  const invalid =
    marked === undefined
      ? Number.isNaN(value)
        ? fieldInvalid
        : {}
      : { "aria-invalid": marked || undefined };
  const [text, setText] = useState(() => budgetText(value));
  const [shown, setShown] = useState(value);
  if (!Object.is(shown, value)) {
    setShown(value);
    if (!Object.is(parseBudget(text), value)) setText(budgetText(value));
  }
  return (
    <input
      {...invalid}
      className={className}
      aria-label={label}
      inputMode="decimal"
      autoComplete="off"
      maxLength={40}
      placeholder="F.eks. 4,2 mrd."
      value={text}
      onChange={(event) => {
        setText(event.target.value);
        onChange(parseBudget(event.target.value));
      }}
      onBlur={() => {
        // Read, it's written as the page will show it.
        if (value !== undefined && !Number.isNaN(value))
          setText(budgetText(value));
      }}
    />
  );
}

/**
 * Where a fact is from, under its field once it's written: a quiet line
 * with a link's mark, as the description's source is.
 */
function SourceInput({
  field,
  label,
  stated,
  value,
  onChange,
}: {
  field: "developer" | "budget" | "plans";
  label: string;
  /** Whether there is a fact to be from somewhere. */
  stated: boolean;
  value: string | undefined;
  onChange: (url: string) => void;
}) {
  const invalid = useInvalidProps(field);
  return (
    <Follows shown={stated || Boolean(value)}>
      <label className="flex items-center gap-2 border-t border-border text-muted" data-fact-source={field}>
        <Link2 size={14} aria-hidden="true" className="shrink-0" />
        <input
          {...invalid}
          className={cx(bareField, "min-h-9 text-ui max-md:text-base")}
          aria-label={label}
          type="url"
          inputMode="url"
          maxLength={2000}
          placeholder="Kilde: https://…"
          value={value || ""}
          onChange={(event) => onChange(event.target.value)}
        />
      </label>
    </Follows>
  );
}

/**
 * Every part of a project but its title, the same for a new project and an
 * edit: the facts as rows, then the map, the timeline, the text and photos
 * as sections, each on its rail (see `rail`).
 */
export default function ProjectFields({
  idPrefix,
  photos,
  onGeometry,
  onCity,
  onFill,
  view,
  rawInput = false,
  autoFocusDescription = false,
  startAt,
}: {
  idPrefix: string;
  photos: {
    value: string[];
    onChange: (update: (current: string[]) => string[]) => void;
    max?: number;
    pasteScope: string;
    credits: PhotoCredits;
  };
  /** In place of setting the geometry, such as to name the place by it. */
  onGeometry?: (points: Point[]) => void;
  onCity?: (city: string) => void;
  /** Before pasted research fills the fields. */
  onFill?: (patch: Partial<Project>) => void;
  /** Where the drawing map opens, in place of the place's preset view. */
  view?: MapView;
  /** Moderators can fill it in from the research skill's output. */
  rawInput?: boolean;
  autoFocusDescription?: boolean;
  /** The figure it was opened to fill in: in view, the cursor in it. */
  startAt?: MissingFigure;
}) {
  const edit = useProjectEdit();
  const start = useEffectEvent(() => {
    if (startAt === "budget") focusField("budget");
    // The year is when its timeline's Ferdig is due.
    if (startAt === "year") focusField("timeline", document, 'input[data-step-date="completed"]');
  });
  useEffect(() => start(), []);
  const placeInvalid = useInvalidProps("place");
  const websiteInvalid = useInvalidProps("website");
  const descriptionInvalid = useInvalidProps("description");
  const geometryError = useFieldError("geometry");
  // Desktop: drawn on the explorer's map area (see `useDrawSurface`).
  const surface = useDrawSurface();
  if (!edit) return null;
  const { draft, change } = edit;
  const set = (patch: Partial<Project>) => change(patch);
  const drawn = (geometry: Point[]) => {
    // What's placed along the line goes with it, from the draft as it was.
    change((draft) => alongRedrawn(draft, geometry));
    if (onGeometry) onGeometry(geometry);
    else set({ geometry });
  };
  return (
    <div className="flex flex-col gap-7">
      {rawInput && (
        <RawInput
          className="-mb-2"
          draft={draft}
          pasteScope={photos.pasteScope}
          onFill={(patch) => {
            onFill?.(patch);
            change(patch);
          }}
        />
      )}
      <div className="border-t border-border" role="group" aria-label="Fakta">
        <FactRow id="categories" label="Kategori" icon={<Shapes size={16} />}>
          <CategoryPicker
            className="[&_[data-slot=choice-menu]]:-left-2"
            triggerClassName={cx(
              "min-h-11 rounded-none border-transparent bg-transparent px-0 text-body max-md:text-base",
              "md:hover:border-transparent md:hover:bg-transparent md:aria-expanded:border-transparent",
              "[&>svg:last-child]:text-muted",
            )}
            invalid={edit.showErrors && !draft.categories.length}
            value={draft.categories}
            onChange={(categories) => set({ categories })}
          />
        </FactRow>
        <FactRow id="place" label="Sted" icon={<MapPin size={16} />}>
          <div className="flex min-w-0 items-center">
            <div className="min-w-0 flex-1">
              <PlacePicker
                {...placeInvalid}
                className={factInput}
                aria-label="Sted"
                placeholder="Kommune"
                value={draft.city}
                onChange={(city) => (onCity ? onCity(city) : set({ city }))}
              />
            </div>
            <span
              className="mx-2.5 h-5 w-px shrink-0 bg-border"
              aria-hidden="true"
            />
            <input
              className={cx(factInput, "flex-1")}
              aria-label="Område / bydel"
              placeholder="Bydel"
              maxLength={80}
              value={draft.district}
              onChange={(event) => set({ district: event.target.value })}
            />
          </div>
        </FactRow>
        <FactRow
          id="developer"
          label="Utvikler"
          icon={<Building2 size={16} />}
        >
          <input
            className={factInput}
            aria-label="Utvikler"
            placeholder={unknownDeveloper}
            maxLength={100}
            value={draft.developer}
            onChange={(event) => set({ developer: event.target.value })}
          />
          <SourceInput
            field="developer"
            label="Kilde for utvikler"
            stated={Boolean(draft.developer.trim())}
            value={draft.developerSource}
            onChange={(developerSource) => set({ developerSource })}
          />
        </FactRow>
        <FactRow id="budget" label="Budsjett" icon={<Banknote size={16} />}>
          <BudgetInput
            value={draft.budget}
            onChange={(budget) => set({ budget })}
          />
          <SourceInput
            field="budget"
            label="Kilde for budsjett"
            stated={draft.budget !== undefined}
            value={draft.budgetSource}
            onChange={(budgetSource) => set({ budgetSource })}
          />
          <Follows shown={draft.budget !== undefined || Boolean(draft.budgetEstimates?.length)}>
            <EstimateInput
              kind="budget"
              estimates={draft.budgetEstimates}
              showErrors={edit.showErrors}
              onChange={(budgetEstimates) => set({ budgetEstimates })}
            />
          </Follows>
        </FactRow>
        <FactRow id="plans" label="Planer" icon={<ScrollText size={16} />}>
          <PlansInput value={draft.plans ?? []} onChange={(plans) => set({ plans })} />
          <SourceInput
            field="plans"
            label="Kilde for planer"
            stated={Boolean(draft.plans?.length)}
            value={draft.plansSource}
            onChange={(plansSource) => set({ plansSource })}
          />
        </FactRow>
        {/* A programme is part of none. */}
        {!draft.programme && (
          <FactRow id="partOf" label="Del av" icon={<Layers size={16} />}>
            <ProjectPicker
              className={factInput}
              label="Del av"
              placeholder="Søk etter et program"
              emptyText="Ingen program funnet"
              value={draft.partOf ? [draft.partOf] : []}
              onChange={([partOf]) => set({ partOf })}
              candidates={(project) =>
                Boolean(project.programme) && project.id !== draft.id
              }
            />
          </FactRow>
        )}
        <FactRow
          id="related"
          label="Henger sammen med"
          icon={<Waypoints size={16} />}
        >
          <ProjectPicker
            multiple
            className={factInput}
            label="Henger sammen med"
            placeholder="Søk etter prosjekter"
            value={draft.related ?? []}
            onChange={(related) => set({ related })}
            candidates={(project) => project.id !== draft.id}
          />
        </FactRow>
        <FactRow id="website" label="Lenke" icon={<Link2 size={16} />}>
          <input
            {...websiteInvalid}
            className={factInput}
            aria-label="Prosjektlenke"
            type="url"
            inputMode="url"
            maxLength={2000}
            placeholder="https://…"
            value={draft.website || ""}
            onChange={(event) => set({ website: event.target.value })}
          />
        </FactRow>
      </div>
      {draft.programme ? (
        <EditField id="sections" label="Delstrekninger">
          <p className="mb-2 text-ui leading-5 text-muted" data-programme-note="">
            Sted, status og årstall kommer fra delstrekningene.
          </p>
          <SectionsInput
            programmeId={draft.id || `${idPrefix}-new`}
            value={draft.sections ?? []}
            onChange={(sections) => set({ sections })}
          />
        </EditField>
      ) : surface ? (
        // Drawn on the explorer's map beside the form, its tools and what's
        // wrong over the map: nothing of it here.
        <DrawingMap
          project={draft.id}
          city={draft.city.trim() || "Oslo"}
          points={draft.geometry}
          shape={draft.geometryType}
          onPointsChange={drawn}
          onShapeChange={(geometryType) => set({ geometryType })}
          view={view}
          error={geometryError}
          field="geometry"
        />
      ) : (
        <EditField id="geometry" label="Kart">
          <DrawingMap
            project={draft.id}
            city={draft.city.trim() || "Oslo"}
            points={draft.geometry}
            shape={draft.geometryType}
            onPointsChange={drawn}
            onShapeChange={(geometryType) => set({ geometryType })}
            view={view}
          />
        </EditField>
      )}
      {!draft.programme && (
        <EditField id="timeline" label="Tidslinje">
          <TimelineInput
            draft={draft}
            change={set}
            idPrefix={`${idPrefix}-timeline`}
            showErrors={edit.showErrors}
          />
        </EditField>
      )}
      <EditField id="description" label="Beskrivelse">
        <textarea
          className={cx(
            bareText,
            "field-sizing-content min-h-24 w-full min-w-0 resize-none text-body leading-[1.65] text-ink-soft max-md:text-base",
          )}
          aria-label="Beskrivelse"
          placeholder="Hva bygges, hvor, og hvorfor?"
          maxLength={10000}
          autoFocus={autoFocusDescription}
          value={draft.description}
          onChange={(event) => set({ description: event.target.value })}
        />
        <Follows shown={Boolean(draft.description.trim() || draft.descriptionSource)}>
          <label className="mt-2 flex items-center gap-2 border-t border-border text-muted">
            <Link2 size={14} aria-hidden="true" className="shrink-0" />
            <input
              {...descriptionInvalid}
              className={cx(bareField, "min-h-11 text-ui max-md:text-base")}
              aria-label="Tekstens kilde"
              type="url"
              inputMode="url"
              maxLength={2000}
              placeholder="Kilde: https://…"
              value={draft.descriptionSource || ""}
              onChange={(event) =>
                set({ descriptionSource: event.target.value })
              }
            />
          </label>
        </Follows>
      </EditField>
      {!draft.programme && takesSections(draft) && (
        <EditField id="crossSections" label="Gatesnitt">
          <CrossSectionInput draft={draft} change={change} />
        </EditField>
      )}
      {!draft.programme && takesDrawing(draft) && (
        <EditField id="mapDrawing" label="Karttegning">
          <MapDrawingInput draft={draft} change={change} />
        </EditField>
      )}
      <EditField id="images" label="Bilder">
        <ImagePicker
          cover
          max={photos.max}
          pasteScope={photos.pasteScope}
          value={photos.value}
          onChange={photos.onChange}
          onBusy={edit.onUploading}
          credits={photos.credits}
        />
      </EditField>
    </div>
  );
}
