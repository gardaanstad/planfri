/**
 * Reading what's laid under a map drawing (trace-store.ts): a picture as it
 * is, or a PDF's page drawn as one, with the texts on it, which may say
 * where it lies. PDF.js, and what it needs for scans and for fonts a file
 * doesn't bring, is asked for with the first PDF; nothing leaves the browser.
 */
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { Label } from "../lib/georef";
import type { TraceSize } from "../lib/map-drawing/tracing";

/** The most pixels one's drawn with (a phone's canvas holds no more than 16 million), its longest side, and how fine a PDF's page is drawn. */
const coarse = () => window.matchMedia("(pointer: coarse)").matches;
const mostPixels = () => (coarse() ? 7e6 : 12e6);
const longest = 8000;
const finest = 200 / 72;
/** How large to draw one so that it holds within those. */
const within = (width: number, height: number, most: number) => Math.min(most, longest / Math.max(width, height), Math.sqrt(mostPixels() / (width * height)));

const pictureOf = (canvas: HTMLCanvasElement, type: "image/png" | "image/jpeg") => new Promise<Blob>((done, fail) => canvas.toBlob((blob) => (blob ? done(blob) : fail(new Error("No picture"))), type, 0.92));

/** Whether a file is a PDF, by its first bytes: its type is what its name says. */
export const isPdf = async (file: Blob) => (await file.slice(0, 1024).text()).includes("%PDF-");

/** A picture the browser can show, no larger than it needs to be. */
export async function readPicture(file: Blob): Promise<{ picture: Blob; size: TraceSize }> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const by = within(bitmap.width, bitmap.height, 1);
  const size = { width: Math.round(bitmap.width * by), height: Math.round(bitmap.height * by) };
  if (by === 1) {
    bitmap.close();
    return { picture: file, size };
  }
  const canvas = Object.assign(document.createElement("canvas"), size);
  const context = canvas.getContext("2d")!;
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, 0, 0, size.width, size.height);
  bitmap.close();
  return { picture: await pictureOf(canvas, file.type === "image/png" ? "image/png" : "image/jpeg"), size };
}

/** What PDF.js asks for by name, each a file of its own. */
const files: Record<string, string> = Object.fromEntries(
  Object.entries({
    ...import.meta.glob<string>("../../node_modules/pdfjs-dist/wasm/{jbig2,openjpeg,qcms_bg}.wasm", { query: "?url", import: "default", eager: true }),
    ...import.meta.glob<string>("../../node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}", { query: "?url", import: "default", eager: true }),
  }).map(([path, url]) => [path.split("/").at(-1)!, url]),
);
class OwnFiles {
  async fetch({ filename }: { filename: string }) {
    const url = files[filename];
    const response = url ? await fetch(url) : undefined;
    if (!response?.ok) throw new Error(`No ${filename}`);
    return new Uint8Array(await response.arrayBuffer());
  }
}
async function code() {
  // Never on the server, whose build leaves it out.
  if (import.meta.env.SSR) throw new Error("PDFs are read in the browser");
  const [pdfjs, worker] = await Promise.all([import("pdfjs-dist/legacy/build/pdf.mjs"), import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url")]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  return pdfjs;
}

/** A PDF open to choose a page of. */
export type OpenedPdf = {
  name: string;
  file: Blob;
  count: number;
  /** A page small, `wide` pixels across. */
  small: (page: number, wide: number) => Promise<HTMLCanvasElement>;
  /** A page to lay under a drawing, and the texts on it, where they stand in its pixels. */
  page: (page: number) => Promise<{ picture: Blob; size: TraceSize; labels: Label[] }>;
};
export async function openPdf(file: File): Promise<OpenedPdf> {
  const pdfjs = await code();
  const document_: PDFDocumentProxy = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), BinaryDataFactory: OwnFiles, useWorkerFetch: false }).promise;
  const drawn = async (number: number, scaleFor: (width: number, height: number) => number) => {
    const page = await document_.getPage(number);
    const { width, height } = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: scaleFor(width, height) });
    const canvas = Object.assign(document.createElement("canvas"), { width: Math.round(viewport.width), height: Math.round(viewport.height) });
    await page.render({ canvas, viewport, background: "#fff" }).promise;
    return { page, viewport, canvas };
  };
  return {
    name: file.name,
    file,
    count: document_.numPages,
    small: async (number, wide) => (await drawn(number, (width) => wide / width)).canvas,
    async page(number) {
      const { page, viewport, canvas } = await drawn(number, (width, height) => within(width, height, finest));
      const { items } = await page.getTextContent();
      const labels = items.flatMap((item): Label[] => {
        if (!("str" in item) || !item.str.trim()) return [];
        // From where it stands, along the way it's read and up from its line.
        const [a, b, c, d, x, y] = pdfjs.Util.transform(viewport.transform, item.transform) as number[];
        const [along, up] = [Math.hypot(a, b) || 1, Math.hypot(c, d) || 1];
        const [wide, tall] = [item.width * viewport.scale, item.height * viewport.scale];
        const [ex, ey, ux, uy] = [(a / along) * wide, (b / along) * wide, (c / up) * tall, (d / up) * tall];
        const [xs, ys] = [[x, x + ex, x + ux, x + ex + ux], [y, y + ey, y + uy, y + ey + uy]];
        const [left, top] = [Math.min(...xs), Math.min(...ys)];
        return [{ text: item.str, x: left, y: top, w: Math.max(...xs) - left, h: Math.max(...ys) - top }];
      });
      // A PNG is made in a quarter of the time a WebP takes, and keeps a drawing's lines.
      const picture = await pictureOf(canvas, "image/png");
      const size = { width: canvas.width, height: canvas.height };
      // Its memory's given back at once, not when it's next tidied up.
      canvas.width = canvas.height = 0;
      return { picture, size, labels };
    },
  };
}
