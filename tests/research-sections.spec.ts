import { randomUUID } from "node:crypto";
import type { Point, Project } from "../app/lib/data";
import { seedProjects } from "../scripts/seed-data";
import { apart, cookieHeaders, expect, mutation, newModerator, phased, test } from "./support";

test("an agent's sections are published at once, listed for moderators, and can be taken back", async ({ request }) => {
  const moderator = await newModerator();
  const spot: Point = [Math.round((62.05 + Math.random() * 0.5) * 1e4) / 1e4, Math.round((9.1 + Math.random() * 0.6) * 1e4) / 1e4];
  const project: Project = {
    ...apart(seedProjects[0]),
    id: `test-project-${randomUUID()}`,
    title: `Agentgata ${randomUUID().slice(0, 6)}`,
    categories: ["Samferdsel", "Vei"],
    city: "Innlandet",
    geometryType: "line",
    geometry: [spot, [spot[0] + 0.004, spot[1]]],
    center: spot,
    ...phased({ status: "planned", year: "2030" }),
    updates: [],
  };
  expect((await mutation(request, "/api/community", { action: "project", project, create: true }, moderator)).ok()).toBe(true);
  const missing = async () => {
    const response = await request.post("/api/mcp", {
      data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_projects", arguments: { missing: "cross_sections", limit: 200 } } },
    });
    return ((await response.json()) as { result: { content: { text: string }[] } }).result.content[0].text;
  };
  expect(await missing()).toContain(project.id);

  const send = (crossSections: unknown[]) =>
    request.post("/api/agent", { headers: { Authorization: "Bearer test-agent-token" }, data: { raw: { planfri: 2, crossSections }, project: project.id } });
  const cut = { id: "x-0a0b0c0d", name: "Midt i gata", at: [spot[0] + 0.002, spot[1]], bearing: 0, before: ["walk 2", "car ~3 both", "walk 2"], osm: "2026-12-22", after: ["walk 3", "car 3 both", "cycleway 2.5 both"], source: "https://example.test/plan.pdf#page=2" };
  const sent = await send([cut]);
  expect(sent.status(), await sent.text()).toBe(201);
  const result = (await sent.json()) as { id: string; published: boolean };
  expect(result.published).toBe(true);
  const read = async () => (await (await request.get(`/api/projects/${project.id}`)).json()) as Project;
  expect((await read()).crossSections).toMatchObject([{ id: cut.id, name: cut.name, bearing: 0, after: [{ kind: "walk", width: 3 }, { kind: "car", width: 3, dir: "both" }, { kind: "cycleway", width: 2.5, dir: "both" }] }]);
  expect(await missing()).not.toContain(project.id);

  // Sent again as it is, there's nothing to change; a strip corrected goes up too.
  expect((await send([cut])).status()).toBe(422);
  const corrected = await send([{ id: cut.id, after: ["walk 3.5", "car 3 both", "cycleway 2.5 both"] }]);
  expect(corrected.status(), await corrected.text()).toBe(201);
  expect((await read()).crossSections![0].after![0].width).toBe(3.5);

  const lists = (await (await request.get("/api/suggestions", { headers: cookieHeaders(moderator) })).json()) as { published?: { id: string; data: { published?: { fields: string[] } } }[] };
  expect(lists.published?.find(({ id }) => id === result.id)?.data.published?.fields).toEqual(["crossSections"]);
  // Taken back, the first too, the street has none again.
  const { id } = (await corrected.json()) as { id: string };
  for (const one of [id, result.id]) expect((await mutation(request, "/api/suggestions", { action: "unpublish", id: one, reason: "Feil snitt" }, moderator)).ok()).toBe(true);
  expect((await read()).crossSections ?? []).toEqual([]);
});
