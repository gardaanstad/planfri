import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "bun:test";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { blankProject, type PhaseStep, type Project, statusOrder } from "../../app/lib/data";
import { project as projectTable } from "../../app/lib/db/schema";
import { legacyGrace, migrateTimelines } from "../../app/lib/db/timelines";
import {
  checkFingerprint,
  legacyCheckFingerprint,
  projectChecks,
} from "../../app/lib/project-checks";
import { phaseSpans } from "../../app/lib/programmes";
import {
  addPhase,
  keepIds,
  missingPhases,
  moveStep,
  moveTo,
  normalizeTimeline,
  removeStep,
  standing,
  stepLabels,
  stepNames,
  timelineFromLegacy,
  upgradeCorrection,
  upgradeKeys,
  upgradeProject,
} from "../../app/lib/timeline";

/** Steps from a line: `planned:2010`, `shelved:2015`, a `*` after where it is now. */
function steps(line: string): PhaseStep[] {
  return line.split(" ").map((part, index) => {
    const now = part.endsWith("*");
    const [name, date] = part.replace("*", "").split(":");
    const shelved = name === "shelved";
    return {
      id: `s${index + 1}`,
      phase: shelved ? "proposed" : (name as PhaseStep["phase"]),
      ...(date && { date }),
      ...(shelved && { shelved: true as const }),
      ...(now && { now: true as const }),
    };
  });
}

/** Steps as a line again, to compare at a glance. */
const line = (timeline: readonly PhaseStep[]) =>
  timeline
    .map(
      (step) =>
        `${step.shelved ? "shelved" : step.phase}${step.date ? `:${step.date}` : ""}${step.now ? "*" : ""}`,
    )
    .join(" ");

test("where a project stands is read off its steps", () => {
  expect(standing(steps("proposed:2005 planned:2012* construction completed:2030"))).toEqual({
    status: "planned",
    shelved: undefined,
    year: "2030",
  });
  // A proposal has no year, set aside or not.
  expect(standing(steps("proposed:2005* planned completed:2030"))).toMatchObject({ year: "" });
  expect(standing(steps("proposed:2005 planned:2010 shelved:2015*"))).toEqual({
    status: "proposed",
    shelved: true,
    year: "",
  });
  // The Ferdig behind it is history; the one ahead dates it.
  expect(standing(steps("completed:1990 planned:2020 construction:2024* completed:2029"))).toMatchObject({
    status: "construction",
    year: "2029",
  });
  expect(standing(steps("completed:1990 planned:2020*"))).toMatchObject({ year: "" });
  // Done in a month, due in its year.
  expect(standing(steps("construction:2020 completed:2024-03*")).year).toBe("2024");
});

test("steps are named by when they began, a phase that comes again anew", () => {
  const way = steps("proposed:2005 planned:2010 shelved:2015 proposed:2018 planned:2022* construction completed");
  expect(stepLabels(way)).toEqual([
    "Foreslått",
    "Planstart",
    "Lagt på is",
    "Foreslått på nytt",
    "Ny planstart",
    "Byggestart",
    "Ferdig",
  ]);
  expect(stepNames(way)).toEqual([
    "Foreslått",
    "Planlegges",
    "Lagt på is",
    "Foreslått på nytt",
    "Planlegges på nytt",
    "Under bygging",
    "Ferdig",
  ]);
  expect(stepNames(steps("planned planned planned*"))).toEqual([
    "Planlegges",
    "Planlegges på nytt",
    "Planlegges (3. gang)",
  ]);
});

test("a status changed as a select changes it keeps the project's history", () => {
  const usual = steps("proposed:2010 planned:2015* construction:2027 completed:2031");
  // On: "Nå" moves to the step ahead, those between passed.
  expect(line(moveTo(usual, "construction"))).toBe(
    "proposed:2010 planned:2015 construction:2027* completed:2031",
  );
  expect(line(moveTo(usual, "completed"))).toBe(
    "proposed:2010 planned:2015 construction:2027 completed:2031*",
  );
  // On to a phase it has no step of: one where it belongs.
  expect(line(moveTo(steps("planned:2015* completed:2031"), "construction"))).toBe(
    "planned:2015 construction* completed:2031",
  );
  // Set aside: a proposal after where it was, nothing ahead.
  expect(line(moveTo(usual, "shelved"))).toBe("proposed:2010 planned:2015 shelved*");
  // Back: a step of its own, then the usual way on, undated, keeping ids.
  const back = moveTo(steps("proposed:2010 planned:2015 construction:2020* completed:2026"), "planned");
  expect(line(back)).toBe("proposed:2010 planned:2015 construction:2020 planned* construction completed");
  expect(back.at(-1)!.id).toBe("s4");
  // Taken off the shelf as a proposal again: the usual way ahead of it.
  expect(line(moveTo(steps("proposed:2010 shelved:2015*"), "proposed"))).toBe(
    "proposed:2010 shelved:2015 proposed* planned construction completed",
  );
  // Where it is already: as it was.
  expect(moveTo(usual, "planned")).toEqual(usual);
  // Every step gets an id of its own.
  for (const choice of ["shelved", "proposed", "planned", "construction", "completed"] as const) {
    const moved = moveTo(usual, choice);
    expect(new Set(moved.map((step) => step.id)).size).toBe(moved.length);
    expect(moved.filter((step) => step.now)).toHaveLength(1);
  }
});

test("a step come to sooner than planned loses the plan's date, not one that has passed", () => {
  const usual = steps("proposed:2010 planned:2015* construction:2027 completed:2031");
  expect(line(moveTo(usual, "construction", "2026-12"))).toBe(
    "proposed:2010 planned:2015 construction* completed:2031",
  );
  expect(line(moveTo(usual, "completed", "2026-12"))).toBe(
    "proposed:2010 planned:2015 construction completed*",
  );
  // The year it's moved in may well be when it began.
  expect(line(moveTo(usual, "construction", "2027-03"))).toBe(
    "proposed:2010 planned:2015 construction:2027* completed:2031",
  );
});

test("a section's bar never says other than its status does", () => {
  const now = Date.UTC(2026, 11, 21);
  const year = (time?: number) => (time === undefined ? undefined : new Date(time).getUTCFullYear());
  const spans = (timeline: string, status: Project["status"]) => {
    const read = phaseSpans({ ...blankProject, id: "p", status, timeline: steps(timeline) } as Project, now);
    return {
      ...read,
      spans: read.spans.map(({ phase, from, to, running }) => `${phase} ${year(from)}–${year(to)}${running ? " →" : ""}`),
    };
  };
  // Under construction, its start not known: placed after what is, up to now.
  expect(spans("planned:2018 construction*", "construction").spans).toEqual([
    "planned 2018–2022",
    "construction 2022–2026 →",
  ]);
  // Planned, though building was due to begin: it hasn't.
  expect(spans("planned:2015* construction:2020 completed:2030", "planned").spans).toEqual([
    "planned 2015–2026 →",
    "construction 2026–2030",
  ]);
  // Due, not done; done, not due.
  const ahead = spans("construction:2020* completed:2024", "construction");
  expect(ahead.done).toBeUndefined();
  expect(ahead.due).toBe(now);
  const past = spans("construction:2014 completed:2018*", "completed");
  expect(year(past.done)).toBe(2018);
  expect(past.due).toBeUndefined();
});

test("the editor puts back what the last stretch lacks, where it belongs", () => {
  // No Foreslått: it goes first.
  const late = steps("planned:2015 construction:2020* completed:2026");
  expect(missingPhases(late)).toEqual(["proposed"]);
  expect(line(addPhase(late, "proposed").steps)).toBe(
    "proposed planned:2015 construction:2020* completed:2026",
  );
  // Set aside after planning: the way on, after the shelf.
  const shelf = steps("proposed:2005 planned:2010 shelved:2015*");
  expect(missingPhases(shelf)).toEqual(["planned", "construction", "completed"]);
  const revived = addPhase(addPhase(shelf, "completed").steps, "planned");
  expect(line(revived.steps)).toBe("proposed:2005 planned:2010 shelved:2015* planned completed");
  expect(revived.steps.find((step) => step.id === revived.id)?.phase).toBe("planned");
  // Done, then planned anew: what the new stretch lacks.
  expect(missingPhases(steps("proposed planned construction completed:1990 planned:2021*"))).toEqual([
    "proposed",
    "construction",
    "completed",
  ]);
  expect(missingPhases(steps("proposed planned construction* completed"))).toEqual([]);
});

test("taking a step off undoes it: Nå goes back to the one before", () => {
  const shelved = steps("proposed:2005 planned:2010 shelved:2015*");
  expect(line(removeStep(shelved, "s3"))).toBe("proposed:2005 planned:2010*");
  expect(line(removeStep(shelved, "s1"))).toBe("planned:2010 shelved:2015*");
  // The first, where it is: on to the next.
  expect(line(removeStep(steps("proposed* planned"), "s1"))).toBe("planned*");
  // One is always left.
  expect(removeStep(steps("planned*"), "s1")).toHaveLength(1);
  expect(line(moveStep(shelved, "s3", -1))).toBe("proposed:2005 shelved:2015* planned:2010");
  expect(line(moveStep(shelved, "s1", -1))).toBe(line(shelved));
});

test("a timeline is stored as steps it can stand on", () => {
  const stored = normalizeTimeline([
    { id: "a", phase: "proposed", date: "2010", shelved: true },
    { id: "a", phase: "planned", date: "våren 2015", source: " https://example.no/plan " },
    { phase: "construction", shelved: true, now: true },
    { id: "d", phase: "tunnel" },
    "planned",
    { id: "e", phase: "completed", date: "2030", now: true },
  ]);
  expect(stored).toEqual([
    { id: "a", phase: "proposed", date: "2010", shelved: true },
    { id: "step-2", phase: "planned", source: "https://example.no/plan" },
    { id: "step-3", phase: "construction", now: true },
    { id: "e", phase: "completed", date: "2030" },
  ]);
  // A proposal has no year: a Ferdig ahead of one has no date.
  expect(line(normalizeTimeline(steps("proposed* planned completed:2030")))).toBe(
    "proposed* planned completed",
  );
  expect(normalizeTimeline(undefined)).toEqual([{ id: "planned", phase: "planned", now: true }]);
  expect(normalizeTimeline([{ id: "x", phase: "planned" }])).toEqual([
    { id: "x", phase: "planned", now: true },
  ]);
});

test("a project in the old form reads as the same steps, standing as it stood", () => {
  // Every status, with every set of phases it could skip, shelved or not.
  const skips = [[], ["proposed"], ["planned"], ["completed"], ["proposed", "planned"], ["proposed", "completed"], ["proposed", "planned", "completed"]];
  for (const status of statusOrder)
    for (const skippedPhases of skips)
      for (const shelved of [false, true]) {
        const legacy = {
          status,
          shelved,
          year: "2030",
          phaseDates: { proposed: "2005", planned: "2010", construction: "2027" },
          skippedPhases,
          updated: "2026-11-01T10:00:00Z",
        };
        const timeline = timelineFromLegacy(legacy);
        const read = standing(timeline);
        expect(read.status).toBe(status);
        expect(Boolean(read.shelved)).toBe(status === "proposed" && shelved);
        // The year as the old form told it: none for a proposal, nor
        // without Ferdig on its timeline.
        expect(read.year).toBe(
          status === "proposed" || (skippedPhases.includes("completed") && status !== "completed")
            ? ""
            : "2030",
        );
        // Ids are the phases' names; read twice, the same.
        expect(timelineFromLegacy(legacy)).toEqual(timeline);
        expect(normalizeTimeline(timeline)).toEqual(timeline);
      }
  expect(
    timelineFromLegacy({
      status: "construction",
      year: "2029",
      phaseDates: { planned: "2019", construction: "2023-04" },
      skippedPhases: ["proposed"],
      phaseSources: { construction: "https://example.no/start", proposed: "https://example.no/x" },
    }),
  ).toEqual([
    { id: "planned", phase: "planned", date: "2019" },
    {
      id: "construction",
      phase: "construction",
      date: "2023-04",
      source: "https://example.no/start",
      now: true,
    },
    { id: "completed", phase: "completed", date: "2029" },
  ]);
  // Before `skippedPhases`, no proposal was a flag.
  expect(line(timelineFromLegacy({ status: "planned", year: "", noProposal: true }))).toBe(
    "planned* construction completed",
  );
});

test("a shelved proposal in the old form reads as set aside after what it went through", () => {
  // Proposed in 2010, planned from 2017, shelved: the old form could only
  // put planning ahead of it.
  expect(
    line(
      timelineFromLegacy({
        status: "proposed",
        shelved: true,
        phaseDates: { proposed: "2010", planned: "2017-10" },
        skippedPhases: ["completed"],
        updated: "2026-03-01T10:00:00Z",
      }),
    ),
  ).toBe("proposed:2010 planned:2017-10 shelved*");
  // A proposal set aside, nothing more known.
  expect(
    line(
      timelineFromLegacy({
        status: "proposed",
        shelved: true,
        phaseDates: { proposed: "2015-06" },
        updated: "2026-03-01T10:00:00Z",
      }),
    ),
  ).toBe("proposed:2015-06 shelved*");
  // A date still ahead when it was last changed stays ahead.
  expect(
    line(
      timelineFromLegacy({
        status: "proposed",
        shelved: true,
        phaseDates: { proposed: "2015", planned: "2027" },
        updated: "2026-03-01T10:00:00Z",
      }),
    ),
  ).toBe("proposed:2015 shelved* planned:2027");
});

test("a stored row goes by its timeline; what a page sends by the old form's keys", () => {
  const legacy = {
    ...blankProject,
    timeline: undefined,
    status: "construction",
    year: "2030",
    phaseDates: { planned: "2020" },
  } as unknown as Project;
  const migrated = { ...legacy, ...upgradeProject(legacy) };
  // The migration left the old keys beside the timeline: the row reads by it.
  const edited = { ...migrated, phaseDates: { planned: "2021" } } as unknown as Project;
  expect(upgradeProject(edited).timeline.find((step) => step.phase === "planned")?.date).toBe("2020");
  expect(upgradeProject(edited)).not.toHaveProperty("phaseDates");
  // A page loaded before the change sends its edits in them.
  expect(upgradeProject(edited, "legacy").timeline.find((step) => step.phase === "planned")?.date).toBe(
    "2021",
  );
  // A status sent that the timeline doesn't hold is read off it, not kept.
  expect(upgradeProject({ ...migrated, status: "completed", year: "1999" })).toMatchObject({
    status: "construction",
    year: "2030",
  });
});

test("a correction in the old form reads as one to the timeline, over its project's", () => {
  const current = {
    timeline: steps("proposed:2005 planned:2010* construction completed:2030"),
  };
  // As an old page sent it: every phase's date, and what it saw.
  const read = upgradeCorrection(
    {
      status: "construction",
      phaseDates: { proposed: "2005", planned: "2010", construction: "2026" },
      website: "",
    },
    {
      status: "planned",
      phaseDates: { proposed: "2005", planned: "2010" },
      website: "https://example.no",
    },
    current,
  );
  expect(Object.keys(read.changes)).toEqual(["website", "timeline"]);
  const changed = read.changes as unknown as { timeline: PhaseStep[] };
  expect(line(changed.timeline)).toBe("proposed:2005 planned:2010 construction:2026* completed:2030");
  // Its steps are the project's.
  expect(changed.timeline.map((step) => step.id)).toEqual(["s1", "s2", "s3", "s4"]);
  expect(Object.keys(read.base!)).toEqual(["website", "timeline"]);
  // One in the new form stays as it is, but for the old keys.
  expect<unknown>(
    upgradeCorrection({ timeline: current.timeline, year: "2030" }, undefined, current).changes,
  ).toEqual({ timeline: current.timeline });
  expect(upgradeKeys(["status", "year", "website", "phaseDates", "timeline"])).toEqual([
    "timeline",
    "website",
  ]);
  // Ids kept by phase and order; a step it lacked gets one of its own.
  const kept = keepIds(steps("proposed planned shelved* planned"), steps("proposed planned* construction"));
  expect(kept.map((step) => step.id).slice(0, 2)).toEqual(["s1", "s2"]);
  expect(new Set(kept.map((step) => step.id)).size).toBe(4);
});

describe("the migration", () => {
  const dir = mkdtempSync(join(tmpdir(), "planfri-timelines-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  /** A project as the old form stored it. */
  const legacy = (fields: Record<string, unknown>): Record<string, unknown> => ({
    ...blankProject,
    title: "Gammelt prosjekt",
    city: "Oslo",
    district: "Oslo",
    developer: "Oslo kommune",
    description: "Om prosjektet.",
    descriptionSource: "https://example.no/om",
    website: "https://example.no",
    image: "/api/uploads/0123456789abcdef0123456789abcdef",
    geometry: [
      [59.91, 10.75],
      [59.92, 10.75],
      [59.92, 10.76],
    ],
    center: [59.915, 10.755],
    updated: "2026-10-01T10:00:00.000Z",
    timeline: undefined,
    ...fields,
  });

  test("moves projects, suggestions and silences once, keeps the old form a day, then drops it", async () => {
    const client = createClient({ url: `file:${join(dir, "migrate.db")}` });
    await migrate(drizzle(client), { migrationsFolder: "./drizzle" });
    const late = legacy({
      id: "late",
      status: "planned",
      year: "2030",
      phaseDates: { planned: "2016", construction: "2020" },
      phaseSources: { planned: "https://example.no/p", construction: "https://example.no/c" },
    });
    const shelf = legacy({
      id: "shelf",
      status: "proposed",
      shelved: true,
      year: "",
      phaseDates: { proposed: "2010", planned: "2017-10" },
      skippedPhases: ["completed"],
      nowAt: "phase",
    });
    const fresh = { ...legacy({ id: "fresh" }), ...upgradeProject(legacy({ id: "fresh" })) };
    for (const row of [late, shelf, fresh])
      await client.execute({
        sql: "insert into project (id, data) values (?, ?)",
        args: [String(row.id), JSON.stringify(row)],
      });
    await client.execute(
      "insert into user (id, name, email, email_verified, created_at, updated_at) values ('u', 'U', 'u@example.test', 0, 0, 0)",
    );
    const silence = (check: string, fingerprint: string) =>
      client.execute({
        sql: 'insert into check_silence (project_id, "check", fingerprint, created_at) values (?, ?, ?, 0)',
        args: ["late", check, fingerprint],
      });
    // One that held as the project was, one that no longer did, and one
    // that reads no timeline.
    await silence("start-passed", legacyCheckFingerprint(late, "start-passed")!);
    await silence("date-sources", "stale");
    await silence("photo", checkFingerprint(late as unknown as Project, "photo"));
    const suggest = (id: string, data: unknown, projectId: string | null) =>
      client.execute({
        sql: "insert into suggestion (id, kind, project_id, user_id, data, created_at) values (?, ?, ?, 'u', ?, 0)",
        args: [
          id,
          id === "new" ? "project" : "correction",
          projectId,
          JSON.stringify(data),
        ],
      });
    await suggest("new", { project: legacy({ id: "", status: "construction", year: "2029" }) }, null);
    await suggest(
      "fix",
      {
        changes: { status: "construction", phaseDates: { planned: "2016", construction: "2024" } },
        base: { status: "planned", phaseDates: { planned: "2016", construction: "2020" } },
      },
      "late",
    );
    await suggest(
      "done",
      { changes: { year: "2031" }, base: { year: "2030" }, applied: ["year", "website"] },
      "late",
    );

    const start = Date.parse("2026-12-04T12:00:00Z");
    expect(await migrateTimelines(client, start)).toEqual({
      projects: 2,
      suggestions: 3,
      silences: 1,
      tidied: 0,
    });
    const rows = async () =>
      Object.fromEntries(
        (await client.execute("select id, data from project")).rows.map((row) => [
          String(row.id),
          JSON.parse(String(row.data)),
        ]),
      );
    let stored = await rows();
    expect(line(stored.late.timeline)).toBe("proposed planned:2016* construction:2020 completed:2030");
    expect(stored.late).toMatchObject({ status: "planned", year: "2030" });
    expect(stored.late.timeline[1].source).toBe("https://example.no/p");
    expect(line(stored.shelf.timeline)).toBe("proposed:2010 planned:2017-10 shelved*");
    expect(stored.shelf).toMatchObject({ status: "proposed", shelved: true, nowAt: "phase" });
    // The old form stays beside it for the old code, for a day.
    expect(stored.late.phaseDates).toEqual(late.phaseDates);
    expect(stored.fresh).toEqual(fresh);

    // The silence that held holds still; the stale one still doesn't.
    const silences = (
      await client.execute('select "check", fingerprint from check_silence')
    ).rows.map((row) => ({ check: String(row.check), fingerprint: String(row.fingerprint) }));
    const app = upgradeProject(stored.late) as Project;
    expect(silences).toContainEqual({
      check: "start-passed",
      fingerprint: checkFingerprint(app, "start-passed"),
    });
    expect(silences).toContainEqual({ check: "date-sources", fingerprint: "stale" });
    expect(silences).toContainEqual({ check: "photo", fingerprint: checkFingerprint(app, "photo") });
    expect(
      projectChecks(app, start, silences as Parameters<typeof projectChecks>[2]).map(
        (issue) => issue.check,
      ),
    ).not.toContain("start-passed");

    const suggestions = Object.fromEntries(
      (await client.execute("select id, data from suggestion")).rows.map((row) => [
        String(row.id),
        JSON.parse(String(row.data)),
      ]),
    );
    expect(line(suggestions.new.project.timeline)).toBe("proposed planned construction* completed:2029");
    expect(line(suggestions.fix.changes.timeline)).toBe(
      "proposed planned:2016 construction:2024* completed:2030",
    );
    expect(line(suggestions.fix.base.timeline)).toBe(
      "proposed planned:2016* construction:2020 completed:2030",
    );
    // Its steps are the project's.
    expect(suggestions.fix.changes.timeline.map((step: PhaseStep) => step.id)).toEqual(
      stored.late.timeline.map((step: PhaseStep) => step.id),
    );
    expect(suggestions.fix.changes.status).toBe("construction");
    expect(suggestions.done.applied).toEqual(["timeline", "website"]);

    // Again, nothing moves.
    expect(await migrateTimelines(client, start + 3_600_000)).toEqual({
      projects: 0,
      suggestions: 0,
      silences: 0,
      tidied: 0,
    });
    expect(await rows()).toEqual(stored);

    // The old code silences an issue meanwhile, on a row moved already,
    // hashing the old fields it reads there: the next run moves it too.
    await silence("phase-order", legacyCheckFingerprint(stored.late, "phase-order")!);
    expect(await migrateTimelines(client, start + 5_400_000)).toEqual({
      projects: 0,
      suggestions: 0,
      silences: 1,
      tidied: 0,
    });
    const [moved] = (
      await client.execute(`select fingerprint from check_silence where "check" = 'phase-order'`)
    ).rows;
    expect(moved.fingerprint).toBe(checkFingerprint(app, "phase-order"));

    // The old code saves a project meanwhile, through its schema: no
    // timeline. The app reads it as steps; the next run moves it too.
    await client.execute({
      sql: "update project set data = ? where id = 'late'",
      args: [JSON.stringify({ ...late, status: "construction" })],
    });
    const read = await drizzle(client).select().from(projectTable);
    expect(read.find((row) => row.id === "late")?.data).toMatchObject({
      status: "construction",
      timeline: expect.any(Array),
    });
    expect(read.find((row) => row.id === "late")?.data).not.toHaveProperty("phaseDates");
    expect((await migrateTimelines(client, start + 7_200_000)).projects).toBe(1);

    // A day on, the old form goes wherever the timeline stands beside it.
    const tidy = await migrateTimelines(client, start + legacyGrace + 1);
    expect(tidy).toMatchObject({ projects: 0, suggestions: 0, silences: 0 });
    // Two projects, and two corrections' changes and base.
    expect(tidy.tidied).toBe(4);
    stored = await rows();
    for (const data of Object.values(stored)) {
      expect(data).not.toHaveProperty("phaseDates");
      expect(data).not.toHaveProperty("skippedPhases");
      expect(data).not.toHaveProperty("phaseSources");
    }
    expect(line(stored.late.timeline)).toBe("proposed planned:2016 construction:2020* completed:2030");
    const tidied = Object.fromEntries(
      (await client.execute("select id, data from suggestion")).rows.map((row) => [
        String(row.id),
        JSON.parse(String(row.data)),
      ]),
    );
    expect(Object.keys(tidied.fix.changes)).toEqual(["timeline"]);
    expect(await migrateTimelines(client, start + legacyGrace + 2)).toEqual({
      projects: 0,
      suggestions: 0,
      silences: 0,
      tidied: 0,
    });
    client.close();
  });
});
