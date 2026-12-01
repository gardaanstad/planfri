"use client";
import { useId, useState } from "react";
import { AlertCircle, Check, ClipboardPaste } from "lucide-react";
import type { Project } from "../lib/data";
import { readRawInput, type RawInputField } from "../lib/raw-input";
import { cn } from "../lib/cn";
import { fieldControl, textButton } from "../lib/ui";
import {
  fields,
  invalidFields,
  primaryDockButton,
  quietDockButton,
} from "./project-edit";

/** Each filled field as the summary names it. */
const names: Record<RawInputField, string> = {
  title: "prosjektnavn",
  categories: "kategori",
  place: "sted",
  timeline: "tidslinje",
  description: "beskrivelse",
  developer: "byggherre",
  budget: "budsjett",
  website: "prosjektlenke",
};

const list = (items: string[]) =>
  items.length > 1
    ? `${items.slice(0, -1).join(", ")} og ${items.at(-1)}`
    : (items[0] ?? "");

/**
 * Raw input: a project's facts from the research skill, pasted to fill the
 * form (see `lib/raw-input.ts`). Pasting fills it at once; text typed or
 * changed fills it on "Fyll ut". Fields the text doesn't name stay as they
 * are; what's still missing, and what couldn't be used, show after.
 */
export default function RawInput({
  draft,
  onFill,
  className,
}: {
  draft: Project;
  onFill: (patch: Partial<Project>) => void;
  className?: string;
}) {
  const ids = useId();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState<{
    filled: RawInputField[];
    warnings: string[];
    remaining: string[];
  }>();

  /** Whether the text filled the form. */
  function fill(text: string) {
    const read = readRawInput(text, draft);
    if ("error" in read) {
      setError(read.error);
      return false;
    }
    onFill(read.patch);
    setResult({
      filled: read.filled,
      warnings: read.warnings,
      remaining: invalidFields({ ...draft, ...read.patch }).map((id) =>
        fields[id].label.toLowerCase(),
      ),
    });
    setOpen(false);
    setValue("");
    setError("");
    return true;
  }

  return (
    <div className={className} data-raw-input="">
      {open ? (
        <div className="rounded-xl border border-border-strong px-3.5 pt-3 pb-2.5">
          <label
            htmlFor={`${ids}-text`}
            className="block text-xs leading-normal font-medium text-ink"
          >
            Rådata
          </label>
          <p
            id={`${ids}-hint`}
            className="mt-0.5 mb-2 text-xs leading-normal text-muted"
          >
            Lim inn teksten fra research. Felt den ikke nevner blir stående.
          </p>
          <textarea
            id={`${ids}-text`}
            className={cn(
              fieldControl,
              "block field-sizing-content max-h-80 min-h-24 resize-none rounded-lg px-3 py-2 font-mono text-xs leading-relaxed max-sm:text-base",
              error && "border-danger focus:border-danger focus:ring-danger/12",
            )}
            aria-describedby={`${ids}-hint${error ? ` ${ids}-error` : ""}`}
            aria-invalid={error ? true : undefined}
            autoFocus
            spellCheck={false}
            placeholder='{ "planfri": 1, "title": … }'
            value={value}
            // An error stays until the next try, so a failed paste says why.
            onChange={(event) => setValue(event.target.value)}
            onPaste={(event) => {
              // A whole paste fills the form at once; anything else lands
              // in the field to fix.
              const pasted = event.clipboardData.getData("text/plain");
              if (value.trim() || !pasted) return;
              if (fill(pasted)) event.preventDefault();
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                fill(value);
              }
            }}
          />
          <div className="mt-2 flex min-h-9 items-center gap-1.5 pointer-coarse:min-h-11">
            <p
              id={`${ids}-error`}
              className="mr-auto flex min-w-0 items-center gap-1 text-xs leading-normal text-danger [&>svg]:shrink-0"
              role="status"
            >
              {error && (
                <>
                  <AlertCircle size={14} aria-hidden="true" />
                  {error}
                </>
              )}
            </p>
            <button
              type="button"
              className={quietDockButton}
              onClick={() => {
                setOpen(false);
                setValue("");
                setError("");
              }}
            >
              Avbryt
            </button>
            <button
              type="button"
              className={primaryDockButton}
              disabled={!value.trim()}
              onClick={() => fill(value)}
            >
              Fyll ut
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          className={cn(textButton, "-ml-2 text-ui")}
          onClick={() => {
            setOpen(true);
            setResult(undefined);
          }}
        >
          <ClipboardPaste size={16} aria-hidden="true" />
          Lim inn rådata
        </button>
      )}
      {result && !open && (
        <div className="mt-1 flex flex-col gap-1 text-xs leading-normal" role="status">
          <p className="flex items-start gap-1.5 text-ink-soft [&>svg]:mt-0.5 [&>svg]:shrink-0">
            <Check size={14} className="text-accent" aria-hidden="true" />
            <span>
              Fylte ut {list(result.filled.map((field) => names[field]))}.
              {result.remaining.length > 0 &&
                ` Gjenstår: ${list(result.remaining)}.`}
            </span>
          </p>
          {result.warnings.map((warning) => (
            <p
              key={warning}
              className="flex items-start gap-1.5 text-warning [&>svg]:mt-0.5 [&>svg]:shrink-0"
            >
              <AlertCircle size={14} aria-hidden="true" />
              <span>{warning}</span>
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
