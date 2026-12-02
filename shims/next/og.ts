/**
 * `next/og`'s ImageResponse without Next.js: the element drawn by Satori
 * (as next/og does) and rasterised to PNG by resvg, natively.
 */
import type { ReactElement } from "react";
import satori, { type SatoriOptions } from "satori";
import { Resvg } from "@resvg/resvg-js";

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
  return new Resvg(svg, { fitTo: { mode: "width", value: width } }).render().asPng();
}

export class ImageResponse extends Response {
  constructor(element: ReactElement, options: Options = {}) {
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          controller.enqueue(new Uint8Array(await render(element, options)));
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
