import { expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { seedProjects } from "../scripts/seed-data";
import { apart, cookieHeaders, member, mutation, origin, png, projectAction, shot, signIn, uniqueName, offset, addressOf, test } from "./support";


test("only real images are stored; members' photos stay private", async ({
  request,
}) => {
  const upload = (account: Awaited<ReturnType<typeof member>>, buffer: Buffer) =>
    request.post("/api/uploads", {
      headers: { Origin: origin, ...cookieHeaders(account) },
      multipart: { file: { name: "a.png", mimeType: "image/png", buffer } },
    });
  const person = await member({ username: uniqueName() });
  const own = await upload(person, png());
  expect(own.status()).toBe(201);
  // Until a moderator approves the suggestion that uses it, a member's
  // photo is only served to them and to moderators.
  const pending = (await own.json()).src as string;
  expect((await request.get(pending)).status()).toBe(404);
  const mine = await request.get(pending, { headers: cookieHeaders(person) });
  expect(mine.status()).toBe(200);
  expect(mine.headers()["cache-control"]).toBe("private, no-store");
  const stranger = await member({ username: uniqueName() });
  expect(
    (await request.get(pending, { headers: cookieHeaders(stranger) })).status(),
  ).toBe(404);
  const moderator = await member({
    username: uniqueName(),
    email: "upload-api-moderator@example.test",
  });
  expect(
    (await upload(moderator, Buffer.from("<svg onload=alert(1)>"))).status(),
  ).toBe(415);
  expect(
    (await request.get(pending, { headers: cookieHeaders(moderator) })).status(),
  ).toBe(200);
  const created = await upload(moderator, png());
  expect(created.status()).toBe(201);
  const { src } = await created.json();
  expect(src).toMatch(/^\/api\/uploads\/[a-f0-9]{32}$/);
  const served = await request.get(src);
  expect(served.headers()["content-type"]).toBe("image/png");
  expect(Buffer.from(await served.body()).equals(png())).toBe(true);
  expect((await request.get(`/api/uploads/${"0".repeat(32)}`)).status()).toBe(
    404,
  );

  // Projects take uploaded photos, or none at all.
  for (const image of [src, ""])
    expect(
      (
        await mutation(
          request,
          "/api/community",
          {
            action: "project",
            create: true,
            project: apart(seedProjects[0], { id: `test-${randomUUID()}`, image }),
          },
          moderator,
        )
      ).status(),
    ).toBe(200);
});

test("moderators add photos while creating a project; without one it shows no image, and the description is optional", async ({
  page,
  context,
}) => {
  const moderator = await member({
    username: uniqueName(),
    email: "upload-moderator@example.test",
  });
  await signIn(context, moderator);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/kart");

  async function create(title: string, photo: boolean) {
    await page.getByRole("button", { name: "Legg til prosjekt" }).click();
    const dialog = page.locator("[data-project-editor]");
    await dialog.getByLabel("Prosjektnavn").fill(title);
    // The description is optional: the project without a photo has none.
    if (photo) await dialog.getByLabel("Beskrivelse").fill("Et testprosjekt.");
    await dialog.getByRole("button", { name: "Kategori", exact: true }).click();
    const categoryMenu = page.getByRole("listbox", { name: "Kategori", exact: true });
    await categoryMenu.getByRole("option", { name: "Samferdsel", exact: true }).click();
    await categoryMenu.getByRole("option", { name: "Vei", exact: true }).click();
    await page.keyboard.press("Escape");
    if (photo) {
      await dialog
        .getByLabel("Legg til bilde")
        .setInputFiles({ name: "foto.png", mimeType: "image/png", buffer: png() });
      const thumbnail = dialog.getByRole("img", { name: "Bilde 1" });
      await expect
        .poll(() => thumbnail.evaluate((img: HTMLImageElement) => img.naturalWidth))
        .toBeGreaterThan(0);
      // A screenshot pasted while typing the description is added too.
      await dialog.getByLabel("Beskrivelse").evaluate((field, base64) => {
        const data = new DataTransfer();
        const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
        data.items.add(new File([bytes], "skjermbilde.png", { type: "image/png" }));
        field.dispatchEvent(
          new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
        );
      }, png().toString("base64"));
      await expect(dialog.getByRole("img", { name: "Bilde 2" })).toBeVisible();
      await expect(dialog.getByLabel("Beskrivelse")).toHaveValue("Et testprosjekt.");
    }
    // On desktop, drawn on the explorer's map beside the form.
    const surface = page.locator("[data-draw-surface-map] .leaflet-container");
    for (const [x, y] of [[-60, 0], [0, -60], [60, 0]])
      await surface.click({ position: await offset(surface, x, y) });
    await expect(page.locator("[data-draw-tools]")).toContainText("3 punkter");
    await dialog.getByRole("button", { name: "Legg til prosjekt" }).click();
    await expect(page.getByText("Prosjektet er lagt til")).toBeVisible();
  }

  const about = page.getByRole("region", { name: "Om prosjektet", exact: true });
  await create(`Med bilde ${randomUUID().slice(0, 6)}`, true);
  await expect(about.locator("img").first()).toHaveAttribute(
    "src",
    /api%2Fuploads%2F[a-f0-9]{32}/,
  );

  await page.goto("/kart");
  await create(`Uten bilde ${randomUUID().slice(0, 6)}`, false);
  await expect(about).toBeVisible();
  await expect(about.locator("img")).toHaveCount(0);
  await expect(about.locator("[data-project-header-hero] > p, [data-clamped] > p")).toHaveCount(0);
});

test("moderators add photos while editing a project and choose the cover", async ({
  page,
  context,
  request,
}) => {
  const moderator = await member({
    username: uniqueName(),
    email: "upload-edit-moderator@example.test",
  });
  const project = {
    ...apart(seedProjects[0]),
    id: `test-${randomUUID()}`,
    image: "/images/park.jpg",
    imageCredit: "Fotograf",
    imageSource: "https://example.org/foto",
    images: undefined,
    updates: [],
  };
  expect(
    (
      await mutation(
        request,
        "/api/community",
        { action: "project", create: true, project },
        moderator,
      )
    ).ok(),
  ).toBe(true);
  await signIn(context, moderator);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${await addressOf(project.id)}`);
  await projectAction(page, "Rediger prosjekt");

  const photos = page.locator('[data-field="images"]');
  await expect(photos.getByRole("img")).toHaveCount(1);
  await expect(photos).toContainText("Forside");
  await photos
    .getByLabel("Legg til bilde")
    .setInputFiles({ name: "foto.png", mimeType: "image/png", buffer: png() });
  await expect(photos.getByRole("img")).toHaveCount(2);
  const bar = page.getByRole("region", { name: "Redigering", exact: true });
  await expect(bar).toContainText("1 endring");
  await photos.getByRole("button", { name: "Bruk bilde 2 som forside" }).click();
  // The new cover is credited from its tile.
  await photos
    .getByRole("button", { name: "Legg til kreditering for bilde 1" })
    .click();
  const form = page.getByRole("dialog", { name: "Kreditering" });
  await form.getByLabel("Kilde").fill("Statens vegvesen");
  await form.getByLabel("Dato").fill("13.2024");
  await form.getByRole("button", { name: "Lagre" }).click();
  await expect(form.getByText("Skriv år, måned.år eller dag.måned.år")).toBeVisible();
  await form.getByLabel("Dato").fill("3.2024");
  await form.getByLabel("Lenke").fill("https://vegvesen.no/foto");
  await shot(page, "photo-credit");
  await form.getByRole("button", { name: "Lagre" }).click();
  await expect(form).toBeHidden();
  await expect(
    photos.getByRole("button", {
      name: "Kreditering for bilde 1: Statens vegvesen · mars 2024",
    }),
  ).toBeVisible();
  await shot(page, "edit-photos");
  await bar.getByRole("button", { name: "1 endring", exact: true }).click();
  await expect(bar).toContainText("1 bilde");
  await expect(bar).toContainText("2 bilder");
  await bar.getByRole("button", { name: "Lagre", exact: true }).click();
  await expect(page.getByText("Endringen er lagret")).toBeVisible();

  const data = await (await request.get("/api/community")).json();
  const saved = data.projects.find((item: { id: string }) => item.id === project.id);
  expect(saved.image).toMatch(/^\/api\/uploads\/[a-f0-9]{32}$/);
  // The old cover moves along with its credit, the new one has its own.
  expect(saved.imageCredit).toBe("Statens vegvesen");
  expect(saved.imageDate).toBe("2024-03");
  expect(saved.imageSource).toBe("https://vegvesen.no/foto");
  expect(saved.images).toEqual([
    {
      src: "/images/park.jpg",
      alt: project.title,
      credit: "Fotograf",
      source: "https://example.org/foto",
    },
  ]);
});
