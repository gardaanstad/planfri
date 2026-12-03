"use client";
import { useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import {
  formatPhotoDate,
  photoCredit,
  type PhotoCredit,
  type ProjectImage,
} from "../lib/data";
import { cx } from "../lib/cn";
import { mobileQuery, useMediaQuery } from "../lib/media";
import { fieldControl, primaryButton, secondaryButton, textButton } from "../lib/ui";
import { BottomSheet, useSheetClose } from "./action-sheet";
import Dialog from "./dialog";

/** What a picker knows of its photos' credits, and how it changes them. */
export type PhotoCredits = {
  of: (src: string) => PhotoCredit | undefined;
  set: (src: string, credit: PhotoCredit | undefined) => void;
  /** Whether this photo's credit may be changed here; all of them when unset. */
  editable?: (src: string) => boolean;
};

/** Credits kept beside a list of photo URLs, as the composers have them. */
export function usePhotoCredits(initial?: ProjectImage[]) {
  const [credits, setCredits] = useState<Record<string, PhotoCredit>>(() => {
    const known: Record<string, PhotoCredit> = {};
    for (const photo of initial ?? []) {
      const credit = photoCredit(photo);
      if (credit) known[photo.src] = credit;
    }
    return known;
  });
  return {
    of: (src: string) => credits[src],
    set: (src: string, credit: PhotoCredit | undefined) =>
      setCredits((all) => {
        const next = { ...all };
        if (credit) next[src] = credit;
        else delete next[src];
        return next;
      }),
    clear: () => setCredits({}),
    /** `srcs` as photos, each with its credit. */
    photos: (srcs: string[], alt?: string): ProjectImage[] =>
      srcs.map((src) => ({ src, ...(alt && { alt }), ...credits[src] })),
  };
}

/** A credit in a line, the way a tile or a caption shows it. */
export function creditText(credit: PhotoCredit) {
  return [
    credit.credit ?? (credit.source && hostname(credit.source)),
    credit.date && formatPhotoDate(credit.date),
  ]
    .filter(Boolean)
    .join(" · ");
}

function hostname(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** A photo's credit under it: the name, linked to its page, and the date. */
export function CreditLine({
  credit,
  className,
}: {
  credit: PhotoCredit | undefined;
  className?: string;
}) {
  if (!credit) return null;
  const name = credit.credit ?? (credit.source && hostname(credit.source));
  const date = credit.date && formatPhotoDate(credit.date);
  return (
    <span
      className={cx("min-w-0 truncate", className)}
      data-photo-credit=""
      // Cut short, it's told in full in a tooltip. React's enter fires
      // before the shared tooltip layer looks for it.
      onPointerEnter={(event) => {
        const element = event.currentTarget;
        if (element.scrollWidth > element.clientWidth)
          element.dataset.tooltip = creditText(credit);
        else delete element.dataset.tooltip;
      }}
    >
      {name &&
        (credit.source ? (
          <a
            href={credit.source}
            target="_blank"
            rel="noopener noreferrer"
            className="underline decoration-current/40 underline-offset-2 hover:decoration-current"
          >
            {name}
          </a>
        ) : (
          name
        ))}
      {name && date && " · "}
      {date}
    </span>
  );
}

/** `2024-03-12` as typed in a field: `12.03.2024`. */
const typedDate = (date: string) => date.split("-").reverse().join(".");

/** What's typed (`2024`, `3.2024`, `12.3.2024`) as stored; null when unclear. */
export function storedPhotoDate(text: string): string | null {
  const typed = text.trim();
  if (!typed) return "";
  const iso = /^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/.exec(typed);
  const dotted = /^(?:(?:(\d{1,2})[./])?(\d{1,2})[./])?(\d{4})$/.exec(typed);
  const [year, month, day] = iso
    ? [iso[1], iso[2], iso[3]]
    : dotted
      ? [dotted[3], dotted[2], dotted[1]]
      : [];
  if (!year) return null;
  if (!month) return year;
  const m = Number(month);
  if (m < 1 || m > 12) return null;
  const mm = String(m).padStart(2, "0");
  if (!day) return `${year}-${mm}`;
  const d = Number(day);
  const days = new Date(Date.UTC(Number(year), m, 0)).getUTCDate();
  if (d < 1 || d > days) return null;
  return `${year}-${mm}-${String(d).padStart(2, "0")}`;
}

const httpsLink = (url: string) => {
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
};

/**
 * Says where a photo is from: a name, a date and a link, each optional. A
 * dialog on desktop, a sheet on phones.
 */
export function PhotoCreditForm({
  src,
  credit,
  onSave,
  onClose,
}: {
  src: string;
  credit?: PhotoCredit;
  onSave: (credit: PhotoCredit | undefined) => void;
  onClose: () => void;
}) {
  const mobile = useMediaQuery(mobileQuery);
  const scroller = useRef<HTMLFormElement>(null);
  const title = "Kreditering";
  // Out of the form the picker sits in: a form can't hold another.
  if (mobile)
    return createPortal(
      <BottomSheet label={title} title={title} scroller={scroller} onClose={onClose}>
        <SheetFields
          formRef={scroller}
          src={src}
          credit={credit}
          onSave={onSave}
        />
      </BottomSheet>,
      document.body,
    );
  return createPortal(
    <Dialog
      title={title}
      closeButton={false}
      className="w-[420px]"
      initialFocusSelector="[data-credit-name]"
      onClose={onClose}
    >
      <Fields
        src={src}
        credit={credit}
        className="p-5"
        heading={<h2 className="text-title">{title}</h2>}
        onSave={(next) => {
          onSave(next);
          onClose();
        }}
        onCancel={onClose}
      />
    </Dialog>,
    document.body,
  );
}

function SheetFields({
  formRef,
  src,
  credit,
  onSave,
}: {
  formRef: React.RefObject<HTMLFormElement | null>;
  src: string;
  credit?: PhotoCredit;
  onSave: (credit: PhotoCredit | undefined) => void;
}) {
  const close = useSheetClose();
  return (
    <Fields
      formRef={formRef}
      src={src}
      credit={credit}
      className="px-3 pt-1 pb-2"
      onSave={(next) => close(() => onSave(next))}
      onCancel={() => close()}
    />
  );
}

function Fields({
  formRef,
  src,
  credit,
  heading,
  className,
  onSave,
  onCancel,
}: {
  formRef?: React.RefObject<HTMLFormElement | null>;
  src: string;
  credit?: PhotoCredit;
  heading?: React.ReactNode;
  className?: string;
  onSave: (credit: PhotoCredit | undefined) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [name, setName] = useState(credit?.credit ?? "");
  const [date, setDate] = useState(credit?.date ? typedDate(credit.date) : "");
  const [source, setSource] = useState(credit?.source ?? "");
  const [attempted, setAttempted] = useState(false);
  const stored = storedPhotoDate(date);
  const dateError = stored === null ? "Skriv år, måned.år eller dag.måned.år" : "";
  const sourceError =
    source.trim() && !httpsLink(source.trim()) ? "Bruk en https-lenke" : "";
  const label = "text-sm font-medium";
  const hint = "mt-1.5 text-xs";
  return (
    <form
      ref={formRef}
      noValidate
      className={className}
      data-photo-credit-form=""
      onSubmit={(event) => {
        event.preventDefault();
        // Kept from the project form around the picker.
        event.stopPropagation();
        setAttempted(true);
        if (dateError || sourceError) return;
        onSave(
          photoCredit({
            credit: name,
            date: stored ?? "",
            source,
          }),
        );
      }}
    >
      <div className="flex items-start gap-3.5">
        <div className="relative aspect-4/3 w-20 shrink-0 overflow-hidden rounded-md bg-surface-muted">
          <Image
            src={src}
            alt=""
            fill
            sizes="80px"
            unoptimized
            className="object-cover"
          />
        </div>
        <div className="min-w-0 pt-0.5">
          {heading}
          <p className={cx("text-ui text-muted", heading && "mt-1")}>
            Hvor bildet er fra. Alt er valgfritt.
          </p>
        </div>
      </div>
      <div className="mt-5 flex flex-col gap-4">
        <div>
          <label htmlFor={`${id}-name`} className={label}>
            Kilde
          </label>
          <input
            id={`${id}-name`}
            data-credit-name=""
            className={cx(fieldControl, "mt-2")}
            placeholder="Fotograf, byrå eller utbygger"
            maxLength={300}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div>
          <label htmlFor={`${id}-date`} className={label}>
            Dato
          </label>
          <input
            id={`${id}-date`}
            className={cx(fieldControl, "mt-2")}
            placeholder="2024, 3.2024 eller 12.3.2024"
            inputMode="decimal"
            maxLength={10}
            aria-invalid={(attempted && Boolean(dateError)) || undefined}
            aria-describedby={attempted && dateError ? `${id}-date-error` : undefined}
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
          {attempted && dateError && (
            <p id={`${id}-date-error`} className={cx(hint, "text-danger")}>
              {dateError}
            </p>
          )}
        </div>
        <div>
          <label htmlFor={`${id}-source`} className={label}>
            Lenke
          </label>
          <input
            id={`${id}-source`}
            type="url"
            inputMode="url"
            className={cx(fieldControl, "mt-2")}
            placeholder="https://…"
            maxLength={2000}
            aria-invalid={(attempted && Boolean(sourceError)) || undefined}
            aria-describedby={attempted && sourceError ? `${id}-source-error` : undefined}
            value={source}
            onChange={(event) => setSource(event.target.value)}
          />
          {attempted && sourceError && (
            <p id={`${id}-source-error`} className={cx(hint, "text-danger")}>
              {sourceError}
            </p>
          )}
        </div>
      </div>
      <div className="mt-6 flex items-center gap-2 max-sm:flex-col-reverse max-sm:items-stretch">
        {credit && (
          <button
            type="button"
            className={cx(textButton, "mr-auto max-sm:mr-0")}
            onClick={() => onSave(undefined)}
          >
            Fjern kreditering
          </button>
        )}
        <div className="ml-auto flex gap-2 max-sm:ml-0 max-sm:flex-col-reverse">
          <button type="button" className={secondaryButton} onClick={onCancel}>
            Avbryt
          </button>
          <button type="submit" className={primaryButton}>
            Lagre
          </button>
        </div>
      </div>
    </form>
  );
}
