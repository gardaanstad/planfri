import { randomUUID } from "node:crypto";
import { type Browser, type Page } from "@playwright/test";
import type { Point, Project } from "../app/lib/data";
import { type MapDrawing, placeOf, usualLanes } from "../app/lib/map-drawing/model";
import type { StreetPlans } from "../app/lib/street";
import { localPlane, project as onGrid, projections } from "../app/lib/georef";
import { seedProjects } from "../scripts/seed-data";
import { apart, createProject, expect, member, mutation, newModerator, origin, phased, projectAction, seedPath, signIn, test, uniqueName } from "./support";
import type { Lane } from "../app/lib/street";
import { car, motorway, roads as today, e99, walk } from "./street-fixtures";

type Account = Awaited<ReturnType<typeof member>>;
const at = (east: number, north: number): Point => placeOf(e99.place(east, north));
const way = (tags: Record<string, string>, ...points: [number, number][]) => ({ ...e99.way(tags), line: points.flatMap(([east, north]) => at(east, north)) });
/** What OpenStreetMap has being built along the line: a new motorway beside today's, and a ramp off it. */
const coming = [
  way({ ...motorway, highway: "construction", construction: "motorway", oneway: "yes" }, [90, -300], [90, 100], [90, 300]),
  way({ highway: "construction", construction: "motorway_link", oneway: "yes" }, [90, 100], [130, 180], [180, 220]),
];

/** Another project's road 60 m further off, which is that one's. */
const beside = {
  ways: [way({ ...motorway, highway: "construction", construction: "motorway", oneway: "yes", name: "Naboveien" }, [150, -300], [150, 300])],
  lines: [{ id: "nabo", title: "E98 Nabo", line: [at(152, -400), at(152, 400)] }],
};

function project(patch: Partial<Project> = {}): Project {
  return apart(seedProjects[0], {
    id: `test-project-${randomUUID()}`,
    title: uniqueName("E99 Prøve"),
    categories: ["Samferdsel", "Vei"],
    ...phased({ status: "construction", year: "2030" }),
    geometryType: "line",
    geometry: [at(90, -300), at(90, 300)],
    center: at(90, 0),
    ...patch,
  });
}
async function open(browser: Browser, { path, as }: { path: string; as?: Account }) {
  const context = await browser.newContext({ baseURL: origin });
  if (as) await signIn(context, as);
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.route(/\/api\/gater\?t=/, (route) => route.fulfill({ json: { ways: today, trees: [], read: "" } }));
  await page.route("**/api/gater/kommende?*", (route) => route.fulfill({ json: { ways: [...coming, ...beside.ways], beside: beside.lines } }));
  await page.goto(path);
  return { context, page };
}
/** Where a place is on the map the roads are drawn on, brought there first. */
async function onDrawing(page: Page, [east, north]: [number, number], zoom = 17) {
  const map = page.locator("[data-draw-surface-map] [data-map-view]");
  await expect(map).toHaveAttribute("data-streets", "ready");
  return map.evaluate(
    (element, [place, middle, zoom]) => {
      type Surface = { project: (at: Point) => [number, number]; jumpTo: (at: Point, zoom: number) => void; center: () => Point; zoom: () => number };
      const { surface } = (element as unknown as { glMapForTests: { surface: Surface } }).glMapForTests;
      if (surface.zoom() !== zoom) surface.jumpTo(middle, zoom);
      const [x, y] = surface.project(place);
      const box = element.getBoundingClientRect();
      return { x: box.left + x, y: box.top + y };
    },
    [at(east, north), at(90, 60), zoom] as const,
  );
}

test("a moderator starts a project's roads from OpenStreetMap, draws them on by hand and takes away one of today's", async ({ browser, request }) => {
  const moderator = await newModerator();
  const made = project();
  await createProject(request, made, moderator);
  const { context, page } = await open(browser, { path: seedPath(made), as: moderator });
  await projectAction(page, "Rediger prosjekt");
  const field = page.locator('[data-field="mapDrawing"]');
  const summary = field.locator("[data-drawing-summary]");
  await field.locator("[data-read-osm]").click();
  await expect(summary).toHaveText("1 vei · 1 rampe");
  // The neighbour's is told, taken in by a press, and gone again undone.
  const left = field.locator("[data-left-roads]").getByRole("button");
  await expect(left).toHaveText("1 vei langs E98 Nabo");
  await left.click();
  await expect(summary).toHaveText("2 veier · 1 rampe");
  await expect(left).toHaveCount(0);
  await field.getByRole("button", { name: "Angre" }).click();
  await expect(summary).toHaveText("1 vei · 1 rampe");
  // The map's tools are the roads' now, and its presses pick them.
  await expect(page.locator('[data-element-tool="road"]')).toBeVisible();
  const map = page.locator("[data-draw-surface-map] [data-map-view]");
  await page.locator("[data-draw-surface-map]").hover();
  await field.locator("[data-walk-elements]").click();
  await expect(field.getByLabel("Veiens navn")).toHaveAttribute("placeholder", "Motorvei");
  await page.keyboard.press("Escape");
  await expect(field.locator("[data-element-fields]")).toHaveCount(0);

  await onDrawing(page, [90, 0]);
  await expect(map).toHaveAttribute("data-streets", "ready");
  const press = async (place: [number, number]) => {
    const { x, y } = await onDrawing(page, place);
    await page.mouse.click(x, y);
  };
  await press([90, 0]);
  await expect(field.getByRole("combobox", { name: "Slags vei" }).or(field.getByRole("button", { name: /Slags vei/ })).first()).toContainText("Motorvei");
  const points = page.locator("[data-element-point]");
  await expect(points.first()).toBeVisible();
  // The faint point between two of its own pulled aside bends it, and is one of its own then.
  const between = page.locator("[data-element-between]").first();
  const box = (await between.boundingBox())!;
  const before = await points.count();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + 5, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => points.count()).toBeGreaterThan(before);
  await expect(field.getByRole("button", { name: "Del veien her" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => points.count()).toBe(before);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(() => points.count()).toBeGreaterThan(before);
  // Escape while it's held gives the pull up, and keeps it picked.
  const now = await points.count();
  const other = (await page.locator("[data-element-between]").last().boundingBox())!;
  await page.mouse.move(other.x + other.width / 2, other.y + other.height / 2);
  await page.mouse.down();
  await page.mouse.move(other.x + 50, other.y + 5, { steps: 6 });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(points).toHaveCount(now);
  await expect(page.locator(".element-held")).toHaveAttribute("d", "");

  // One of today's streets there is only taken away.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await press([140, 0]);
  await expect(field.locator("[data-todays-street]")).toContainText("Tverrveien · i dag");
  await field.locator("[data-take-away]").click();
  await expect(field.locator("[data-gone-streets]").getByRole("button")).toHaveText(["Tverrveien"]);

  // A road laid press by press, till Enter; lifted, it's a bridge.
  await page.locator('[data-element-tool="road"]').click();
  await press([20, -60]);
  await press([60, -70]);
  await press([150, -60]);
  await page.keyboard.press("Enter");
  await expect(summary).toHaveText("2 veier · 1 rampe");
  await field.getByRole("radiogroup", { name: "Plan" }).getByRole("radio", { name: "Over" }).click();
  await expect(summary).toHaveText("2 veier · 1 rampe · 1 bru");

  await page.locator("[data-edit-dock]").getByRole("button", { name: "Lagre" }).click();
  await expect(page.getByText("Endringen er lagret")).toBeVisible();
  await context.close();

  // On its page, and on everyone's map.
  const visitor = await open(browser, { path: seedPath(made) });
  await expect(visitor.page.locator('[data-street-part="Sett ovenfra"] [data-drawing-summary]')).toHaveText("2 veier · 1 rampe · 1 bru");
  const plans = (await (await visitor.page.request.get("/api/gater/planer")).json()) as StreetPlans;
  const { drawn } = plans.find(({ projectId }) => projectId === made.id)!;
  const answer = await visitor.page.request.get(`/api/gater/planer/${made.id}?v=${drawn!.v}`);
  expect(answer.headers()["cache-control"]).toContain("immutable");
  const drawing = (await answer.json()) as MapDrawing;
  expect(drawing.roads.map(({ kind, ramp, level }) => [kind, ramp, level])).toEqual([
    ["motorway", undefined, 0],
    ["motorway", true, 0],
    ["main", undefined, 1],
  ]);
  expect(drawing.gone).toEqual([{ way: today.find(({ tags, line }) => tags.name === "Tverrveien" && line[1] === e99.place(20, 0)[1])!.id, name: "Tverrveien" }]);
  await visitor.context.close();
});

test("a street with sections gets a square, a crossing and trees drawn over it, and a road that follows a section", async ({ browser, request }) => {
  const moderator = await newModerator();
  const lanes: Lane[] = [walk(3), car("backward"), car("forward"), walk(3)];
  const made = project({ title: uniqueName("Prøvegata"), crossSections: [{ id: "x-1", name: "Ved plassen", at: at(90, 0), bearing: 0, after: lanes }] });
  await createProject(request, made, moderator);
  const { context, page } = await open(browser, { path: seedPath(made), as: moderator });
  await projectAction(page, "Rediger prosjekt");
  const field = page.locator('[data-field="mapDrawing"]');
  const summary = field.locator("[data-drawing-summary]");
  const press = async (place: [number, number]) => {
    const { x, y } = await onDrawing(page, place);
    await page.mouse.click(x, y);
  };
  const take = async (tool: string, kind: string) => {
    await page.locator(`[data-element-tool="${tool}"]`).click();
    await page.locator(`[data-element-kind="${kind}"]`).click();
  };
  // A stamp from its card, laid by one press; undone, there's nothing again.
  await field.locator('[data-start="square"]').click();
  await press([110, 0]);
  await expect(summary).toContainText("1 flate");
  await expect(field.locator("[data-several]")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(field.locator("[data-drawing-starts]")).toBeVisible();

  // An area corner by corner, done as its first is pressed again.
  await take("area", "grass");
  for (const corner of [[120, 40], [160, 40], [160, 80], [120, 80], [120, 40]] as [number, number][]) await press(corner);
  await expect(summary).toHaveText("1 flate");
  await expect(field.getByLabel("Flatens navn")).toHaveAttribute("placeholder", "Gress");
  // Copied and taken out again.
  await page.keyboard.press("ControlOrMeta+d");
  await expect(summary).toHaveText("2 flater");
  await page.keyboard.press("Delete");
  await expect(summary).toHaveText("1 flate");
  // One press on the street is a crossing over it, and things go on being put down.
  await take("line", "crossing");
  await press([90, -40]);
  await expect(summary).toHaveText("1 flate · 1 gangfelt");
  await take("thing", "tree");
  await press([140, 60]);
  await press([150, 60]);
  await expect(summary).toHaveText("1 flate · 1 gangfelt · 2 trær");
  await page.keyboard.press("Backspace");
  await expect(summary).toHaveText("1 flate · 1 gangfelt · 1 tre");
  await page.keyboard.press("Escape");
  // What's on top is picked first, then what's under it.
  await press([140, 60]);
  await expect(field.locator('[data-element-list="things"]')).toBeVisible();
  await press([140, 60]);
  await expect(field.locator('[data-element-list="areas"]')).toBeVisible();

  // A road that has the section's strips, and lets go of it.
  await take("road", "street");
  await press([20, 120]);
  await press([60, 120]);
  await page.keyboard.press("Enter");
  await field.getByRole("button", { name: /Følger gatesnitt/ }).or(field.getByRole("combobox", { name: /Følger gatesnitt/ })).first().click();
  await page.getByText("Snitt A · Ved plassen").last().click();
  await expect(field.locator("[data-followed-section]")).toBeVisible();
  await field.locator("[data-add-view]").click();
  await field.getByLabel("Utsnittets navn").fill("Plassen");

  await page.locator("[data-edit-dock]").getByRole("button", { name: "Lagre" }).click();
  await expect(page.getByText("Endringen er lagret")).toBeVisible();
  const plans = (await (await page.request.get("/api/gater/planer")).json()) as StreetPlans;
  const { drawn } = plans.find(({ projectId }) => projectId === made.id)!;
  const drawing = (await (await page.request.get(`/api/gater/planer/${made.id}?v=${drawn!.v}`)).json()) as MapDrawing;
  expect(drawing.roads.map((road) => road.lanes.map(({ kind }) => kind))).toEqual([["walk", "car", "car", "walk"]]);
  expect(drawing.areas!.map(({ surface, ring }) => [surface, ring.length])).toEqual([["grass", 4]]);
  const [[west], [east]] = drawing.lines![0].line.map(([lat, lng]) => [lng, lat]);
  // From kerb to kerb of the planned street, six metres.
  expect((Math.abs(east - west) * 111_320 * Math.cos((at(90, 0)[0] * Math.PI) / 180))).toBeCloseTo(6, 0);
  await context.close();
});

test("a member's change to the roads is reviewed as they were and would be, those that differ picked out", async ({ browser, request }) => {
  const moderator = await newModerator();
  const person = await member({ username: uniqueName() });
  const mapDrawing: MapDrawing = {
    roads: [
      { id: "r-1", name: "Nyveien", kind: "main", line: [at(90, -300), at(90, 300)], lanes: usualLanes("main"), level: 0 },
      { id: "r-2", kind: "street", line: [at(90, 0), at(200, 0)], lanes: usualLanes("street"), level: 0 },
    ],
  };
  const made = project({ mapDrawing });
  await createProject(request, made, moderator);
  const suggest = (drawing: unknown) =>
    mutation(request, "/api/suggestions", { action: "submit", suggestion: { kind: "correction", projectId: made.id, changes: { mapDrawing: drawing }, note: "" } }, person);
  expect((await suggest({ roads: [{ ...mapDrawing.roads[0], line: [at(90, 0)] }] })).status()).toBe(400);
  expect((await suggest({ roads: [mapDrawing.roads[0], mapDrawing.roads[0]] })).status()).toBe(400);
  const sent = await suggest({ roads: [{ ...mapDrawing.roads[0], name: "E99" }, mapDrawing.roads[1]] });
  expect(sent.status(), await sent.text()).toBe(201);

  const { context, page } = await open(browser, { path: "/forslag", as: moderator });
  const row = page.locator('article[data-suggestion="correction"]').filter({ hasText: made.title });
  await row.locator("[data-row-toggle]").click();
  const diff = row.locator("[data-drawing-diff]");
  await expect(diff).toContainText("1 vei endret.");
  // The place from above, as it would be and as it was.
  await expect(diff.locator('[data-street-picture="after"] [data-picture-lit="1"]')).toHaveCount(1);
  await diff.getByRole("radio", { name: "Før" }).click();
  await expect(diff.locator('[data-street-picture="before"] [data-picture-lit="1"]')).toHaveCount(1);
  await context.close();
});

test("a road that follows a section does so when the section's saved by a page that knows no map drawings", async ({ request }) => {
  const moderator = await newModerator();
  const lanes = usualLanes("street");
  const made = project({
    crossSections: [{ id: "x-1", after: lanes }],
    mapDrawing: { roads: [{ id: "r-1", kind: "street", line: [at(90, -300), at(90, 300)], lanes, section: "x-1", level: 0 }] },
  });
  await createProject(request, made, moderator);
  const wider = lanes.map((lane) => (lane.kind === "walk" ? { ...lane, width: 4 } : lane));
  const sent = await mutation(request, "/api/community", { action: "project", create: false, project: { ...made, crossSections: [{ id: "x-1", after: wider }] } }, moderator);
  expect(sent.status(), await sent.text()).toBe(200);
  const saved = (await (await request.get(`/api/projects/${made.id}`)).json()) as Project;
  expect(saved.mapDrawing!.roads[0].lanes).toEqual(wider);
});

/** A plan as a PDF's one page, 600 by 400 m round a place, half a metre to a point: its frame prints its coordinates, or doesn't. */
function plan(middle: Point, coordinates: boolean) {
  const [east, north] = onGrid(projections.UTM32, middle);
  const [width, height, scale] = [1200, 800, 2];
  // Each centred on the line it names: Helvetica's figures are 5.56 wide of 10.
  const text = (x: number, y: number, said: string) => `BT /F 10 Tf ${(x - (said.length * 5.56) / 2).toFixed(1)} ${(y - 5).toFixed(1)} Td (${said}) Tj ET`;
  const marks = [-200, -100, 0, 100, 200].flatMap((off) => {
    const [e, n] = [Math.round(east / 100) * 100 + off, Math.round(north / 100) * 100 + (off * 3) / 5];
    const [x, y] = [width / 2 + (e - east) * scale, height / 2 + (n - north) * scale];
    return [text(x, 10, `E ${e}`), text(x, height - 14, `E ${e}`), ...(n % 1 ? [] : [text(40, y, `N ${n}`), text(width - 40, y, `N ${n}`)])];
  });
  const stream = ["1 0 0 rg 580 380 40 40 re f 0 g", ...(coordinates ? [...marks, text(900, 60, "EUREF89 UTM sone 32")] : [])].join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Contents 4 0 R /Resources << /Font << /F 5 0 R >> >> >>`,
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let file = "%PDF-1.4\n";
  const starts = objects.map((object, i) => {
    const start = file.length;
    file += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return start;
  });
  const table = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${starts.map((start) => `${String(start).padStart(10, "0")} 00000 n \n`).join("")}trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF`;
  return { name: "plankart.pdf", mimeType: "application/pdf", buffer: Buffer.from(file, "latin1") };
}

test("a plan laid under the map lies by the coordinates it prints, or by pins, and is there after a reload", async ({ browser, request }) => {
  const moderator = await newModerator();
  const made = project();
  await createProject(request, made, moderator);
  const { context, page } = await open(browser, { path: seedPath(made), as: moderator });
  await projectAction(page, "Rediger prosjekt");
  const field = page.locator('[data-field="mapDrawing"]');
  await field.locator('[data-start="trace"]').click();
  const says = page.locator("[data-trace-lies]");
  const file = page.locator("[data-trace-file]");
  /** Where the middle of the picture, its red square, is on the screen. */
  const middle = () =>
    page.locator(".trace-picture").evaluate((element) => {
      const picture = element as HTMLImageElement;
      const box = picture.parentElement!.getBoundingClientRect();
      const { x, y } = new DOMMatrix(getComputedStyle(picture).transform).transformPoint(new DOMPoint(picture.naturalWidth / 2, picture.naturalHeight / 2));
      return [box.left + x, box.top + y];
    });
  const offFrom = async (place: [number, number]) => {
    const { x, y } = await onDrawing(page, place);
    const [px, py] = await middle();
    return Math.hypot(px - x, py - y);
  };
  await onDrawing(page, [90, 60]);
  await file.setInputFiles(plan(at(90, 60), true));
  await expect(says).toHaveText("plankart.pdf · lagt etter koordinatene som står på den");
  expect(await offFrom([90, 60])).toBeLessThan(4);

  // One that prints none is laid in the middle of the map, to be pinned: a spot on it pulled to where it is.
  await file.setInputFiles(plan(at(90, 60), false));
  await expect(says).toContainText("ikke festet til kartet ennå");
  const [x, y] = await middle();
  await page.mouse.click(x, y);
  const pins = page.locator("[data-trace-pin]");
  await expect(pins).toHaveCount(1);
  // The ring stands round the very spot.
  const ring = (await pins.boundingBox())!;
  expect(Math.hypot(ring.x + ring.width / 2 - x, ring.y + ring.height / 2 - y)).toBeLessThan(1.5);
  const to = await onDrawing(page, [60, 40]);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
  await expect(says).toContainText("festet i 1 punkt");
  expect(await offFrom([60, 40])).toBeLessThan(2);
  // With another tool it stays, without its pins; hidden, it's gone from the map till it's asked back.
  await page.locator('[data-element-tool="pick"]').click();
  await expect(pins).toHaveCount(0);
  await expect(page.locator(".trace-picture")).toBeVisible();
  await page.getByRole("button", { name: "Skjul underlaget" }).click();
  await expect(page.locator(".trace-picture")).toBeHidden();
  await page.getByRole("button", { name: "Vis underlaget" }).click();

  // No part of the project: nothing to save. Kept by the browser alone, once it's been still a moment.
  await expect(page.locator("[data-edit-dock]").getByRole("button", { name: "Lagre" })).toBeDisabled();
  const kept = () =>
    page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          const opening = indexedDB.open("planfri-underlag");
          opening.onsuccess = () => {
            const all = opening.result.transaction("underlag").objectStore("underlag").getAll();
            all.onsuccess = () => {
              opening.result.close();
              resolve((all.result as { pins: unknown[]; hidden?: true }[]).filter(({ pins, hidden }) => pins.length === 1 && !hidden).length);
            };
          };
        }),
    );
  await expect.poll(kept).toBe(1);
  await page.reload();
  await projectAction(page, "Rediger prosjekt");
  await field.locator('[data-start="trace"]').click();
  await expect(says).toContainText("plankart.pdf · festet i 1 punkt");
  await expect(pins).toHaveCount(1);
  await page.getByRole("button", { name: "Fjern underlaget" }).click();
  await expect(says).toHaveCount(0);
  await expect(page.locator("[data-trace-choose]")).toBeVisible();
  await context.close();
});

test("a drawn road is cut across for a cross-section on the page, and an area is laid by two corners and turned", async ({ browser, request }) => {
  const moderator = await newModerator();
  const lanes = usualLanes("motorway");
  // Two carriageways, each drawn the way its traffic runs, half way along clear of today's ramps.
  const made = project({ mapDrawing: { roads: [
    { id: "r-1", kind: "motorway", line: [at(98, 80), at(98, 300)], lanes, level: 0 },
    { id: "r-2", kind: "motorway", line: [at(82, 300), at(82, 80)], lanes, level: 0 },
  ] } });
  await createProject(request, made, moderator);
  const { context, page } = await open(browser, { path: seedPath(made), as: moderator });
  await projectAction(page, "Rediger prosjekt");
  const field = page.locator('[data-field="mapDrawing"]');
  await field.locator("[data-draw-on]").click();
  const press = async (place: [number, number]) => {
    const { x, y } = await onDrawing(page, place);
    await page.mouse.click(x, y);
  };
  await press([98, 110]);
  await field.locator("[data-cut-road]").click();
  await expect(field.locator("[data-cut-road]")).toHaveText("Vis snitt A");
  await field.locator("[data-cut-road]").click();
  const section = page.locator("[data-section-editor]");
  await expect(section).toContainText("Vises bare på siden: i kartet ligger tegningen");

  await page.locator('[data-element-tool="area"]').click();
  await page.getByRole("radio", { name: "Rektangel" }).click();
  await press([20, 20]);
  await press([50, 40]);
  await expect(field.locator("[data-drawing-summary]")).toContainText("1 flate");
  const turn = (await page.locator("[data-element-turn]").boundingBox())!;
  await page.mouse.move(turn.x + 8, turn.y + 8);
  await page.mouse.down();
  await page.mouse.move(turn.x + 60, turn.y + 40, { steps: 5 });
  await page.mouse.up();

  await page.locator("[data-edit-dock]").getByRole("button", { name: "Lagre" }).click();
  await expect(page.getByText("2 endringer er lagret")).toBeVisible();
  const saved = (await (await page.request.get(`/api/projects/${made.id}`)).json()) as { project: Project } | Project;
  const { crossSections, mapDrawing } = "project" in saved ? saved.project : saved;
  expect(crossSections!.map(({ drawn, after }) => [drawn, after!.map(({ kind, dir }) => [kind, dir].filter(Boolean).join(" "))])).toEqual([
    [true, ["shoulder", "car backward", "car backward", "shoulder", "median", "shoulder", "car forward", "car forward", "shoulder"]],
  ]);
  // Four corners still, square to each other, and no longer the way the street runs.
  const [a, b, c] = mapDrawing!.areas![0].ring.map(localPlane(at(0, 0)).to);
  expect(mapDrawing!.areas![0].ring).toHaveLength(4);
  const sides = [[b[0] - a[0], b[1] - a[1]], [c[0] - b[0], c[1] - b[1]]];
  expect(Math.abs(sides[0][0] * sides[1][0] + sides[0][1] * sides[1][1]) / (Math.hypot(...sides[0]) * Math.hypot(...sides[1]))).toBeLessThan(0.05);
  expect(Math.min(...sides[0].map(Math.abs))).toBeGreaterThan(2);
  // Its section's not laid along the line: the drawing is what's on the map.
  const plans = (await (await page.request.get("/api/gater/planer")).json()) as StreetPlans;
  expect(plans.find(({ projectId }) => projectId === made.id)!.sections).toEqual([]);
  // What it's shared by is the place from above.
  const card = await page.request.get(`/delingsbilde/${made.id}`);
  expect([card.status(), card.headers()["content-type"]]).toEqual([200, "image/jpeg"]);
  await context.close();
});
