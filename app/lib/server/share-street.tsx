/**
 * A street project's share image: today's cross-section over the planned at
 * one scale, beside what the street is and what changes most. The drawings
 * are the page's own (components/street-levels-drawing.tsx), made into
 * pictures here: Satori draws no classes, so they get their colours as CSS
 * of their own first.
 */
import "server-only";
import { renderToStaticMarkup } from "react-dom/server";
import sharp from "sharp";
import { SectionPicture, sectionExtent } from "../../components/street-levels-drawing";
import type { SectionLayout } from "../street";
import { sectionPalette, streetPalette } from "../street-look";

const paints = Object.entries({ ...streetPalette.light, ...sectionPalette }).map(([name, color]) => `.fill-street-${name}{fill:${color}}.stroke-street-${name}{stroke:${color}}`);

export type StreetPicture = { src: string; width: number; height: number };
/** Both layouts as pictures at one scale, together within a box, in the card's pixels. */
export async function streetPictures({ before, after }: { before: SectionLayout; after: SectionLayout }, box: { width: number; height: number }, canvas: string): Promise<StreetPicture[]> {
  const extents = [before, after].map(sectionExtent);
  const reach = Math.max(...extents.map((one) => one.reach));
  const scale = Math.min(box.width / (reach * 2), box.height / extents.reduce((sum, { up, down }) => sum + up + down, 0));
  // Limbs are lines with round ends, which the page says in classes too.
  const style = `<style>${paints.join("")}.fill-canvas{fill:${canvas}}.fill-none{fill:none}</style>`;
  return Promise.all(
    [before, after].map(async (layout, i) => {
      const [width, height] = [reach * 2 * scale, (extents[i].up + extents[i].down) * scale].map(Math.round);
      const svg = renderToStaticMarkup(<SectionPicture layout={layout} reach={reach} />).replace(/<svg ([^>]*)>/, `<svg $1 width="${width * 2}" height="${height * 2}" stroke-linecap="round" stroke-linejoin="round">${style}`);
      const png = await sharp(Buffer.from(svg)).png().toBuffer();
      return { src: `data:image/png;base64,${png.toString("base64")}`, width, height };
    }),
  );
}
