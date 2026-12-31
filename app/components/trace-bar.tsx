/**
 * What "Underlag" holds in the bar over the map (element-bar.tsx): a plan's
 * drawing chosen, dropped or pasted, a PDF's page picked by its picture, and
 * once it lies there, how it's pinned, how strongly it shows, and the way to
 * another page, another file or none. Pinning is done on the map
 * (trace-layer.ts).
 */
import { type CSSProperties, type ReactNode, useEffect, useEffectEvent, useId, useRef } from "react";
import { Eye, EyeOff, FileUp, Files, LoaderCircle, Trash2, X } from "lucide-react";
import { cx } from "../lib/cn";
import { type DrawingEdited, drawnMapShows } from "../lib/map-drawing/editing";
import { cornersOf } from "../lib/map-drawing/tracing";
import { showOnDrawing } from "../lib/street-view";
import { button, secondaryTone, smallTool, smallToolDanger, stampSwatch, stampTile } from "../lib/ui";
import styles from "./slider.module.css";
import { ChipScroller } from "./status-key";
import type { OpenedPdf } from "./trace-file";
import { metres } from "./trace-layer";
import { type Trace, changeTrace, closeTracePages, hasTracePages, openTracePages, removeTrace, takeTraceFile, takeTracePage, traceState, useTrace } from "./trace-store";

/** How much of the map one's laid across, and how small a page is drawn to be chosen, in pixels. */
const [across, thumbnail] = [1.7, 152];
const readable = "application/pdf,image/png,image/jpeg,image/webp,image/avif,image/gif";

export function TraceBar({ edited: { projectId, line } }: { edited: DrawingEdited }) {
  const { trace, opening, failed, pages } = useTrace(projectId);
  const input = useRef<HTMLInputElement>(null);
  const spot = () => {
    const seen = drawnMapShows();
    const near = line[Math.floor(line.length / 2)] ?? seen?.at;
    return seen && near && { middle: seen.at, wide: seen.reach * across, near };
  };
  /** Laid by its own coordinates it may be out of sight: the map comes to it. */
  const taken = () => {
    const { trace } = traceState(projectId);
    if (trace?.byGrid) showOnDrawing({ projectId, id: "underlag", places: cornersOf(trace.laid, trace.size), how: "bring" });
  };
  const take = (file: File | undefined) => {
    const at = spot();
    if (file && at) void takeTraceFile(projectId, file, at).then(taken);
  };
  const takePage = (pdf: OpenedPdf, page: number) => {
    const at = spot();
    if (at) void takeTracePage(projectId, pdf, page, at).then(taken);
  };
  // A picture of a plan pasted, before the form's photos would take it, or a file dropped anywhere on the page.
  const given = useEffectEvent((event: Event, data: DataTransfer | null) => {
    const file = [...(data?.files ?? [])].find(({ type }) => type.startsWith("image/") || type === "application/pdf");
    if (!file || event.defaultPrevented) return;
    event.preventDefault();
    take(file);
  });
  useEffect(() => {
    const gone = new AbortController();
    const on = { capture: true, signal: gone.signal };
    window.addEventListener("paste", (event) => given(event, event.clipboardData), on);
    window.addEventListener("drop", (event) => given(event, event.dataTransfer), on);
    window.addEventListener("dragover", (event) => event.dataTransfer?.types.includes("Files") && event.preventDefault(), on);
    return () => gone.abort();
  }, []);

  const chooser = (
    <input
      ref={input}
      type="file"
      accept={readable}
      className="sr-only"
      tabIndex={-1}
      aria-label="Plantegning"
      onChange={(event) => {
        take(event.target.files?.[0]);
        event.target.value = "";
      }}
      data-trace-file
    />
  );
  const row = (content: ReactNode) => (
    <div className="flex min-h-11 max-w-full flex-wrap items-center gap-x-3 gap-y-1 px-2 text-xs text-muted" data-trace-bar>
      {chooser}
      {content}
    </div>
  );
  if (opening)
    return row(
      <p className="flex min-w-0 items-center gap-2" role="status">
        <LoaderCircle size={16} className="shrink-0 animate-spin" aria-hidden="true" />
        <span className="truncate">Åpner {opening} …</span>
      </p>,
    );
  if (pages) return <Pages key={pages.name} pdf={pages} shown={trace?.page?.is} onTake={(page) => takePage(pages, page)} onLeave={() => closeTracePages(projectId)} />;
  const choose = (
    <button type="button" className={button(secondaryTone, "min-h-8 rounded-lg px-3 text-xs pointer-coarse:min-h-10")} onClick={() => input.current?.click()} data-trace-choose>
      <FileUp size={16} aria-hidden="true" />
      Velg PDF eller bilde
    </button>
  );
  if (!trace)
    return row(
      <>
        {choose}
        {failed ? (
          <p className="text-danger" role="status">
            {failed}
          </p>
        ) : (
          <p>
            <span className="pointer-coarse:hidden">eller slipp det her, eller lim inn et skjermbilde. Det</span>
            <span className="hidden pointer-coarse:inline">Det</span> blir bare i denne nettleseren
          </p>
        )}
      </>,
    );
  return row(
    <>
      <p className="min-w-0 flex-1 basis-40 truncate" role="status" data-trace-lies>
        <span className="font-medium text-ink">{trace.name}</span>
        {" · "}
        {failed ? <span className="text-danger">{failed}</span> : lies(trace)}
      </p>
      <Strength value={trace.strength} onChange={(strength) => changeTrace(projectId, { strength })} />
      <span className="ml-auto flex items-center gap-0.5">
        {trace.page && hasTracePages(projectId) && (
          <button type="button" className={smallTool} onClick={() => void openTracePages(projectId)} aria-label="Velg en annen side" data-tooltip={`Side ${trace.page.is} av ${trace.page.of} · Velg en annen`}>
            <Files size={16} aria-hidden="true" />
          </button>
        )}
        <button type="button" className={smallTool} onClick={() => input.current?.click()} aria-label="Bytt fil" data-tooltip="Bytt fil">
          <FileUp size={16} aria-hidden="true" />
        </button>
        <button type="button" className={smallToolDanger} onClick={() => removeTrace(projectId)} aria-label="Fjern underlaget" data-tooltip="Fjern underlaget">
          <Trash2 size={16} aria-hidden="true" />
        </button>
      </span>
    </>,
  );
}

/** How it's put where it is: "lagt etter koordinatene i planen", "festet i 3 punkter, bommer med 1,2 m". */
function lies({ pins, off, byGrid }: Trace) {
  if (!pins.length) return byGrid ? "lagt etter koordinatene som står på den" : "ikke festet til kartet ennå";
  const most = Math.max(...off);
  return `festet i ${pins.length} ${pins.length === 1 ? "punkt" : "punkter"}${pins.length > 2 ? `, ${most < 0.5 ? "og stemmer" : `bommer med ${metres(most)}`}` : ""}`;
}

function Strength({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  const id = useId();
  return (
    <span className="flex items-center gap-2 max-md:order-last max-md:basis-full">
      <label htmlFor={id}>Styrke</label>
      <span className="w-24 max-md:flex-1">
        <input id={id} type="range" min={0.15} max={1} step={0.05} value={value} className={styles.range} style={{ "--fill": `${((value - 0.15) / 0.85) * 100}%` } as CSSProperties} aria-valuetext={`${Math.round(value * 100)} %`} onChange={(event) => onChange(Number(event.target.value))} />
      </span>
    </span>
  );
}

/** A PDF's pages by their pictures, each drawn as it comes into sight. */
function Pages({ pdf, shown, onTake, onLeave }: { pdf: OpenedPdf; shown?: number; onTake: (page: number) => void; onLeave: () => void }) {
  return (
    <div className="flex max-w-full items-start gap-1" data-trace-pages>
      <div className="min-w-0 flex-1" role="group" aria-label="Side å legge under">
        <ChipScroller label="Sider" bleed="px-1 py-0.5">
          {Array.from({ length: pdf.count }, (_, i) => (
            <Page key={i} pdf={pdf} number={i + 1} current={shown === i + 1} onTake={() => onTake(i + 1)} />
          ))}
        </ChipScroller>
      </div>
      <button type="button" className={cx(smallTool, "mt-1.5")} onClick={onLeave} aria-label="Avbryt" data-tooltip="Avbryt">
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
}
function Page({ pdf, number, current, onTake }: { pdf: OpenedPdf; number: number; current: boolean; onTake: () => void }) {
  const holder = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const at = holder.current;
    if (!at) return;
    const seen = new IntersectionObserver(
      ([{ isIntersecting }]) => {
        if (!isIntersecting) return;
        seen.disconnect();
        pdf.small(number, thumbnail).then(
          (canvas) => {
            canvas.className = "max-h-full max-w-full";
            at.replaceChildren(canvas);
          },
          () => {},
        );
      },
      { rootMargin: "0px 160px" },
    );
    seen.observe(at);
    return () => seen.disconnect();
  }, [pdf, number]);
  return (
    <button type="button" className={stampTile} aria-current={current || undefined} onClick={onTake} aria-label={`Side ${number}`}>
      <span ref={holder} className={cx(stampSwatch, "bg-white p-px")} />
      <span className={cx("tabular-nums", current && "font-semibold text-ink")}>{number}</span>
    </button>
  );
}

/** Beside the drawing's steps, once there is one: hidden for a look at the map, and back. */
export function TraceShown({ projectId, className }: { projectId: string; className: string }) {
  const { trace } = useTrace(projectId);
  if (!trace) return null;
  const name = trace.hidden ? "Vis underlaget" : "Skjul underlaget";
  return (
    <button type="button" className={className} onClick={() => changeTrace(projectId, { hidden: trace.hidden ? undefined : true })} aria-label={name} data-tooltip={name} data-trace-shown={!trace.hidden}>
      {trace.hidden ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
    </button>
  );
}
