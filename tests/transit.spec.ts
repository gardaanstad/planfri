import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type APIRequestContext, devices, type Locator, type Page } from "@playwright/test";
import { transitFiles, type TransitRoutes } from "../app/lib/transit";
import { seedProjects } from "../scripts/seed-data";
import { apart, phased } from "./fixtures";
import { baseMapOn, createProject, drawnLayers, expect, isLitUp, litUp, member, middleOf, newModerator, settled, signIn, test, touchMove, uniqueName } from "./support";

// The live layer, with Entur answered from fixtures.
const now = Date.now();
const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
const departures = {
  data: {
    stopPlace: {
      id: "NSR:StopPlace:6488",
      name: "Grønland",
      estimatedCalls: [
        {
          realtime: true,
          cancellation: false,
          date: "2026-01-05",
          stopPositionInPattern: 1,
          aimedDepartureTime: at(2),
          expectedDepartureTime: at(4),
          destinationDisplay: { frontText: "Vestli" },
          quay: { publicCode: "1" },
          serviceJourney: {
            id: "RUT:ServiceJourney:1",
            line: { id: "RUT:Line:5", publicCode: "5", transportMode: "metro", presentation: { colour: "EC700C" } },
          },
        },
        {
          realtime: false,
          cancellation: true,
          date: "2026-01-05",
          stopPositionInPattern: 3,
          aimedDepartureTime: at(6),
          expectedDepartureTime: at(6),
          destinationDisplay: { frontText: "Kolsås" },
          quay: { publicCode: "2" },
          serviceJourney: {
            id: "RUT:ServiceJourney:2",
            line: { id: "RUT:Line:3", publicCode: "3", transportMode: "metro", presentation: { colour: "EC700C" } },
          },
        },
        {
          realtime: true,
          cancellation: false,
          date: "2026-01-05",
          stopPositionInPattern: 5,
          aimedDepartureTime: at(40),
          expectedDepartureTime: at(40),
          destinationDisplay: { frontText: "Bergkrystallen" },
          quay: { publicCode: "1" },
          serviceJourney: {
            id: "RUT:ServiceJourney:3",
            line: { id: "RUT:Line:4", publicCode: "4", transportMode: "metro", presentation: { colour: "EC700C" } },
          },
        },
      ],
    },
  },
};
// A weekday's departures from Grønland, 7 to 19: line 5 every 15 minutes
// each way, line 3 every 7½ east (most to Mortensrud, some turning at
// Helsfyr), and line 4 twice.
const grønland = "NSR:StopPlace:6488";
const tøyen = "NSR:StopPlace:6473";
const jernbanetorget = "NSR:StopPlace:3990";
const patterns: Record<string, string[]> = {
  "5E": [jernbanetorget, grønland, tøyen],
  "5W": [tøyen, grønland, jernbanetorget],
  "3M": [jernbanetorget, grønland, tøyen],
  "3H": [jernbanetorget, grønland, tøyen],
  "4E": [grønland, tøyen],
  // From Tøyen, west through Grønland.
  "5T": [tøyen, grønland, jernbanetorget],
};
function calls(
  pattern: string,
  line: string,
  destination: string,
  count: number,
  every: number,
  from = 0,
  stop = grønland,
) {
  return Array.from({ length: count }, (_, i) => ({
    aimedDepartureTime: new Date(Date.UTC(2026, 11, 2, 6, from + i * every)).toISOString(),
    destinationDisplay: { frontText: destination },
    quay: { stopPlace: { id: stop } },
    serviceJourney: {
      id: `RUT:ServiceJourney:${pattern}-${i}`,
      journeyPattern: { id: `RUT:JourneyPattern:${pattern}` },
      line: { id: `RUT:Line:${line}`, publicCode: line, transportMode: "metro", presentation: { colour: "EC700C" } },
    },
  }));
}
const day = {
  data: {
    stopPlace: {
      estimatedCalls: [
        ...calls("5E", "5", "Vestli", 48, 15),
        ...calls("5W", "5", "Sognsvann", 48, 15),
        ...calls("3M", "3", "Mortensrud", 49, 15),
        ...calls("3H", "3", "Helsfyr", 47, 15, 7),
        ...calls("4E", "4", "Bergkrystallen", 2, 300),
      ],
    },
  },
};
// Tøyen's, west: line 5 every 15 minutes.
const tøyenDay = {
  data: { stopPlace: { estimatedCalls: calls("5T", "5", "Sognsvann", 48, 15, 2, tøyen) } },
};
// Line 5's trip from Grønland: left Tøyen, two minutes late on to Vestli.
const tripCall = (id: string, name: string, minutes: number, late = 2, left = false) => ({
  realtime: true,
  cancellation: false,
  forBoarding: true,
  forAlighting: true,
  requestStop: false,
  aimedArrivalTime: at(minutes - late),
  expectedArrivalTime: at(minutes),
  actualArrivalTime: left ? at(minutes) : null,
  aimedDepartureTime: at(minutes - late),
  expectedDepartureTime: at(minutes),
  actualDepartureTime: left ? at(minutes) : null,
  destinationDisplay: { frontText: "Vestli" },
  quay: { publicCode: "1", stopPlace: { id, name } },
  situations: [],
});
const trip = {
  data: {
    serviceJourney: {
      id: "RUT:ServiceJourney:1",
      line: {
        id: "RUT:Line:5",
        name: "Sognsvann - Vestli",
        publicCode: "5",
        transportMode: "metro",
        presentation: { colour: "EC700C" },
        operator: { name: "Sporveien" },
      },
      operator: { name: "Sporveien" },
      estimatedCalls: [
        tripCall("NSR:StopPlace:58404", "Tøyen", 1, 2, true),
        tripCall("NSR:StopPlace:6488", "Grønland", 4),
        tripCall("NSR:StopPlace:3", "Hasle", 9),
        tripCall("NSR:StopPlace:4", "Vestli", 30),
      ],
    },
  },
};
/** Line 5's stations from Vestli to Sognsvann, as the build has them. */
const lineFive = (() => {
  const { stations, lines } = JSON.parse(readFileSync(join(process.cwd(), "public", transitFiles.routes), "utf8")) as TransitRoutes;
  const [, ...stops] = lines["RUT:Line:5"];
  return stops.map((stop) => stations[stop][0]);
})();
/** Entur's answers, and the base map, which draws the transit layer. */
async function entur(page: Page) {
  await baseMapOn(page);
  await page.route("https://api.entur.io/journey-planner/v3/graphql", (route) => {
    const query = String(route.request().postDataJSON()?.query ?? "");
    if (query.includes("estimatedCalls(date")) return route.fulfill({ json: trip });
    // The line's next departures, each with its pattern's stops.
    if (query.includes("journeyPattern { quays"))
      return route.fulfill({
        json: {
          data: {
            stopPlace: {
              estimatedCalls: departures.data.stopPlace.estimatedCalls.slice(0, 1).flatMap((call) =>
                [0, 10, 20].map((minutes) => ({
                  ...call,
                  aimedDepartureTime: at(2 + minutes),
                  expectedDepartureTime: at(4 + minutes),
                  serviceJourney: {
                    ...call.serviceJourney,
                    id: minutes ? `RUT:ServiceJourney:1-${minutes}` : call.serviceJourney.id,
                    journeyPattern: {
                      quays: ["NSR:StopPlace:58404", "NSR:StopPlace:6488", "NSR:StopPlace:3"].map((id) => ({
                        stopPlace: { id },
                      })),
                    },
                  },
                })),
              ),
            },
          },
        },
      });
    // A trip of line 5's from end to end: two minutes between its stations.
    if (query.includes("passingTimes"))
      return route.fulfill({
        json: {
          data: {
            serviceJourney: {
              passingTimes: lineFive.map((id, k) => {
                const time = { time: `${String(8 + Math.floor(k / 30)).padStart(2, "0")}:${String((k * 2) % 60).padStart(2, "0")}:00`, dayOffset: 0 };
                return { departure: time, arrival: time, quay: { stopPlace: { id, parent: null } } };
              }),
            },
          },
        },
      });
    // The stops of one trip of each pattern, asked for by alias.
    if (query.includes("serviceJourney(id")) {
      const data: Record<string, unknown> = {};
      for (const [, alias, trip] of query.matchAll(/(t\d+): serviceJourney\(id: "([^"]+)"\)/g)) {
        const pattern = trip.replace("RUT:ServiceJourney:", "").replace(/-\d+$/, "");
        data[alias] = { quays: patterns[pattern].map((id) => ({ stopPlace: { id } })) };
      }
      return route.fulfill({ json: { data } });
    }
    const { id } = route.request().postDataJSON()?.variables ?? {};
    if (query.includes("startTime")) return route.fulfill({ json: id === tøyen ? tøyenDay : day });
    return route.fulfill({ json: departures });
  });
  // A train of line 5 east of Grønland, a little late, and a bus north of
  // it, followed over Entur's socket: everything at once, then nothing new.
  const now = Date.now() / 1000;
  const vehicles = [
    {
      vehicleId: "1",
      mode: "METRO",
      line: { lineRef: "RUT:Line:5", publicCode: "5", presentation: null },
      location: { latitude: 59.9128, longitude: 10.7672 },
      bearing: 90,
      lastUpdatedEpochSecond: now,
      delay: 120,
      destinationName: "Vestli",
      originName: "Sognsvann",
      occupancyStatus: "MANY_SEATS_AVAILABLE",
    },
    {
      vehicleId: "2",
      mode: "BUS",
      line: { lineRef: "RUT:Line:31", publicCode: "31", presentation: { colour: "E60000" } },
      location: { latitude: 59.914, longitude: 10.76 },
      bearing: 0,
      lastUpdatedEpochSecond: now,
      delay: 0,
      destinationName: "Tonsenhagen",
      originName: "Fornebu",
      occupancyStatus: null,
    },
  ];
  // A tram reporting no position of its own, placed by its timetable.
  await page.route("**/api/transit/estimated", (route) =>
    route.fulfill({
      json: {
        vehicles: [
          {
            id: "RUT:~tram-1",
            line: "RUT:Line:17",
            code: "17",
            mode: "tram",
            color: "#0b91ef",
            lat: 59.9115,
            lon: 10.7565,
            bearing: 90,
            updated: now * 1000,
            delay: 0,
            destination: "Rikshospitalet",
            origin: "Grefsen stasjon",
            occupancy: null,
            estimated: { lat: 59.9115, lon: 10.7565, in: 0 },
          },
        ],
      },
    }),
  );
  await page.routeWebSocket("wss://api.entur.io/realtime/v2/vehicles/subscriptions", (socket) =>
    socket.onMessage((message) => {
      const { id, type } = JSON.parse(String(message));
      if (type === "connection_init") socket.send(JSON.stringify({ type: "connection_ack" }));
      if (type === "subscribe")
        socket.send(JSON.stringify({ id, type: "next", payload: { data: { vehicles } } }));
    }),
  );
}

/** Turns the transit layer on, as it's on for a visit only. */
async function transitOn(page: Page) {
  await page.getByRole("button", { name: "Kollektivtransport", exact: true }).click();
  await expect(page.locator("[data-project-map]")).toHaveAttribute("data-transit", "");
}

/** Where a place is on the map now, as the map itself has it: the address follows it a little later. */
async function onMap(page: Page, latitude: number, longitude: number) {
  const [x, y] = await page.locator('[data-map-view][aria-label="Prosjektkart"]').evaluate((element, place) => {
    const { glMapForTests: map } = element as unknown as { glMapForTests: { surface: { project: (place: number[]) => [number, number] } } };
    const { left, top } = element.getBoundingClientRect();
    const [x, y] = map.surface.project(place);
    return [x + left, y + top];
  }, [latitude, longitude]);
  return { x, y };
}

test("the transit layer turns on from the layer menu, and a station shows its departures", async ({
  page,
}) => {
  await entur(page);
  // Centred on Grønland's station.
  await page.goto("/?kart=59.91279,10.76017,15");
  const map = page.locator("[data-project-map]");
  await expect(map).toHaveAttribute("data-basemap", "idle");
  const toggle = page.getByRole("button", { name: "Kollektivtransport", exact: true });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(map).toHaveAttribute("data-transit", "");
  await expect(page.locator("[data-mode-on]")).toBeVisible();
  // It's brought forward on the same map: the list stays, and the transit
  // projects, which its bar puts off and on.
  const sidebar = page.locator("[data-sidebar-mode]");
  const transitBar = page.getByRole("group", { name: "Kollektivtransport" });
  const projectsBox = transitBar.getByRole("checkbox", { name: "Prosjekter" });
  await expect(sidebar).toHaveAttribute("data-sidebar-mode", "normal");
  await expect(projectsBox).toHaveAttribute("aria-checked", "true");
  await projectsBox.click();
  await expect(projectsBox).toHaveAttribute("aria-checked", "false");
  await expect(map).toHaveAttribute("data-transit-network", "loaded");
  await expect(map).toHaveAttribute("data-basemap", "idle");
  // Entur is credited.
  await expect(page.locator("[data-map-attribution]")).toContainText("Rutedata Entur");

  // A press on the station opens its board.
  const view = (await page.locator("[data-map-view]").boundingBox())!;
  await page.mouse.click(view.x + view.width / 2, view.y + view.height / 2);
  const board = page.getByRole("region", { name: "Avganger fra Grønland" });
  await expect(board).toBeVisible();
  const rows = board.locator("[data-departure]");
  await expect(rows).toHaveCount(3);
  // Late: the expected time, the timetable's struck through.
  await expect(rows.nth(0)).toContainText("Vestli");
  await expect(rows.nth(0)).toContainText("4 min");
  await expect(rows.nth(0).locator("s")).toBeVisible();
  await expect(rows.nth(0)).toContainText("Plattform 1");
  await expect(rows.nth(1)).toContainText("Innstilt");
  // Further out, the time of day.
  await expect(rows.nth(2)).toContainText(/\d{2}:\d{2}/);

  // A departure opens its whole trip: when it's there, every stop on from
  // here, those before folded away, and the line's next departures.
  await rows.nth(0).getByRole("button").click();
  const tripView = page.locator("[data-transit-trip]");
  await expect(tripView.getByRole("heading", { name: "Vestli" })).toBeFocused();
  await expect(tripView).toContainText("Fra Grønland");
  await expect(tripView).toContainText("Ankomst Vestli");
  await expect(tripView).toContainText("26 min");
  await expect(tripView).toContainText("2 min forsinket");
  await expect(tripView).toContainText("Sognsvann – Vestli");
  const stops = tripView.locator("[data-trip-stop]");
  await expect(stops).toHaveCount(3);
  await expect(stops.nth(0)).toHaveAttribute("aria-current", "location");
  await tripView.getByRole("button", { name: /1 stopp før/ }).click();
  await expect(stops).toHaveCount(4);
  await expect(stops.nth(0)).toContainText("Tøyen");
  // The vehicle has left Tøyen, on its way here.
  await expect(stops.nth(0).locator("[data-trip-vehicle]")).toBeAttached();
  const others = tripView.locator("[data-other-departure]");
  await expect(others).toHaveCount(3);
  await expect(others.nth(0)).toHaveAttribute("aria-current", "true");
  await tripView.getByRole("button", { name: "Tilbake" }).click();
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0).getByRole("button")).toBeFocused();

  // Every line from here and how often it leaves, on a weekday: one row a
  // direction, trains turning short counted with the rest going that way.
  await board.getByRole("tab", { name: "Linjer" }).click();
  await expect(board.getByRole("tab", { name: "Linjer" })).toHaveAttribute("aria-selected", "true");
  const services = board.locator("[data-line-service]");
  await expect(services).toHaveCount(4);
  await expect(services.nth(0)).toContainText("Mortensrud");
  await expect(services.nth(0)).toContainText("også Helsfyr");
  await expect(services.nth(0)).toContainText("hvert 8. min");
  await expect(services.nth(1)).toContainText("Bergkrystallen");
  await expect(services.nth(1)).toContainText("2 avganger");
  await expect(services.nth(2)).toContainText("Sognsvann");
  await expect(services.nth(2)).toContainText("hvert 15. min");
  await expect(services.nth(3)).toContainText("Vestli");
  await expect(board).toContainText("hverdager kl. 7–19");
  // A press opens the line whole: how often it runs, how long it takes, and
  // its stations from the end its name begins with, each with the minutes to
  // it and the lines to change to.
  await services.nth(2).getByRole("button").click();
  const linePanel = page.locator('[data-transit-line="RUT:Line:5"]');
  await expect(linePanel.getByRole("heading", { name: "T-bane" })).toBeVisible();
  await expect(linePanel).toContainText("Sognsvann – Vestli");
  await expect(linePanel).toContainText("hvert 15. min");
  const lineStops = linePanel.locator("[data-line-stop]");
  await expect(lineStops.first()).toContainText("Sognsvann");
  await expect(lineStops.last()).toContainText("Vestli");
  // Round the ring, it's there twice: 14 stations on from Sognsvann, first.
  const tøyenStop = lineStops.filter({ hasText: "Tøyen" }).first();
  await expect(tøyenStop).toContainText("28");
  await expect(tøyenStop.getByLabel("Bytte til 1, 2, 3, 4", { exact: false })).toBeVisible();
  // A station there opens in turn, and each steps back to where it was
  // opened from.
  await tøyenStop.getByRole("button").click();
  await expect(page.getByRole("region", { name: "Avganger fra Tøyen" })).toBeVisible();
  await page.getByRole("button", { name: "Tilbake" }).click();
  await expect(linePanel).toBeVisible();
  await page.getByRole("button", { name: "Tilbake" }).click();
  await expect(board).toBeVisible();
  await board.getByRole("tab", { name: "Avganger" }).click();
  await expect(rows).toHaveCount(3);
  // Escape closes it, as does ✕.
  await page.keyboard.press("Escape");
  await expect(board).toBeHidden();
  // Stepping back to it brought the station into sight beside its panel.
  await expect(map).toHaveAttribute("data-basemap", "idle");
  const again = await onMap(page, 59.91279, 10.76017);
  await page.mouse.click(again.x, again.y);
  await expect(board).toBeVisible();
  await board.getByRole("button", { name: "Lukk avganger", exact: true }).click();
  await expect(board).toBeHidden();

  // Turned off, it's at rest again, part of the map.
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(map).not.toHaveAttribute("data-transit", "");
  await expect(page.locator("[data-mode-on]")).toHaveCount(0);
  await expect(sidebar).toHaveAttribute("data-sidebar-mode", "normal");

  // Forward for this visit only: a page loaded afresh opens with it at rest.
  await transitOn(page);
  await page.reload();
  await expect(map).not.toHaveAttribute("data-transit", "");
  await expect(page.locator("[data-mode-on]")).toHaveCount(0);
});

test("the network is part of the map at rest: a station and a line open with nothing turned on, and in another year it's as it was then", async ({
  page,
}) => {
  await entur(page);
  await page.goto("/?kart=59.91279,10.76017,15");
  const map = page.locator("[data-project-map]");
  // It's read once the map has its own first view in.
  await expect(map).toHaveAttribute("data-basemap", "idle");
  await expect(map).toHaveAttribute("data-transit-network", "loaded");
  await settled(page);
  await expect(map).not.toHaveAttribute("data-transit", "");
  await expect(page.getByRole("group", { name: "Kollektivtransport" })).toHaveCount(0);
  // No live vehicles until it's brought forward.
  await expect(map.locator(".transit-vehicles")).toHaveCount(0);
  const grønland = await onMap(page, 59.91279, 10.76017);
  await page.mouse.click(grønland.x, grønland.y);
  const board = page.getByRole("region", { name: "Avganger fra Grønland" });
  await expect(board).toBeVisible();
  await expect(map).not.toHaveAttribute("data-transit", "");
  await page.keyboard.press("Escape");
  await expect(board).toBeHidden();

  // Pointed at, a line says whose track it is and how old.
  await page.goto("/?kart=60.69832,10.60905,13");
  await expect(map).toHaveAttribute("data-basemap", "idle");
  await expect(map).toHaveAttribute("data-transit-network", "loaded");
  await settled(page);
  const track = await onMap(page, 60.69832, 10.60905);
  await expect
    .poll(async () => {
      // What it's found in is read once the network is drawn.
      await page.mouse.move(track.x + 60, track.y + 60);
      await page.mouse.move(track.x, track.y);
      return page.locator(".transit-tip").textContent({ timeout: 500 }).catch(() => "");
    })
    .toContain("Gjøvikbanen, åpnet 1902");

  // In 1900 it wasn't there, nor is there a timetable to open.
  await page.goto("/?kart=59.91279,10.76017,15&ar=1900");
  await expect(map).toHaveAttribute("data-transit-network", "loaded");
  await settled(page);
  const then = await onMap(page, 59.91279, 10.76017);
  await page.mouse.click(then.x, then.y);
  await expect(board).toBeHidden();
  await expect(page.getByRole("region", { name: "Banenettet i 1900" })).toContainText("Gjøvikbanen");
});

test("a project is named on the map, and its name lights it up and opens it", async ({ page, request }) => {
  await entur(page);
  // On ground of its own, where no other run's name takes its room.
  const [lat, lng] = [61.2 + Math.random() * 0.3, 7.6 + Math.random() * 0.4];
  const project = apart(seedProjects[0], {
    id: `navn-${test.info().parallelIndex}-${Date.now()}`,
    ...phased({ status: "construction", year: "2031", phaseDates: { construction: "2024" } }),
    center: [lat, lng],
    geometry: [[lat - 0.001, lng - 0.002], [lat + 0.001, lng - 0.002], [lat + 0.001, lng + 0.002], [lat - 0.001, lng + 0.002]],
  });
  await createProject(request, project, await newModerator());
  await page.goto(`/?kart=${lat},${lng},15`);
  await expect(page.locator("[data-project-map]")).toHaveAttribute("data-transit-network", "loaded");
  await settled(page);
  /** The middle of its name, in the window. */
  const name = () =>
    page.locator("[data-map-view]").evaluate((element, id) => {
      const { titlesForTests: titles } = element as unknown as { titlesForTests?: () => { project: string; at: [number, number] }[] };
      const { x, y } = element.getBoundingClientRect();
      const at = titles?.().find(({ project }) => project === id)?.at;
      return at ? { x: x + at[0], y: y + at[1] } : null;
    }, project.id);
  await expect.poll(name).not.toBeNull();
  const at = (await name())!;
  expect((await drawnLayers(page, project.id))["p-up-edge"]).toBeUndefined();
  await page.mouse.move(at.x + 1, at.y);
  await page.mouse.move(at.x, at.y);
  await expect.poll(async () => litUp(await drawnLayers(page, project.id))).toEqual(isLitUp);
  await page.mouse.click(at.x, at.y);
  await expect(page.locator("[data-project-post]").getByRole("heading", { level: 1, name: project.title })).toBeVisible();
});

test("vehicles open their cards, and the transit bar colours the lines by line, frequency or speed, and leaves out modes and vehicles", async ({
  page,
}) => {
  await entur(page);
  // Centred on Grønland's station.
  await page.goto("/?kart=59.91279,10.76017,15");
  const map = page.locator("[data-project-map]");
  await transitOn(page);
  await expect(map).toHaveAttribute("data-transit", "");
  await expect(map).toHaveAttribute("data-transit-network", "loaded");
  await expect(map).toHaveAttribute("data-basemap", "idle");
  const view = (await page.locator("[data-map-view]").boundingBox())!;
  const board = page.getByRole("region", { name: "Avganger fra Grønland" });

  // Vehicles, buses too this close in. A press opens a vehicle's card:
  // where it's going, how late, how full.
  await expect(map.locator(".transit-vehicles")).toHaveAttribute("data-vehicles", "3");
  const train = await onMap(page, 59.9128, 10.7672);
  await page.mouse.click(train.x, train.y);
  const vehicle = page.getByRole("group", { name: "T-bane 5 mot Vestli" });
  await expect(vehicle).toBeVisible();
  await expect(vehicle).toContainText("mot Vestli");
  // Where it comes from, unless its line's name says it.
  await expect(vehicle).toContainText("Sognsvann – Vestli");
  await expect(vehicle).not.toContainText("fra Sognsvann");
  await expect(vehicle).toContainText("2 min forsinket");
  await expect(vehicle).toContainText("God plass");
  await vehicle.getByRole("button", { name: "Lukk", exact: true }).click();
  await expect(vehicle).toBeHidden();
  const bus = await onMap(page, 59.914, 10.76);
  await page.mouse.click(bus.x, bus.y);
  const busCard = page.getByRole("group", { name: "Buss 31 mot Tonsenhagen" });
  await expect(busCard).toContainText("fra Fornebu");
  // Escape closes it.
  await page.keyboard.press("Escape");
  await expect(busCard).toBeHidden();
  // One placed by its timetable says so.
  const tram = await onMap(page, 59.9115, 10.7565);
  await page.mouse.click(tram.x, tram.y);
  const tramCard = page.getByRole("group", { name: "Trikk 17 mot Rikshospitalet" });
  await expect(tramCard).toContainText("posisjon beregnet fra rutetiden");
  await page.keyboard.press("Escape");
  await expect(tramCard).toBeHidden();

  // Its bar draws the lines by what runs on them, how often, or by their
  // speed limits, one at a time, and shows the vehicles apart; the lines
  // always show. Under it, the view's key.
  // Hidden vehicles go from the map.
  const transitBar = page.getByRole("group", { name: "Kollektivtransport" });
  const vehiclesSwitch = transitBar.getByRole("checkbox", { name: "Kjøretøy" });
  const linesView = transitBar.getByRole("radio", { name: "Linjer" });
  const speedView = transitBar.getByRole("radio", { name: "Fartsgrenser" });
  await expect(vehiclesSwitch).toHaveAttribute("aria-checked", "true");
  await expect(linesView).toHaveAttribute("aria-checked", "true");
  await expect(speedView).toHaveAttribute("aria-checked", "false");
  await vehiclesSwitch.click();
  await expect(vehiclesSwitch).toHaveAttribute("aria-checked", "false");
  await expect(map.locator(".transit-vehicles")).toHaveCount(0);
  await speedView.click();
  await expect(speedView).toHaveAttribute("aria-checked", "true");
  await expect(linesView).toHaveAttribute("aria-checked", "false");
  await expect(transitBar.locator("[data-transit-scale]")).toContainText("km/t");
  // Arrows step between them, as in any radio group.
  await page.keyboard.press("ArrowLeft");
  await expect(transitBar.getByRole("radio", { name: "Hyppighet" })).toHaveAttribute("aria-checked", "true");
  await expect(transitBar.locator("[data-transit-scale]")).toContainText("i timen, hver vei");
  await page.keyboard.press("ArrowLeft");
  await expect(linesView).toHaveAttribute("aria-checked", "true");
  await expect(linesView).toBeFocused();
  await vehiclesSwitch.click();
  await expect(map.locator(".transit-vehicles")).toHaveAttribute("data-vehicles", "3");
  // In the view by line, the key leaves a mode out: its stations take no
  // press, and its vehicles go.
  const metro = transitBar.getByRole("checkbox", { name: "T-bane" });
  await expect(metro).toHaveAttribute("aria-checked", "true");
  await metro.click();
  await expect(metro).toHaveAttribute("aria-checked", "false");
  await expect(map.locator(".transit-vehicles")).toHaveAttribute("data-vehicles", "2");
  await page.mouse.click(view.x + view.width / 2, view.y + view.height / 2);
  await expect(board).toBeHidden();
  await metro.click();
  await expect(map.locator(".transit-vehicles")).toHaveAttribute("data-vehicles", "3");
  await expect(map).toHaveAttribute("data-basemap", "idle");
  await page.mouse.click(view.x + view.width / 2, view.y + view.height / 2);
  await expect(board).toBeVisible();
  await page.keyboard.press("Escape");

  // Its bar turns it off.
  await transitBar.getByRole("button", { name: "Slå av kollektivtransport" }).click();
  await expect(transitBar).toBeHidden();
  await expect(map).not.toHaveAttribute("data-transit", "");
});

test("vehicles still draw after the base map is switched and back", async ({ page }) => {
  await entur(page);
  await page.goto("/?kart=59.91279,10.76017,15");
  const map = page.locator("[data-project-map]");
  await transitOn(page);
  const vehicles = map.locator(".transit-vehicles");
  await expect(map).toHaveAttribute("data-basemap", "idle");
  await expect(vehicles).toHaveAttribute("data-vehicles", "3");
  const view = (await page.locator("[data-map-view]").boundingBox())!;
  // The frames the vehicles' own layer has drawn, not its labels' count.
  const frames = async () => Number((await vehicles.getAttribute("data-frames-drawn")) ?? 0);
  // Drawn again as the map is dragged a little.
  const drawsOnDrag = async () => {
    const before = await frames();
    const from = { x: view.x + view.width - 200, y: view.y + 200 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x - 40, from.y + 20, { steps: 5 });
    await page.mouse.up();
    await expect.poll(frames).toBeGreaterThan(before);
  };
  await drawsOnDrag();
  const layers = page.getByRole("group", { name: "Kartlag" });
  for (const name of ["OpenStreetMap", "Oversiktskart"]) {
    await page.getByRole("button", { name: "Kartlag", exact: true }).click();
    await layers.getByRole("button", { name, exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(map).toHaveAttribute("data-map-style", name === "OpenStreetMap" ? "osm" : "standard");
    await expect(map).toHaveAttribute("data-basemap", "idle");
    await drawsOnDrag();
  }
  await expect(vehicles).toHaveAttribute("data-vehicles", "3");
});

test("a press on a line shows the lines running that stretch, and how often each way", async ({ page }) => {
  await entur(page);
  // On the metro between Grønland and Tøyen.
  await page.goto("/?kart=59.9126,10.76328,16");
  const map = page.locator("[data-project-map]");
  await transitOn(page);
  await expect(map).toHaveAttribute("data-transit-network", "loaded");
  await expect(map).toHaveAttribute("data-basemap", "idle");
  const view = (await page.locator("[data-map-view]").boundingBox())!;
  await page.mouse.click(view.x + view.width / 2, view.y + view.height / 2);
  const panel = page.getByRole("region", { name: /^Strekningen (Tøyen – Grønland|Grønland – Tøyen)$/ });
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("hverdager kl. 7–19");
  // Each way, the lines leaving one end with the other next.
  const east = panel.getByRole("list", { name: "Mot Tøyen" }).locator("[data-line-service]");
  await expect(east).toHaveCount(3);
  await expect(east.nth(0)).toContainText("Mortensrud");
  await expect(east.nth(0)).toContainText("hvert 8. min");
  await expect(east.nth(1)).toContainText("Bergkrystallen");
  await expect(east.nth(2)).toContainText("Vestli");
  await expect(east.nth(2)).toContainText("hvert 15. min");
  const west = panel.getByRole("list", { name: "Mot Grønland" }).locator("[data-line-service]");
  await expect(west).toHaveCount(1);
  await expect(west.nth(0)).toContainText("Sognsvann");
  await expect(west.nth(0)).toContainText("hvert 15. min");
  // Lines drawn there that don't run in the window are named.
  await expect(panel).toContainText("Kjører ikke hverdager kl. 7–19: 1, 2");
  await panel.getByRole("button", { name: "Lukk strekning", exact: true }).click();
  await expect(panel).toBeHidden();
});

/** Where the finished project of `madeTrack` is pressed: Dovrebanen past Dovre, where one line has the track to itself. */
const onDovrebanen = [61.967, 9.2537] as const;
/**
 * A finished project that made track along Dovrebanen, and what runs there:
 * its one line, every hour each way. Alike each time it's made: another
 * test's, on the same track, may be the one that opens.
 */
async function madeTrack(page: Page, request: APIRequestContext) {
  await entur(page);
  // The stretch's two stations, as the page asks for each.
  const stations = new Set<string>();
  await page.route("https://api.entur.io/journey-planner/v3/graphql", (route) => {
    const { query = "", variables = {} } = route.request().postDataJSON() ?? {};
    if (query.includes("startTime") && variables.lines) {
      stations.add(variables.id);
      const estimatedCalls = Array.from({ length: 13 }, (_, i) => ({
        aimedDepartureTime: new Date(Date.UTC(2026, 11, 2, 6, i * 60)).toISOString(),
        destinationDisplay: { frontText: "Endestasjonen" },
        quay: { stopPlace: { id: variables.id } },
        serviceJourney: {
          id: `trip-from-${variables.id}`,
          journeyPattern: { id: `from-${variables.id}` },
          line: { id: variables.lines[0], publicCode: "F6", transportMode: "rail", presentation: null },
        },
      }));
      return route.fulfill({ json: { data: { stopPlace: { estimatedCalls } } } });
    }
    const trips = [...query.matchAll(/(t\d+): serviceJourney\(id: "trip-from-([^"]+)"\)/g)];
    if (!trips.length) return route.fallback();
    const data = Object.fromEntries(
      trips.map(([, alias, from]) => [alias, { quays: [from, ...[...stations].filter((id) => id !== from)].map((id) => ({ stopPlace: { id } })) }]),
    );
    return route.fulfill({ json: { data } });
  });
  const project = apart(seedProjects[0], {
    id: `dovre-${test.info().parallelIndex}-${Date.now()}`,
    categories: ["Samferdsel", "Jernbane"],
    ...phased({ status: "completed", year: "2019", phaseDates: { construction: "2015" } }),
    description: `Nytt dobbeltspor forbi Dovre, bygd for denne prøven.\n\n${"Banen gikk før i ett spor her. ".repeat(20).trim()}`,
    budget: 2_400_000_000,
    geometryType: "line",
    geometry: [[61.9472, 9.2957], [61.9594, 9.2636], [61.9749, 9.2541], [61.9893, 9.2553], [62.0012, 9.2349]],
    center: [61.9749, 9.2541],
    updates: [],
  });
  await createProject(request, project, await newModerator());
}

test("track a finished project made names it under the pointer, and a press opens its page, what runs there a tab of it", async ({ page, request }) => {
  await madeTrack(page, request);
  await page.goto("/?kart=61.967,9.2537,13");
  const map = page.locator("[data-project-map]");
  await transitOn(page);
  await expect(map).toHaveAttribute("data-transit-network", "loaded");
  await expect(map).toHaveAttribute("data-basemap", "idle");
  const at = await onMap(page, ...onDovrebanen);
  // Its name is there once its track is found, which waits for the page to have nothing else to do.
  const tooltip = page.locator(".transit-tip");
  await expect(async () => {
    await page.mouse.move(at.x + 80, at.y + 80);
    await page.mouse.move(at.x, at.y);
    // Its own, or another run's on the same track.
    await expect(tooltip).toContainText(/^Prosjekt p\w{6}/, { timeout: 500 });
  }).toPass();
  await expect(tooltip).toContainText("Ferdigstilt 2019");

  // Told of first, over the trains, though one line has the track to itself:
  // the project's own page, with how long its track is.
  await page.mouse.click(at.x, at.y);
  const panel = page.locator("[data-sidebar-layer=transit]");
  const title = panel.getByRole("heading", { level: 1 });
  await expect(title).toHaveText(/^Prosjekt p\w{6}$/);
  await expect(panel).toContainText("Nytt dobbeltspor forbi Dovre");
  const plate = panel.locator("[data-project-plate]");
  await expect(plate).toContainText("Ferdigstilt");
  await expect(plate).toContainText("2,4 mrd. kr");
  await expect(plate).toContainText(/Lengde\s*7,\d km/);
  await expect(panel.locator("[data-project-save]")).toBeVisible();
  // And its address, while it's open.
  await expect(page).toHaveURL(/\/prosjekt\/prosjekt-p\w{6}/);
  const tab = (name: string) => panel.getByRole("button", { name, exact: true });
  await expect(tab("Avganger")).toHaveAttribute("aria-pressed", "true");
  await expect(panel).toContainText(/Dovre.* · Dovrebanen · hverdager kl. 7–19/);
  await expect(panel.locator("[data-line-service]")).toHaveCount(2);
  await tab("Kommentarer").click();
  await expect(panel.locator("[data-line-service]").first()).toBeHidden();
  await expect(panel).toContainText("Ingen kommentarer ennå");
  await tab("Avganger").click();

  // A line that runs there opens, and stepping back finds the page as it was left.
  const line = panel.locator("[data-line-service] button").last();
  await line.scrollIntoViewIfNeeded();
  const place = async () => Math.round((await line.boundingBox())!.y);
  const before = await place();
  await line.click();
  await expect(panel.locator("[data-line-stop]").first()).toBeVisible();
  await expect(page).toHaveURL(/\/\?/);
  await panel.getByRole("button", { name: "Tilbake", exact: true }).click();
  await expect(title).toBeVisible();
  await expect.poll(place).toBe(before);
  await expect(page).toHaveURL(/\/prosjekt\/prosjekt-p\w{6}/);

  // Loaded again, it's the project's page; closed, the map is where it was.
  await page.reload();
  await expect(page.locator("[data-sidebar-layer=project]").getByRole("heading", { level: 1 })).toHaveText(/^Prosjekt p\w{6}$/);
  await expect(page.getByRole("button", { name: "Avganger", exact: true })).toHaveCount(0);
  await page.goBack();
  await expect(page.locator("[data-sidebar-layer]")).toHaveCount(0);
});

test.describe("on phones", () => {
  test.use({ viewport: devices["iPhone 13"].viewport, isMobile: true, hasTouch: true });

  test("a vehicle opens a small sheet, which folds as the map is moved, and takes the next one pressed", async ({ page }) => {
    await entur(page);
    await page.goto("/?kart=59.91279,10.76317,15");
    const map = page.locator("[data-project-map]");
    await transitOn(page);
    await expect(map).toHaveAttribute("data-transit-network", "loaded");
    await expect(map.locator(".transit-vehicles")).toHaveAttribute("data-vehicles", "3");
    const press = async (latitude: number, longitude: number) => {
      const at = await onMap(page, latitude, longitude);
      await page.touchscreen.tap(at.x, at.y);
    };
    await press(59.9128, 10.7672);
    const drawer = page.locator("[data-panel-drawer=transit]");
    const metro = page.getByRole("region", { name: "T-bane 5" });
    await expect(metro.getByRole("heading", { name: "Vestli" })).toBeVisible();
    await expect(metro).toContainText("2 min forsinket · God plass");
    // No card on the map, and the bar over it stays.
    await expect(map.locator(".transit-vehicle-card")).toHaveCount(0);
    await expect(page.locator("[data-transit-bar]")).toBeVisible();
    await expect(drawer).toHaveAttribute("data-settled", "true");
    await expect(drawer).toHaveAttribute("data-snap", "partial");
    // The map moved, it's down to its header; a tap brings it back.
    await touchMove(page, { x: 120, y: 420 }, { x: 180, y: 460 });
    await expect(drawer).toHaveAttribute("data-snap", "folded");
    await metro.getByRole("heading", { name: "Vestli" }).tap();
    await expect(drawer).toHaveAttribute("data-snap", "partial");
    // Another one takes its place; one placed by its timetable says so.
    await press(59.9115, 10.7565);
    const tram = page.getByRole("region", { name: "Trikk 17" });
    await expect(tram).toContainText("beregnet fra rutetiden");
    await expect(metro).toHaveCount(0);
    // Closed, it's let go of on the map too: pressed again, it opens.
    await tram.getByRole("button", { name: "Lukk" }).tap();
    await expect(drawer).toHaveCount(0);
    await press(59.9115, 10.7565);
    await expect(tram).toBeVisible();
    // It goes with the vehicles.
    await page.locator("[data-transit-bar]").getByRole("checkbox", { name: "Kjøretøy" }).tap();
    await expect(drawer).toHaveCount(0);
  });

  test("track a finished project made opens its page: its photo at the sheet's top, Les mer to the full height, folded as the map is moved", async ({ page, context, request }) => {
    await signIn(context, await member({ username: uniqueName("track") }));
    await madeTrack(page, request);
    // Pressed above the sheet.
    await page.goto("/?kart=61.957,9.2537,13");
    const map = page.locator("[data-project-map]");
    await transitOn(page);
    await expect(map).toHaveAttribute("data-transit-network", "loaded");
    await expect(map).toHaveAttribute("data-basemap", "idle");
    const drawer = page.locator("[data-panel-drawer=transit]");
    const photo = drawer.locator("[data-lead-gallery]");
    const press = async () => {
      const at = await onMap(page, ...onDovrebanen);
      await page.touchscreen.tap(at.x, at.y);
    };
    // Its track is found once the page has nothing else to do: until then the line opens.
    await expect(async () => {
      await press();
      await expect(photo).toBeVisible({ timeout: 1500 });
    }).toPass();
    await expect(drawer).toHaveAttribute("data-settled", "true");
    await expect(drawer).toHaveAttribute("data-snap", "partial");
    const top = (locator: Locator) => locator.evaluate((element) => Math.round(element.getBoundingClientRect().top));
    expect(await top(photo)).toBe(await top(drawer));

    // The map moved, it folds to its header; a tap there unfolds it.
    await touchMove(page, { x: 120, y: 120 }, { x: 180, y: 160 });
    await expect(drawer).toHaveAttribute("data-snap", "folded");
    await expect.poll(() => top(drawer)).toBeGreaterThan(550);
    await expect(drawer.locator("[data-folded-face]")).toHaveCSS("opacity", "1");
    await page.touchscreen.tap(80, (await top(drawer)) + 40);
    await expect(drawer).toHaveAttribute("data-snap", "partial");
    await expect(page.locator("dialog[open]")).toHaveCount(0);

    const more = drawer.getByRole("button", { name: "Les mer", exact: true });
    await more.tap();
    await expect(drawer).not.toHaveAttribute("data-snap");
    await expect(drawer.getByRole("button", { name: "Vis mindre", exact: true })).toBeVisible();
    await expect.poll(() => top(drawer)).toBeLessThan(40);
    // Three tabs, all in sight.
    for (const name of ["Avganger", "Oppdateringer", "Kommentarer"]) {
      const tab = drawer.getByRole("button", { name, exact: true });
      const box = (await tab.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width - 18);
    }

    // Edited, it folds and stays as the map or its track is pressed, and asks before it goes.
    await drawer.locator("[data-project-menu]").tap();
    await page.getByRole("dialog", { name: "Handlinger" }).getByRole("button", { name: "Foreslå endring", exact: true }).tap();
    const title = drawer.locator("[data-project-header] textarea");
    await title.fill("Et annet navn");
    const grip = await middleOf(drawer.locator("[data-drawer-grip]"));
    await touchMove(page, grip, { x: grip.x, y: grip.y + 460 });
    await expect(drawer).toHaveAttribute("data-snap", "folded");
    await page.touchscreen.tap(20, 160);
    await press();
    await expect(drawer).toHaveAttribute("data-snap", "folded");
    await expect(title).toHaveValue("Et annet navn");
    await drawer.locator("[data-project-close]").tap();
    await drawer.locator("[data-edit-dock]").getByRole("button", { name: "Forkast" }).tap();
    await expect(title).toHaveCount(0);
    await drawer.locator("[data-project-close]").tap();
    await expect(drawer).toHaveCount(0);
    await expect(page).toHaveURL(/\/\?/);
  });
});
