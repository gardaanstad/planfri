import { sourceHost } from "../lib/drift";
import { sourceMark } from "../lib/ui";

/** A fact's source as a footnote's mark: its number, opening the source. */
export default function SourceMark({ href, n, fact }: { href: string; n: number; fact: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={sourceMark}
      aria-label={`Kilde for ${fact.toLocaleLowerCase("nb")}: ${sourceHost(href)}`}
      data-tooltip={`Kilde: ${sourceHost(href)}`}
      data-source-mark={fact}
    >
      {n}
    </a>
  );
}
