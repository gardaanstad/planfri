import { jsonLdText } from "../lib/structured-data";

/** Structured data for the page, read by search engines; see `structured-data.ts`. */
export function JsonLd({ data }: { data: unknown }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: jsonLdText(data) }}
    />
  );
}
