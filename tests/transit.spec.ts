import type { Page } from "@playwright/test";
import { baseMapOn, expect, test } from "./support";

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

/** Where a place is on the map, from the view's centre and zoom in the address. */
async function onMap(page: Page, latitude: number, longitude: number) {
  const view = (await page.locator("[data-map-view]").boundingBox())!;
  const [lat, lng, zoom] = new URL(page.url()).searchParams.get("kart")!.split(",").map(Number);
  const world = 256 * 2 ** zoom;
  const y = (at: number) => Math.log(Math.tan(Math.PI / 4 + (at * Math.PI) / 360)) / (2 * Math.PI);
  return {
    x: view.x + view.width / 2 + ((longitude - lng) / 360) * world,
    y: view.y + view.height / 2 - (y(latitude) - y(lat)) * world,
  };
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
  // It clears the map for itself: the list steps aside and projects go off,
  // and its bar brings them back together.
  const sidebar = page.locator("[data-sidebar-mode]");
  const transitBar = page.getByRole("group", { name: "Kollektivtransport" });
  const projectsBox = transitBar.getByRole("checkbox", { name: "Prosjekter" });
  await expect(sidebar).toHaveAttribute("data-sidebar-mode", "collapsed");
  await expect(projectsBox).toHaveAttribute("aria-checked", "false");
  await projectsBox.click();
  await expect(projectsBox).toHaveAttribute("aria-checked", "true");
  await expect(sidebar).toHaveAttribute("data-sidebar-mode", "normal");
  await projectsBox.click();
  await expect(sidebar).toHaveAttribute("data-sidebar-mode", "collapsed");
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
  // A press keeps the line out on the map, a second lets it go.
  const line = services.nth(2).getByRole("button");
  await line.click();
  await expect(line).toHaveAttribute("aria-pressed", "true");
  await line.click();
  await expect(line).toHaveAttribute("aria-pressed", "false");
  await board.getByRole("tab", { name: "Avganger" }).click();
  await expect(rows).toHaveCount(3);
  // Escape closes it, as does ✕.
  await page.keyboard.press("Escape");
  await expect(board).toBeHidden();
  await page.mouse.click(view.x + view.width / 2, view.y + view.height / 2);
  await expect(board).toBeVisible();
  await board.getByRole("button", { name: "Lukk avganger", exact: true }).click();
  await expect(board).toBeHidden();

  // Turned off, the list and the projects come back.
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(map).not.toHaveAttribute("data-transit", "");
  await expect(page.locator("[data-mode-on]")).toHaveCount(0);
  await expect(sidebar).toHaveAttribute("data-sidebar-mode", "normal");

  // On for this visit only: a page loaded afresh opens without it, the
  // list and the projects back as they were before it.
  await transitOn(page);
  await expect(sidebar).toHaveAttribute("data-sidebar-mode", "collapsed");
  await page.reload();
  await expect(map).not.toHaveAttribute("data-transit", "");
  await expect(page.locator("[data-mode-on]")).toHaveCount(0);
  await expect(sidebar).toHaveAttribute("data-sidebar-mode", "normal");
  await page.getByRole("button", { name: "Kartlag", exact: true }).click();
  await expect(page.getByRole("switch", { name: "Prosjekter" })).toHaveAttribute("aria-checked", "true");
});

test("vehicles open their cards, and the transit bar draws the lines by line or by speed and hides the vehicles", async ({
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
  await expect(vehicle).toContainText("fra Sognsvann");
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

  // Its bar draws the lines by what runs on them or by their speed limits,
  // one at a time, and shows the vehicles apart; the lines always show.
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
  // Arrows step between the two, as in any radio group.
  await page.keyboard.press("ArrowLeft");
  await expect(linesView).toHaveAttribute("aria-checked", "true");
  await expect(linesView).toBeFocused();
  await vehiclesSwitch.click();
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
