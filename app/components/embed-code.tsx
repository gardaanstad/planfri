"use client";
import { useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import type { Project } from "../lib/data";
import { cn } from "../lib/cn";
import { primaryButton, textLink } from "../lib/ui";
import { BottomSheet } from "./action-sheet";
import Dialog from "./dialog";

const sizes = [
  { id: "small", label: "Liten", width: "360", height: "360" },
  { id: "medium", label: "Middels", width: "100%", height: "420" },
  { id: "large", label: "Stor", width: "100%", height: "560" },
] as const;
type Size = (typeof sizes)[number]["id"];

/** The iframe that shows a project's card on another site. */
export function embedCode(origin: string, projectId: string, size: Size = "medium") {
  const { width, height } = sizes.find((choice) => choice.id === size)!;
  const src = new URL(`/embed/prosjekt/${encodeURIComponent(projectId)}`, origin).href;
  return `<iframe src="${src}" width="${width}" height="${height}" style="border:0" loading="lazy" title="Planfri"></iframe>`;
}

function Body({ project }: { project: Project }) {
  const [size, setSize] = useState<Size>("medium");
  const [copied, setCopied] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const code = embedCode(origin, project.id, size);
  const src = code.match(/src="([^"]+)"/)![1];
  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      // Without clipboard access, the code is selected to copy by hand.
      field.current?.select();
      return;
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }
  return (
    <>
      <div className="mt-4 flex gap-1" role="group" aria-label="Størrelse">
        {sizes.map((choice) => (
          <button
            key={choice.id}
            type="button"
            aria-pressed={size === choice.id}
            className={cn(
              "h-9 rounded-lg px-3 text-ui text-muted pointer-coarse:h-11",
              "hover:bg-ink/[0.05] hover:text-ink",
              "aria-pressed:bg-ink/[0.08] aria-pressed:font-medium aria-pressed:text-ink",
            )}
            onClick={() => {
              setSize(choice.id);
              setCopied(false);
            }}
          >
            {choice.label}
          </button>
        ))}
      </div>
      <textarea
        ref={field}
        readOnly
        value={code}
        rows={4}
        aria-label="Kode å bygge inn"
        data-embed-code=""
        className="mt-2 block w-full resize-none rounded-lg border border-border bg-surface-muted px-3 py-2 font-mono text-xs leading-5 text-ink outline-none focus:ring-2 focus:ring-accent/35"
        onFocus={(event) => event.currentTarget.select()}
      />
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <a href={src} target="_blank" rel="noopener" className={cn(textLink, "text-ui")}>
          Forhåndsvis
        </a>
        <button
          type="button"
          className={cn(primaryButton, "inline-flex items-center gap-2")}
          onClick={() => void copy()}
          data-embed-copy=""
        >
          {copied ? <Check size={16} /> : <Copy size={16} />}
          {copied ? "Kode kopiert" : "Kopier kode"}
        </button>
      </div>
    </>
  );
}

const intro =
  "Lim inn koden på en nettside for å vise prosjektet med kart, status og tidslinje. Kortet oppdateres når prosjektet gjør det.";

/**
 * "Bygg inn": the iframe code for a project's card, with a size and a
 * copy button. A dialog on desktop, a drawer on phones.
 */
export default function EmbedCode({
  project,
  mobile,
  onClose,
}: {
  project: Project;
  mobile: boolean;
  onClose: () => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  if (mobile)
    return (
      <BottomSheet label="Bygg inn" title="Bygg inn" scroller={scroller} onClose={onClose}>
        <div ref={scroller} className="px-3 pt-1 pb-2" data-embed-dialog="">
          <p className="text-sm text-muted">{intro}</p>
          <Body project={project} />
        </div>
      </BottomSheet>
    );
  return (
    <Dialog title="Bygg inn" onClose={onClose}>
      <div className="p-5" data-embed-dialog="">
        <h2 className="pr-10 text-title">Bygg inn</h2>
        <p className="mt-1.5 text-ui text-muted">{intro}</p>
        <Body project={project} />
      </div>
    </Dialog>
  );
}
