"use client";
import { AddIcon, CloseIcon, LinkIcon } from "./icons";
import { useState } from "react";
import type { Estimate } from "../lib/data";
import { cx } from "../lib/cn";
import { bareFill, bareText, httpsLink, storedDate, validDate } from "./project-edit";
import { BudgetInput } from "./project-fields";

/** A detail's field, as "Kilder og detaljer" has them. */
const fieldText = cx(bareText, "min-h-9 text-ui leading-5 max-md:text-base");
const field = cx(fieldText, bareFill);

const names = {
  budget: {
    add: "Tidligere anslag",
    value: "Tidligere budsjett",
    placeholder: "F.eks. 4,2 mrd.",
  },
  year: {
    add: "Tidligere ferdigår",
    value: "Tidligere ferdigår",
    placeholder: "Ferdigår",
  },
};

type Props =
  | {
      kind: "budget";
      estimates: Estimate<number>[] | undefined;
      onChange: (estimates: Estimate<number>[]) => void;
      showErrors?: boolean;
      className?: string;
    }
  | {
      kind: "year";
      estimates: Estimate<string>[] | undefined;
      onChange: (estimates: Estimate<string>[]) => void;
      showErrors?: boolean;
      className?: string;
    };

/**
 * Earlier figures a budget or completion year has been, entered by hand
 * since most drift predates Planfri: each an amount or a year, when it was
 * given (as typed, `2019` or `3.2019`) and the https page that says so.
 * Recorded changes join them in the project's history by themselves.
 */
export default function EstimateInput(props: Props) {
  const { kind, showErrors = true, className } = props;
  const estimates = (props.estimates ?? []) as Estimate<number | string>[];
  const [added, setAdded] = useState<number>();
  const set = (next: Estimate<number | string>[]) =>
    (props.onChange as (next: Estimate<number | string>[]) => void)(next);
  const change = (index: number, patch: Partial<Estimate<number | string>>) =>
    set(estimates.map((estimate, at) => (at === index ? { ...estimate, ...patch } : estimate)));
  const name = names[kind];
  return (
    <div className={cx("pb-1", className)} data-estimates={kind}>
      {estimates.length > 0 && (
        <ul className="divide-y divide-border border-t border-border" aria-label={name.add}>
          {estimates.map((estimate, index) => {
            const filled = Boolean(estimate.date.trim() || estimate.source.trim());
            const blank =
              typeof estimate.value === "number"
                ? Number.isNaN(estimate.value)
                : !estimate.value.trim();
            const valueInvalid =
              showErrors &&
              (kind === "year"
                ? Boolean(String(estimate.value).trim()) &&
                  !/^\d{4}$/.test(String(estimate.value).trim())
                : blank && filled);
            const dateInvalid =
              showErrors &&
              (Boolean(estimate.date.trim()) || !blank) &&
              !validDate(storedDate(estimate.date));
            const sourceInvalid =
              showErrors &&
              (Boolean(estimate.source.trim()) || !blank) &&
              !httpsLink(estimate.source.trim());
            return (
              <li key={index} className="py-1" data-estimate={index}>
                <div className="flex items-center gap-2">
                  {kind === "budget" ? (
                    <BudgetInput
                      className={cx(field, "flex-1")}
                      label={`${name.value} ${index + 1}`}
                      value={estimate.value as number}
                      invalid={valueInvalid}
                      onChange={(value) => change(index, { value: value ?? NaN })}
                    />
                  ) : (
                    <input
                      className={cx(field, "flex-1 tabular-nums")}
                      aria-label={`${name.value} ${index + 1}`}
                      aria-invalid={valueInvalid || undefined}
                      inputMode="numeric"
                      maxLength={4}
                      placeholder={name.placeholder}
                      autoFocus={added === index}
                      value={estimate.value as string}
                      onChange={(event) => change(index, { value: event.target.value })}
                    />
                  )}
                  <span className="text-ui text-muted" aria-hidden="true">
                    i
                  </span>
                  <input
                    className={cx(fieldText, "w-22 min-w-0 shrink-0 text-ink tabular-nums")}
                    aria-label={`Når ${kind === "budget" ? "beløpet" : "året"} ble oppgitt`}
                    aria-invalid={dateInvalid || undefined}
                    inputMode="decimal"
                    maxLength={7}
                    placeholder="År"
                    value={estimate.date}
                    onChange={(event) => change(index, { date: event.target.value })}
                  />
                  <button
                    type="button"
                    className={cx(
                      "relative -mr-1.5 grid size-8 shrink-0 place-items-center rounded-lg text-muted",
                      "hover:bg-ink/[0.05] hover:text-ink after:absolute after:-inset-1.5 pointer-coarse:size-9",
                    )}
                    aria-label={`Fjern ${name.value.toLowerCase()} ${index + 1}`}
                    data-tooltip="Fjern"
                    onClick={() => set(estimates.filter((_, at) => at !== index))}
                  >
                    <CloseIcon size={16} aria-hidden="true" />
                  </button>
                </div>
                <label className="flex items-center gap-2 text-muted">
                  <LinkIcon size={14} aria-hidden="true" className="shrink-0" />
                  <input
                    className={field}
                    aria-label={`Kilde for ${name.value.toLowerCase()} ${index + 1}`}
                    aria-invalid={sourceInvalid || undefined}
                    type="url"
                    inputMode="url"
                    maxLength={2000}
                    placeholder="Kilde: https://…"
                    value={estimate.source}
                    onChange={(event) => change(index, { source: event.target.value })}
                  />
                </label>
              </li>
            );
          })}
        </ul>
      )}
      <button
        type="button"
        className={cx(
          "relative -ml-1 inline-flex min-h-8 items-center gap-1 rounded-md px-1 text-ui text-muted hover:text-ink",
          "pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-1.5",
        )}
        data-add-estimate={kind}
        onClick={() => {
          setAdded(estimates.length);
          set([
            ...estimates,
            { value: kind === "budget" ? NaN : "", date: "", source: "" },
          ]);
        }}
      >
        <AddIcon size={14} aria-hidden="true" />
        {name.add}
      </button>
    </div>
  );
}
