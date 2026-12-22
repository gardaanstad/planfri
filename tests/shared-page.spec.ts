import { randomUUID } from "node:crypto";
import { seedProjects } from "../scripts/seed-data";
import { apart, createProject, expect, member, mutation, newModerator, seedPath, test, uniqueName } from "./support";

const project = seedProjects[1];
const path = seedPath(project);
const shared = 'data-shared=""';

test("a page without cookies of one's own is everyone's, kept by Cloudflare per device and by the server until a write", async ({
  request,
}) => {
  const first = await request.get(path);
  const headers = first.headers();
  expect(await first.text()).toContain(shared);
  expect(headers["cache-tag"]).toBe(`html,prosjekt-${project.id}`);
  expect(headers["cloudflare-cdn-cache-control"]).toMatch(/max-age=\d+/);
  expect(headers.vary ?? "").not.toMatch(/user-agent/i);

  // The server's own copy, however it's asked for.
  for (const encoding of ["br", "gzip", "identity"]) {
    const again = await request.get(path, { headers: { "accept-encoding": encoding } });
    expect(again.headers()["cache-tag"]).toBe(headers["cache-tag"]);
    expect(await again.text()).toContain(shared);
  }

  // A phone's copy is the phone's, by Cloudflare's reading of the device.
  const page = (device: string) => request.get(path, { headers: { "cf-device-type": device } }).then((r) => r.text());
  expect(await page("mobile")).toContain('"mobileHint":true');
  expect(await page("desktop")).not.toContain('"mobileHint":true');
  expect(await page("tablet")).not.toContain('"mobileHint":true');

  // A comment shows on the next read of the page, kept or not.
  const person = await member({ username: uniqueName() });
  const text = `Delt side ${uniqueName()}`;
  const written = await mutation(request, "/api/community", { action: "comment", projectId: project.id, text }, person);
  expect(written.ok()).toBe(true);
  expect(await (await request.get(path)).text()).toContain(text);
  expect(await page("mobile")).toContain(text);
});

test("only a session or a look of one's own makes a page one's own; an old marker cookie doesn't", async ({
  request,
}) => {
  const page = (cookie: string) => request.get(path, { headers: { cookie } }).then((r) => r.text());
  expect(await page("planfri-signed-in=1")).toContain(shared);
  expect(await page("planfri-theme=dark")).not.toContain(shared);
  const person = await member({ username: uniqueName() });
  const own = await page(`${person.cookie.name}=${person.cookie.value}`);
  expect(own).not.toContain(shared);
  // `?_p`, which once asked for one's own page, is an address like any other.
  expect(await (await request.get(`${path}?_p=`)).text()).toContain(shared);
});

test("the community's poll says nothing of who's signed in", async ({ request }) => {
  const anonymous = await (await request.get("/api/community?list")).json();
  expect(anonymous).not.toHaveProperty("signedIn");
  const person = await member({ username: uniqueName() });
  const own = await request.get("/api/community?list", {
    headers: { cookie: `${person.cookie.name}=${person.cookie.value}` },
  });
  expect(await own.json()).not.toHaveProperty("signedIn");
});

test("the list a page was rendered with is there for it after a project is saved, so it hydrates as it was rendered", async ({
  request,
}) => {
  const listOf = async () => (await (await request.get("/")).text()).match(/\/api\/projects\?v=[\w.-]+/)![0];
  const url = await listOf();
  const before = await (await request.get(url)).text();
  const added = apart(seedProjects[0], { id: `test-${randomUUID()}` });
  await createProject(request, added, await newModerator());
  expect(await listOf()).not.toBe(url);
  const again = await request.get(url);
  expect(again.headers()["cache-control"]).toContain("immutable");
  expect(await again.text()).toBe(before);
  expect(before).not.toContain(added.title);
  // One it never had is the list now, kept by no one.
  const unknown = await request.get("/api/projects?v=ukjent");
  expect(unknown.headers()["cache-control"]).toBe("no-store");
  expect(await unknown.text()).toContain(added.title);
});
