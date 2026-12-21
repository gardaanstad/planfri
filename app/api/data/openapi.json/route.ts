import { siteURL } from "../../../lib/auth";
import { statusOrder } from "../../../lib/data";
import { openDataFields, openDataFormats, openDataLicence } from "../../../lib/open-data";
import { openDataCors, openDataOptions } from "../../../lib/server/open-data";

const text = { type: "string" } as const;
const filters = [
  { name: "q", description: "Søk i navn, sted, kategori og utvikler.", schema: text },
  {
    name: "status",
    description: "Én eller flere, skilt med komma.",
    schema: { type: "string", example: "planned,construction" },
  },
  {
    name: "kategori",
    description: "Én eller flere kategorier, skilt med komma: Jernbane, Bolig, Samferdsel …",
    schema: { type: "string", example: "Jernbane" },
  },
  { name: "sted", description: "Et fylke eller en by: Bergen, Vestland.", schema: { type: "string", example: "Oslo" } },
  {
    name: "bbox",
    description: "Et utsnitt, vest,sør,øst,nord i grader (WGS 84).",
    schema: { type: "string", example: "10.6,59.8,10.9,60.0" },
  },
  { name: "id", description: "Ett eller flere prosjekter, skilt med komma.", schema: text },
].map((parameter) => ({ ...parameter, in: "query", required: false }));

/** The export described for programs, as OpenAPI 3.1; see /apne-data. */
export function GET() {
  const site = siteURL();
  const properties = Object.fromEntries(
    openDataFields.map(([field, description]) => [
      field,
      {
        description,
        type:
          field === "categories"
            ? "array"
            : field === "shelved"
              ? "boolean"
              : field === "lat" || field === "lng"
                ? "number"
                : field === "budget_nok"
                  ? ["integer", "null"]
                  : "string",
        ...(field === "categories" && { items: text }),
        ...(field === "status" && { enum: statusOrder }),
      },
    ]),
  );
  return Response.json(
    {
      openapi: "3.1.0",
      info: {
        title: "Planfri åpne data",
        version: "1",
        description:
          "Infrastruktur- og byutviklingsprosjekter i Norge, som på kartet på Planfri. " +
          "Fritt, uten nøkkel. Hvert prosjekt finnes også som Markdown: prosjektets url med .md.",
        license: { name: openDataLicence.name, url: openDataLicence.url },
      },
      externalDocs: { url: new URL("/apne-data", site).href },
      servers: [{ url: site }],
      paths: {
        [openDataFormats.geojson.path]: {
          get: {
            operationId: "projectsGeoJson",
            summary: "Prosjektene som GeoJSON FeatureCollection",
            parameters: filters,
            responses: {
              200: {
                description: "Ett Feature per prosjekt, tegnet som Polygon, LineString eller Point.",
                content: { "application/geo+json": { schema: { $ref: "#/components/schemas/FeatureCollection" } } },
              },
              400: { description: "Et filter som ikke finnes, eller ugyldig bbox." },
            },
          },
        },
        [openDataFormats.csv.path]: {
          get: {
            operationId: "projectsCsv",
            summary: "Prosjektene som CSV, én rad per prosjekt",
            parameters: filters,
            responses: {
              200: { description: "RFC 4180, UTF-8.", content: { "text/csv": { schema: text } } },
              400: { description: "Et filter som ikke finnes, eller ugyldig bbox." },
            },
          },
        },
      },
      components: {
        schemas: {
          Project: { type: "object", properties },
          FeatureCollection: {
            type: "object",
            properties: {
              type: { const: "FeatureCollection" },
              licence: text,
              attribution: text,
              features: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    type: { const: "Feature" },
                    id: text,
                    geometry: { type: "object" },
                    properties: { $ref: "#/components/schemas/Project" },
                  },
                },
              },
            },
          },
        },
      },
    },
    {
      headers: {
        ...openDataCors,
        "Cache-Control": "public, max-age=3600",
      },
    },
  );
}

export const OPTIONS = openDataOptions;
