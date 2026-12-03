"use client";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { CheckmarkIcon, PasteIcon, WarningIcon } from "./icons";
import type { Project } from "../lib/data";
import {
  isRawInput,
  readRawInput,
  type RawInputField,
} from "../lib/raw-input";
import { cx } from "../lib/cn";
import { useCommunity } from "./community-provider";
import { fieldFrame, fieldTone, pillButton } from "../lib/ui";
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
  partOf: "program",
  sections: "delstrekninger",
  related: "relaterte prosjekter",
};

/** Raw inputs taking pastes, latest last; a paste with no field focused goes to it. */
const pasteTargets: HTMLElement[] = [];

const list = (items: string[]) =>
  items.length > 1
    ? `${items.slice(0, -1).join(", ")} og ${items.at(-1)}`
    : (items[0] ?? "");

/**
 * Raw input: a project's facts from the research skill, pasted to fill the
 * form (see `lib/raw-input.ts`). "Lim inn rådata" fills it from the
 * clipboard when that holds research, and otherwise opens a field to paste
 * or type it in; a paste fills it at once, text typed or changed on "Fyll
 * ut". Research (with its `planfri` key) pasted anywhere inside `pasteScope`,
 * or with nothing focused, fills it too, as images go to the photos. Fields
 * the text doesn't name stay as they are; what's still missing, and what
 * couldn't be used, show after.
 */
export default function RawInput({
  draft,
  onFill,
  pasteScope,
  className,
}: {
  draft: Project;
  onFill: (patch: Partial<Project>) => void;
  pasteScope?: string;
  className?: string;
}) {
  const ids = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const { projects } = useCommunity();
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
    const read = readRawInput(text, draft, projects);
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

  const fillRef = useRef(fill);
  useLayoutEffect(() => {
    fillRef.current = fill;
  });
  useLayoutEffect(() => {
    const root = rootRef.current;
    const scope = pasteScope ? root?.closest<HTMLElement>(pasteScope) : null;
    if (!root || !scope) return;
    const self: HTMLElement = root;
    const area: HTMLElement = scope;
    pasteTargets.push(self);
    function paste(event: ClipboardEvent) {
      if (event.defaultPrevented || !event.clipboardData) return;
      const target = event.target instanceof Element ? event.target : null;
      // The field's own paste handles itself.
      if (target && self.contains(target)) return;
      const inScope = target && area.contains(target);
      const unfocused = !target || target === document.body;
      if (!inScope && !(unfocused && pasteTargets.at(-1) === self)) return;
      const text = event.clipboardData.getData("text/plain");
      if (!isRawInput(text)) return;
      if (fillRef.current(text)) event.preventDefault();
    }
    document.addEventListener("paste", paste);
    return () => {
      document.removeEventListener("paste", paste);
      pasteTargets.splice(pasteTargets.indexOf(self), 1);
    };
  }, [pasteScope]);

  /** Fills from the clipboard if it holds research; else opens the field. */
  async function pasteClipboard() {
    setResult(undefined);
    let text = "";
    try {
      text = await navigator.clipboard.readText();
    } catch {
      // Not allowed or not there: pasted by hand instead.
    }
    if (text && !("error" in readRawInput(text, draft)) && fill(text)) return;
    setOpen(true);
  }

  return (
    <div ref={rootRef} className={className} data-raw-input="">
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
            className={cx(
              fieldFrame,
              "block field-sizing-content max-h-80 min-h-24 resize-none rounded-lg px-3 py-2 font-mono text-xs leading-relaxed max-sm:text-base",
              error ? "border-danger focus:border-danger focus:ring-danger/12" : fieldTone,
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
                  <WarningIcon size={14} aria-hidden="true" />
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
          className={cx(pillButton, "[&>svg]:text-muted")}
          onClick={() => void pasteClipboard()}
        >
          <PasteIcon size={16} aria-hidden="true" />
          Lim inn rådata
        </button>
      )}
      {result && !open && (
        <div className="mt-2.5 flex flex-col gap-1 text-xs leading-normal" role="status">
          <p className="flex items-start gap-1.5 text-ink-soft [&>svg]:mt-0.5 [&>svg]:shrink-0">
            <CheckmarkIcon size={14} className="text-accent" aria-hidden="true" />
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
              <WarningIcon size={14} aria-hidden="true" />
              <span>{warning}</span>
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
