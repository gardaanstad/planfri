"use client";
import { X } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { cx } from "../lib/cn";
import { cleanPlanName, planSlug, plansOf } from "../lib/plans";
import { useCommunity } from "./community-provider";
import { factInput } from "./project-edit";
import { tag, tagRemove } from "../lib/ui";

/**
 * The plans that fund or start a project, by name: each a chip that
 * removes it, then a field that adds one on Enter or a comma, offering the
 * plans other projects name so the same plan is written the same way.
 */
export default function PlansInput({
  value,
  onChange,
}: {
  value: string[];
  onChange: (plans: string[]) => void;
}) {
  const { projects } = useCommunity();
  const [text, setText] = useState("");
  const listId = useId();
  const known = useMemo(() => plansOf(projects).map((plan) => plan.name), [projects]);
  const add = (name: string) => {
    const cleaned = cleanPlanName(name);
    if (cleaned.length < 2) return;
    if (!value.some((plan) => planSlug(plan) === planSlug(cleaned))) onChange([...value, cleaned]);
    setText("");
  };
  return (
    <div className="flex min-h-11 flex-wrap items-center gap-1.5 py-1" data-plans-input="">
      {value.map((plan) => (
        <span
          key={plan}
          className={tag}
          data-plan-chip={plan}
        >
          <span className="truncate">{plan}</span>
          <button
            type="button"
            className={tagRemove}
            aria-label={`Fjern ${plan}`}
            onClick={() => onChange(value.filter((item) => item !== plan))}
          >
            <X size={12} aria-hidden="true" />
          </button>
        </span>
      ))}
      <input
        className={cx(factInput, "min-w-40 flex-1")}
        aria-label="Legg til plan"
        placeholder={value.length ? "Legg til" : "F.eks. NTP 2025–2036"}
        maxLength={120}
        list={listId}
        autoComplete="off"
        value={text}
        onChange={(event) => {
          const typed = event.target.value;
          // Picked from the list: added at once.
          if (known.includes(typed)) add(typed);
          else setText(typed);
        }}
        onKeyDown={(event) => {
          if ((event.key === "Enter" || event.key === ",") && text.trim()) {
            event.preventDefault();
            add(text);
          } else if (event.key === "Backspace" && !text && value.length) {
            onChange(value.slice(0, -1));
          }
        }}
        onBlur={() => text.trim() && add(text)}
      />
      <datalist id={listId}>
        {known
          .filter((name) => !value.some((plan) => planSlug(plan) === planSlug(name)))
          .map((name) => (
            <option key={name} value={name} />
          ))}
      </datalist>
    </div>
  );
}
