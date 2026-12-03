"use client";

import {
  categoryLabels,
  categoryTree,
  type Category,
  normalizeCategories,
} from "../lib/data";
import { cx } from "../lib/cn";
import CategoryIcon from "./category-icon";
import ChoiceSelect, { choiceTriggerFrame } from "./choice-select";

/**
 * The category menu's options, from the tree: main categories, their
 * subcategories under them.
 */
export const categoryOptions = categoryTree.map((node) => ({
  value: node.name,
  label: node.name,
  icon: <CategoryIcon category={node.name} size={16} />,
  children: node.subcategories.map((sub) => ({ value: sub, label: sub })),
}));

/**
 * A project's categories: main categories, each narrowed to subcategories
 * that open underneath it once it's chosen.
 */
export default function CategoryPicker({
  value,
  onChange,
  className,
  triggerClassName = choiceTriggerFrame,
  invalid = false,
}: {
  value: Category[];
  onChange: (value: Category[]) => void;
  className?: string;
  /** The trigger's frame, fill, size and type (see `ChoiceSelect`). */
  triggerClassName?: string;
  /** Missing, once errors show: its words in danger. */
  invalid?: boolean;
}) {
  const labels = categoryLabels(value);
  return (
    <ChoiceSelect
      label="Kategori"
      multiple
      value={value}
      onChange={(next) => onChange(normalizeCategories(next))}
      options={categoryOptions}
      triggerLabel={labels.join(", ") || "Velg kategori"}
      className={cx(
        // Field labels around it are bold; the menu reads like the filter's.
        "w-full shrink-0 font-normal",
        // The labels say it all; no count badge.
        "[&_[data-slot=choice-trigger]>span:nth-of-type(2)]:hidden",
        className,
      )}
      triggerClassName={cx(
        "font-normal",
        invalid ? "text-danger/70" : labels.length ? "text-ink" : "text-muted",
        triggerClassName,
      )}
    />
  );
}
