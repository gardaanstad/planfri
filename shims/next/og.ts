/**
 * `next/og`'s ImageResponse without Next.js: the element drawn by Satori
 * (as next/og does) and rasterised to PNG by resvg, natively, off the
 * main thread (a picture takes resvg about 200 ms).
 */
import type { ReactElement } from "react";
import satori, { type SatoriOptions } from "satori";
import { renderAsync } from "@resvg/resvg-js";

type Options = {
  width?: number;
  height?: number;
  fonts?: SatoriOptions["fonts"];
  status?: number;
  statusText?: string;
  headers?: HeadersInit;
};

async function render(element: ReactElement, { width = 1200, height = 630, fonts = [] }: Options) {
  const svg = await satori(element, { width, height, fonts });
  return renderAsync(svg, { fitTo: { mode: "width", value: width } });
}

/**
 * The element's RGBA pixels, not encoded, for a caller that encodes them
 * itself (share-image.tsx's JPEGs): no PNG made only to be read again.
 */
export async function renderPixels(element: ReactElement, options: Omit<Options, "status" | "statusText" | "headers"> = {}) {
  const image = await render(element, options);
  return { pixels: image.pixels, width: image.width, height: image.height };
}

export class ImageResponse extends Response {
  constructor(element: ReactElement, options: Options = {}) {
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          controller.enqueue(new Uint8Array((await render(element, options)).asPng()));
          controller.close();
        } catch (error) {
          controller.error(error);
        }
      },
    });
    const headers = new Headers(options.headers);
    if (!headers.has("content-type")) headers.set("content-type", "image/png");
    if (!headers.has("cache-control"))
      headers.set("cache-control", "public, immutable, no-transform, max-age=31536000");
    super(body, { status: options.status ?? 200, statusText: options.statusText, headers });
  }
}
