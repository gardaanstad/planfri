import type { ReactNode } from "react";

const shortFirst = /((?<![\p{L}\p{N}])(?:\p{L}|\p{Lu}{2})-\p{L})/u;

/**
 * Text that doesn't break after a letter or two and their hyphen:
 * "T-banen", "e-post" and "IP-adresse" stay in one piece, where the browser
 * would leave "T-" at a line's end. The text itself is as written, to copy and search.
 */
export function joined(text: string): ReactNode {
  const parts = text.split(shortFirst);
  if (parts.length === 1) return text;
  return parts.map((part, index) =>
    index % 2 ? (
      <span key={index} className="whitespace-nowrap">
        {part}
      </span>
    ) : (
      part
    ),
  );
}
