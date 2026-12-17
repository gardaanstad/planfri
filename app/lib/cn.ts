import { clsx } from "clsx";

/**
 * Joins class names, dropping falsy ones. It doesn't merge them: Tailwind
 * orders its rules by property, not by the order of the classes, so two
 * classes that set the same property (`text-muted`, `text-ink`) don't
 * override one another. Pick one per case (`active ? "text-ink" :
 * "text-muted"`), or build on a shared class's parts (see docs/design/README.md).
 */
export const cx = clsx;
