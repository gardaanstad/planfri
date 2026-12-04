"use client";
import { useId, useState, type ReactNode } from "react";
import { ChevronDown, type LucideIcon } from "lucide-react";
import { cx } from "../lib/cn";

/**
 * A group of Forslag's one list (the queue, Ettersyn's two groups, what's
 * been handled): its head names it and counts its rows, and folds it. What
 * waits starts open; what can wait (missing facts, the history) folded.
 */
export default function ReviewSection({
  id,
  title,
  icon: Icon,
  tone = "text-muted",
  count,
  defaultOpen = true,
  children,
}: {
  id: string;
  title: string;
  icon: LucideIcon;
  /** The icon's colour. */
  tone?: string;
  count: number;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const bodyId = useId();
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section
      aria-labelledby={`${bodyId}-head`}
      className="mt-3 first:mt-0"
      data-review-section={id}
      data-open={open || undefined}
    >
      <h2 className="border-b border-border pb-1">
        <button
          type="button"
          id={`${bodyId}-head`}
          className="-mx-1.5 flex min-h-10 w-[calc(100%+12px)] items-center gap-2 rounded-lg px-1.5 text-left text-ui font-medium text-ink outline-offset-[-2px] hover:bg-ink/[0.05] dark:hover:bg-surface-muted/65"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen(!open)}
        >
          <Icon size={16} aria-hidden="true" className={cx("shrink-0", tone)} />
          {title}
          <span className="rounded-full bg-surface-muted px-1.75 py-px text-xs font-semibold text-muted tabular-nums">
            {count}
          </span>
          <ChevronDown
            size={16}
            aria-hidden="true"
            className={cx(
              "ml-auto shrink-0 text-muted transition-transform duration-280 ease-out-soft motion-reduce:transition-none",
              !open && "-rotate-90",
            )}
          />
        </button>
      </h2>
      {/* Folded, its rows leave the page: an approved suggestion is gone
          from view, not moved into a hidden group. */}
      <div id={bodyId}>{open && children}</div>
    </section>
  );
}
