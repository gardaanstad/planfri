"use client";
/**
 * The plan's drawing laid under each project's map drawing to be traced
 * (lib/map-drawing/tracing.ts): shared by the map that shows it
 * (trace-layer.ts) and the bar that says how (trace-bar.tsx). It's the
 * browser's alone: no part of the project, never sent, and kept in
 * IndexedDB so that it's there after a reload, for as long as the drawing's
 * likely to be worked on. Where that can't be used, it lasts as long as the
 * page.
 */
import { useSyncExternalStore } from "react";
import type { Point } from "../lib/data";
import { type TraceLaid, type TracePin, type TraceSize, laidAt, laidBy, laidByGrid } from "../lib/map-drawing/tracing";
import type { OpenedPdf } from "./trace-file";

export type Trace = {
  /** The file's. */
  name: string;
  size: TraceSize;
  /** The picture, for as long as the page is open. */
  url: string;
  laid: TraceLaid;
  pins: TracePin[];
  /** How far off each pin is, in metres. */
  off: number[];
  /** Laid by the coordinates printed on it. */
  byGrid?: true;
  /** From 0.15 to 1. */
  strength: number;
  hidden?: true;
  /** Of a PDF with several, which page it is. */
  page?: { is: number; of: number };
};
/** `opening`: the file being read; `pages`: a PDF's, for one to be chosen. */
export type TraceState = { trace?: Trace; opening?: string; failed?: string; pages?: OpenedPdf };
/** Where one's put: in the middle of what the map shows, no more than `wide` metres either way, or by its own coordinates `near` the project. */
export type TraceSpot = { middle: Point; wide: number; near: Point };

const none: TraceState = {};
const states = new Map<string, TraceState>();
const listeners = new Set<() => void>();
export const traceState = (projectId: string) => states.get(projectId) ?? none;
export function onTrace(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
export const useTrace = (projectId: string) =>
  useSyncExternalStore(
    onTrace,
    () => traceState(projectId),
    () => none,
  );
function set(projectId: string, state: TraceState) {
  const was = states.get(projectId)?.trace?.url;
  if (was && was !== state.trace?.url) URL.revokeObjectURL(was);
  states.set(projectId, state);
  for (const listener of listeners) listener();
}

// -------------------------------------------------------------- what's kept
/** One as it's kept: its picture, and the PDF where another page of it may be wanted. */
type Kept = Omit<Trace, "url"> & { url?: undefined; projectId: string; picture: Blob; file?: Blob; at: number };
/** How long one's kept after it was last changed, and the largest PDF kept beside its page. */
const [keptFor, largest] = [60 * 24 * 60 * 60_000, 80e6];
const pictures = new Map<string, Pick<Kept, "picture" | "file">>();

const asked = <T,>(request: IDBRequest<T>) =>
  new Promise<T>((done, fail) => {
    request.onsuccess = () => done(request.result);
    request.onerror = () => fail(request.error);
  });
async function shelf(mode: IDBTransactionMode) {
  const opening = indexedDB.open("planfri-underlag", 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore("underlag", { keyPath: "projectId" });
  const db = await asked(opening);
  const transaction = db.transaction("underlag", mode);
  transaction.oncomplete = transaction.onabort = () => db.close();
  return transaction.objectStore("underlag");
}
const traceOf = ({ name, size, laid, pins, off, byGrid, strength, hidden, page }: Kept): Omit<Trace, "url"> => ({ name, size, laid, pins, off, byGrid, strength, hidden, page });
const waiting = new Map<string, ReturnType<typeof setTimeout>>();
/** Kept once it's been still a moment: a pin pulled changes it with every frame. */
function keep(projectId: string) {
  clearTimeout(waiting.get(projectId));
  waiting.set(
    projectId,
    setTimeout(() => {
      const [{ trace }, own] = [traceState(projectId), pictures.get(projectId)];
      if (!trace || !own) return;
      // Its address is this page's.
      shelf("readwrite")
        .then((store) => asked(store.put({ ...trace, url: undefined, ...own, projectId, at: Date.now() } satisfies Kept)))
        .catch(() => {});
    }, 600),
  );
}
const fetched = new Set<string>();
/** Brings back the one kept for a project, once. */
export async function recallTrace(projectId: string) {
  if (fetched.has(projectId)) return;
  fetched.add(projectId);
  try {
    const store = await shelf("readwrite");
    const all = (await asked(store.getAll())) as Kept[];
    for (const { projectId, at } of all) if (Date.now() - at > keptFor) store.delete(projectId);
    const kept = all.find((one) => one.projectId === projectId);
    if (!kept || traceState(projectId) !== none) return;
    const { picture, file } = kept;
    pictures.set(projectId, { picture, file });
    set(projectId, { trace: { ...traceOf(kept), url: URL.createObjectURL(picture) } });
  } catch {
    // A private window: nothing's kept.
  }
}

// ------------------------------------------------------------ what's done
/** What's asked last goes: a file chosen while another's still read. */
const turns = new Map<string, number>();
const turn = (projectId: string) => {
  const mine = (turns.get(projectId) ?? 0) + 1;
  turns.set(projectId, mine);
  return () => turns.get(projectId) === mine;
};
const reader = () => import("./trace-file");
const unread = "Fikk ikke åpnet filen. Den må være en PDF eller et bilde (PNG, JPG eller WebP)";

/** In the middle of what's seen, all of it. */
const inSight = (size: TraceSize, { middle, wide }: TraceSpot) => laidAt(size, middle, wide * Math.min(1, size.width / size.height));

/** Lays a file under the drawing: a picture or a PDF's only page at once, else its pages are there to choose from. */
export async function takeTraceFile(projectId: string, file: File, spot: TraceSpot) {
  const mine = turn(projectId);
  const before = traceState(projectId).trace;
  set(projectId, { trace: before, opening: file.name });
  try {
    const { openPdf, isPdf, readPicture } = await reader();
    if (await isPdf(file)) {
      const pdf = await openPdf(file);
      if (!mine()) return;
      if (pdf.count > 1) return set(projectId, { trace: before, pages: pdf });
      return await takeTracePage(projectId, pdf, 1, spot);
    }
    const { picture, size } = await readPicture(file);
    if (mine()) lay(projectId, { picture }, { name: file.name, size, laid: inSight(size, spot) });
  } catch {
    if (mine()) set(projectId, { trace: before, failed: unread });
  }
}
/** Lays one of a PDF's pages there: by the coordinates printed on it, where there are any. */
export async function takeTracePage(projectId: string, pdf: OpenedPdf, page: number, spot: TraceSpot) {
  const mine = turn(projectId);
  const before = traceState(projectId).trace;
  set(projectId, { trace: before, opening: pdf.count > 1 ? `side ${page}` : pdf.name });
  try {
    const { picture, size, labels } = await pdf.page(page);
    if (!mine()) return;
    const grid = laidByGrid(labels, size, spot.near);
    const file = pdf.count > 1 && pdf.file.size < largest ? pdf.file : undefined;
    lay(projectId, { picture, file }, { name: pdf.name, size, laid: grid ?? inSight(size, spot), ...(grid && { byGrid: true }), ...(pdf.count > 1 && { page: { is: page, of: pdf.count } }) });
  } catch {
    if (mine()) set(projectId, { trace: before, failed: unread });
  }
}
function lay(projectId: string, own: Pick<Kept, "picture" | "file">, trace: Pick<Trace, "name" | "size" | "laid" | "byGrid" | "page">) {
  pictures.set(projectId, own);
  set(projectId, { trace: { pins: [], off: [], strength: traceState(projectId).trace?.strength ?? 0.8, ...trace, url: URL.createObjectURL(own.picture) } });
  keep(projectId);
}
/** Whether the PDF its page is from is kept, for another to be chosen. */
export const hasTracePages = (projectId: string) => Boolean(pictures.get(projectId)?.file);
export async function openTracePages(projectId: string) {
  const { trace } = traceState(projectId);
  const file = pictures.get(projectId)?.file;
  if (!trace || !file) return;
  const mine = turn(projectId);
  set(projectId, { trace, opening: trace.name });
  try {
    const { openPdf } = await reader();
    const pages = await openPdf(new File([file], trace.name));
    if (mine()) set(projectId, { trace, pages });
  } catch {
    if (mine()) set(projectId, { trace, failed: unread });
  }
}
/** Leaves a PDF's pages with none chosen. */
export const closeTracePages = (projectId: string) => set(projectId, { trace: traceState(projectId).trace });

export function changeTrace(projectId: string, patch: Partial<Pick<Trace, "strength" | "hidden">>) {
  const state = traceState(projectId);
  if (!state.trace) return;
  set(projectId, { ...state, trace: { ...state.trace, ...patch } });
  keep(projectId);
}
/** Pins it anew: laid by those there now, from how it lay. */
export function pinTrace(projectId: string, pins: TracePin[]) {
  const state = traceState(projectId);
  if (!state.trace) return;
  set(projectId, { ...state, trace: { ...state.trace, pins, ...laidBy(state.trace.laid, state.trace.size, pins) } });
  keep(projectId);
}
export function removeTrace(projectId: string) {
  turn(projectId);
  clearTimeout(waiting.get(projectId));
  pictures.delete(projectId);
  set(projectId, none);
  shelf("readwrite")
    .then((store) => asked(store.delete(projectId)))
    .catch(() => {});
}
