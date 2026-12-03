"use client";
import { useLayoutEffect, useRef, useState } from "react";
import { CheckmarkIcon, CopyIcon } from "./icons";
import type { ListProject } from "../lib/data";
import { cx } from "../lib/cn";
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

// The page the preview lays the card into is this wide, then scaled to fit.
const pageWidth = 600;

/**
 * The card as a reader would meet it: in an article on a news site, drawn
 * small, the card live at the size chosen between lines standing in for
 * the text around it. Only to look at; "Forhåndsvis" opens the card itself.
 */
function ArticlePreview({ src, size, title }: { src: string; size: Size; title: string }) {
  const { width, height } = sizes.find((choice) => choice.id === size)!;
  const frame = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  useLayoutEffect(() => {
    const element = frame.current;
    if (!element) return;
    const measure = () => setScale(element.clientWidth / pageWidth);
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, []);
  const line = (width: string) => (
    <span className="block h-2.5 rounded-none bg-ink/[0.07]" style={{ width }} />
  );
  const page = useRef<HTMLDivElement>(null);
  const [pageHeight, setPageHeight] = useState(0);
  useLayoutEffect(() => {
    const element = page.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setPageHeight(element.offsetHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return (
    <figure className="mt-5" data-embed-preview="">
      <figcaption className="mb-1.5 text-xs font-medium text-muted">
        Slik ser det ut i en artikkel
      </figcaption>
      <div
        ref={frame}
        className="relative overflow-hidden rounded-xl border border-ink bg-surface"
        style={{ height: pageHeight * scale || undefined }}
        aria-hidden="true"
      >
        <div
          ref={page}
          inert
          className="pointer-events-none absolute top-0 left-0 origin-top-left bg-white px-10 pt-6 pb-8 text-[#1c2420]"
          style={{ width: pageWidth, transform: `scale(${scale})` }}
        >
          <div className="flex items-center justify-between border-b border-black/10 pb-3">
            <span className="font-serif text-lg font-bold tracking-tight">Lokalavisa</span>
            <span className="flex gap-3">
              {line("44px")}
              {line("36px")}
              {line("52px")}
            </span>
          </div>
          <p className="mt-5 font-serif text-[28px] leading-tight font-bold">
            Dette skjer med {title}
          </p>
          <div className="mt-4 space-y-2.5">
            {line("100%")}
            {line("96%")}
            {line("62%")}
          </div>
          <iframe
            src={src}
            width={width}
            height={height}
            loading="lazy"
            title="Planfri"
            tabIndex={-1}
            className="mt-5 block border-0"
          />
          <div className="mt-5 space-y-2.5">
            {line("100%")}
            {line("91%")}
            {line("97%")}
            {line("40%")}
          </div>
        </div>
      </div>
    </figure>
  );
}

function Body({ project }: { project: ListProject }) {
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
            className={cx(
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
        <a href={src} target="_blank" rel="noopener" className={cx(textLink, "text-ui")}>
          Forhåndsvis
        </a>
        <button
          type="button"
          className={cx(primaryButton, "inline-flex items-center gap-2")}
          onClick={() => void copy()}
          data-embed-copy=""
        >
          {copied ? <CheckmarkIcon size={16} /> : <CopyIcon size={16} />}
          {copied ? "Kode kopiert" : "Kopier kode"}
        </button>
      </div>
      <ArticlePreview src={src} size={size} title={project.title} />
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
  project: ListProject;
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
    <Dialog title="Bygg inn" onClose={onClose} className="w-[560px]">
      <div className="p-5" data-embed-dialog="">
        <h2 className="pr-10 text-title">Bygg inn</h2>
        <p className="mt-1.5 text-ui text-muted">{intro}</p>
        <Body project={project} />
      </div>
    </Dialog>
  );
}
