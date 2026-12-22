import "server-only";
import { siteURL } from "../auth";
import { projectPlace, statusOrder } from "../data";
import { filterOpenData, parseOpenDataFilters, unknownFilterText } from "../open-data";
import { markdownHref } from "../project-markdown";
import { shareFacts } from "../share";
import { lacksSections } from "../street";
import { readOpenProjects } from "./open-data";
import { readProjectMarkdown, readProjectResearch } from "./agent";

/**
 * A small MCP server (Streamable HTTP, stateless, JSON answers) for AI
 * agents: search the projects and read one, as the open data and the
 * Markdown pages have them. Read-only, without accounts.
 */

const protocolVersions = ["2025-06-18", "2025-03-26", "2024-11-05"];

const tools = [
  {
    name: "search_projects",
    title: "Søk i prosjekter",
    description:
      "Search Planfri's infrastructure and urban development projects in Norway " +
      "(roads, rail, metro, tram, cycling, housing, energy, water). Returns each " +
      "match's id, title, status, year, budget and place. Text is Norwegian.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Words in the title, place, category or developer." },
        status: {
          type: "array",
          items: { type: "string", enum: statusOrder },
          description: "proposed, planned, construction or completed.",
        },
        category: {
          type: "string",
          description: "A category, in Norwegian: Vei, Jernbane, T-bane, Sporvei, Kollektiv, Sykkel og gange, Bolig, Byutvikling …",
        },
        place: { type: "string", description: "A county or city: Oslo, Bergen, Vestland, Trøndelag …" },
        bbox: { type: "string", description: "west,south,east,north in degrees." },
        missing: {
          type: "string",
          enum: ["cross_sections"],
          description: "Only projects without it: cross_sections, streets and roads that show no cross-section (gatesnitt) yet, those being built or planned first.",
        },
        limit: { type: "integer", minimum: 1, maximum: 200, default: 25 },
      },
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "get_project",
    title: "Les et prosjekt",
    description:
      "One project in full, as Markdown: facts, description, phases with dates, " +
      "budget and year history, sections, related projects, consultations and news. " +
      'With format "research", as JSON in the research format Planfri reads, every value with its source page.',
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "The project's id, or its page's address." },
        format: { type: "string", enum: ["markdown", "research"], default: "markdown" },
      },
      required: ["id"],
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
];

type Request = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };

const text = (value: string, isError = false) => ({
  content: [{ type: "text", text: value }],
  ...(isError && { isError }),
});

const string = (value: unknown) => (typeof value === "string" ? value : "");

async function searchProjects(args: Record<string, unknown>) {
  const params = new URLSearchParams();
  if (string(args.query)) params.set("q", string(args.query));
  if (Array.isArray(args.status)) params.set("status", args.status.map(String).join(","));
  if (string(args.category)) params.set("kategori", string(args.category));
  if (string(args.place)) params.set("sted", string(args.place));
  if (string(args.bbox)) params.set("bbox", string(args.bbox));
  const limit = Math.min(Math.max(Number(args.limit) || 25, 1), 200);
  const filters = parseOpenDataFilters(params);
  if (filters.unknown) return text(unknownFilterText(filters.unknown), true);
  let found = filterOpenData(await readOpenProjects(), filters);
  if (args.missing === "cross_sections") {
    const order = ["construction", "planned", "proposed", "completed"];
    found = found.filter(lacksSections).sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
  }
  const site = siteURL();
  if (!found.length) return text("Ingen prosjekter passer.");
  const lines = found.slice(0, limit).map(
    (project) =>
      `- ${project.title} (id: ${project.id}): ${shareFacts(project).join(" · ")}, ${projectPlace(project)}. ${new URL(markdownHref(project), site).href}`,
  );
  const more = found.length > limit ? `\n\n${found.length - limit} til; øk limit eller snevre inn søket.` : "";
  return text(`${found.length} ${found.length === 1 ? "prosjekt" : "prosjekter"}:\n\n${lines.join("\n")}${more}`);
}

async function getProject(args: Record<string, unknown>) {
  // An address works as well as an id: the last part of its path.
  const last = string(args.id).trim().replace(/\.md$/, "").split("/").filter(Boolean).at(-1) ?? "";
  let key = last;
  try {
    key = decodeURIComponent(last);
  } catch {
    // A stray `%`: no project's, as it's written.
  }
  if (args.format === "research") {
    const research = key ? await readProjectResearch(key) : null;
    return research
      ? { content: [{ type: "text", text: research.head }, { type: "text", text: research.json }] }
      : text(`Fant ikke prosjektet «${string(args.id)}».`, true);
  }
  // An id, as search_projects gives it, or a page's slug.
  const markdown = key ? await readProjectMarkdown(key, { id: true }) : null;
  return markdown ? text(markdown) : text(`Fant ikke prosjektet «${string(args.id)}».`, true);
}

const reply = (id: Request["id"], result: unknown) => ({ jsonrpc: "2.0", id, result });
const failure = (id: Request["id"], code: number, message: string) => ({
  jsonrpc: "2.0",
  id: id ?? null,
  error: { code, message },
});

/** One JSON-RPC message's answer; none for a notification. */
export async function answer(request: Request) {
  const { id, method, params = {} } = request;
  if (id === undefined) return null;
  switch (method) {
    case "initialize": {
      const asked = string(params.protocolVersion);
      return reply(id, {
        protocolVersion: protocolVersions.includes(asked) ? asked : protocolVersions[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "planfri", title: "Planfri", version: "1.0.0" },
        instructions:
          "Planfri follows infrastructure and urban development projects in Norway. " +
          "Use search_projects to find projects, then get_project for one in full. " +
          "Content is in Norwegian. Data: © Planfri og OpenStreetMap-bidragsytere, ODbL.",
      });
    }
    case "ping":
      return reply(id, {});
    case "tools/list":
      return reply(id, { tools });
    case "tools/call": {
      const args = (params.arguments ?? {}) as Record<string, unknown>;
      if (params.name === "search_projects") return reply(id, await searchProjects(args));
      if (params.name === "get_project") return reply(id, await getProject(args));
      return failure(id, -32602, `Unknown tool: ${string(params.name)}`);
    }
    default:
      return failure(id, -32601, `Method not found: ${string(method)}`);
  }
}
