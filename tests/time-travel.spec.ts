import { expect, test } from "@playwright/test";
import type { Project } from "../app/lib/data";
import {
  isOpening,
  isUncertain,
  projectsInYear,
  statusInYear,
  undatedReach,
  yearRange,
  yearsBack,
} from "../app/lib/time-travel";

const now = 2026;

function project(fields: Partial<Project>): Project {
  return {
    id: "p",
    title: "Prosjekt",
    district: "",
    city: "Oslo",
    categories: ["Samferdsel"],
    status: "planned",
    image: "",
    description: "",
    center: [59.91, 10.75],
    geometry: [],
    geometryType: "area",
    year: "",
    updated: "2026-01-01",
    comments: 0,
    developer: "",
    updates: [],
    ...fields,
  };
}

const at = (subject: Project, year: number) => statusInYear(subject, year, now);

test("a fully dated project steps through its phases", () => {
  const subject = project({
    status: "construction",
    phaseDates: { proposed: "2010", planned: "2015-03", construction: "2022" },
    year: "2030",
  });
  expect(at(subject, 2009)).toBeNull();
  expect(at(subject, 2010)).toEqual({ status: "proposed", certain: true, opens: false });
  expect(at(subject, 2016)?.status).toBe("planned");
  expect(at(subject, 2022)?.status).toBe("construction");
  expect(at(subject, now)).toEqual({ status: "construction", certain: true, opens: false });
  // Ferdigstilt from its Ferdig year, opening that year only.
  expect(at(subject, 2029)?.status).toBe("construction");
  expect(at(subject, 2030)).toEqual({ status: "completed", certain: true, opens: true });
  expect(at(subject, 2040)).toEqual({ status: "completed", certain: true, opens: false });
});

test("this year a project is always as it stands now", () => {
  for (const status of ["proposed", "planned", "construction", "completed"] as const)
    expect(at(project({ status, year: "2020" }), now)).toMatchObject({
      status,
      certain: true,
    });
});

test("skipped phases are left out of its steps", () => {
  const subject = project({
    status: "construction",
    skippedPhases: ["proposed", "planned"],
    phaseDates: { construction: "2024" },
    year: "2027",
  });
  expect(at(subject, 2023)).toBeNull();
  expect(at(subject, 2024)?.status).toBe("construction");
  expect(at(subject, 2027)?.opens).toBe(true);
});

test("with no dates, a project goes back a few uncertain years, then isn't there", () => {
  const subject = project({ status: "construction" });
  expect(at(subject, now)).toMatchObject({ status: "construction", certain: true });
  // Some phase may have begun: shown in its earliest, faint.
  expect(at(subject, now - 1)).toMatchObject({ status: "proposed", certain: false });
  expect(at(subject, now - undatedReach)).not.toBeNull();
  expect(at(subject, now - undatedReach - 1)).toBeNull();
});

test("an undated phase between dated ones is uncertain across its gap", () => {
  const subject = project({
    status: "construction",
    skippedPhases: ["proposed"],
    phaseDates: { planned: "2015" },
  });
  expect(at(subject, 2014)).toBeNull();
  expect(at(subject, 2015)).toMatchObject({ status: "planned", certain: true });
  // Building began some time after 2015, by this year.
  expect(at(subject, 2020)).toMatchObject({ status: "planned", certain: false });
  expect(at(subject, now)).toMatchObject({ status: "construction", certain: true });
});

test("ahead, nothing dated keeps a project where it is for a while, then uncertain", () => {
  const subject = project({ status: "planned", phaseDates: { planned: "2020" } });
  expect(at(subject, now + undatedReach - 1)).toMatchObject({
    status: "planned",
    certain: true,
  });
  expect(at(subject, now + undatedReach)).toMatchObject({
    status: "planned",
    certain: false,
  });
});

test("ahead, an undated phase before a dated Ferdig is uncertain until then", () => {
  const subject = project({ status: "planned", phaseDates: { planned: "2020" }, year: "2032" });
  expect(at(subject, now + 1)).toMatchObject({ status: "planned", certain: false });
  expect(at(subject, 2032)).toEqual({ status: "completed", certain: true, opens: true });
});

test("a date passed without the phase starting no longer dates it", () => {
  // Due to be built from 2024, still planned.
  const subject = project({
    status: "planned",
    phaseDates: { planned: "2018", construction: "2024" },
    year: "2030",
  });
  expect(at(subject, 2025)).toMatchObject({ status: "planned", certain: true });
  expect(at(subject, 2027)).toMatchObject({ status: "planned", certain: false });
  expect(at(subject, 2030)).toEqual({ status: "completed", certain: true, opens: true });
});

test("a reached phase dated ahead counts from this year", () => {
  const subject = project({
    status: "construction",
    skippedPhases: ["proposed", "planned"],
    phaseDates: { construction: "2028" },
  });
  expect(at(subject, now - 1)).toBeNull();
  expect(at(subject, now)?.status).toBe("construction");
});

test("a Foreslått project has no Ferdig year, shelved or not", () => {
  const subject = project({
    status: "proposed",
    shelved: true,
    phaseDates: { proposed: "2012" },
    year: "2030",
  });
  expect(at(subject, 2011)).toBeNull();
  expect(at(subject, 2030)).toMatchObject({ status: "proposed", opens: false });
});

test("the slider runs from the earliest date to the last Ferdig year", () => {
  const projects = [
    project({ phaseDates: { planned: "2011" }, year: "2031" }),
    project({ status: "construction", year: "2038" }),
    project({ status: "proposed", year: "2050" }),
  ];
  expect(yearRange(projects, now)).toEqual({ min: 2011, max: 2038 });
  expect(yearRange([project({ phaseDates: { planned: "1919" } })], now)).toEqual({
    min: now - yearsBack,
    max: now,
  });
});

test("projects in a year keep their identity while their status holds", () => {
  const steady = project({ id: "steady", status: "construction", phaseDates: { construction: "2020" }, skippedPhases: ["proposed", "planned"], year: "2040" });
  const opening = project({ id: "opening", status: "construction", phaseDates: { construction: "2020" }, skippedPhases: ["proposed", "planned"], year: "2030" });
  const later = project({ id: "later", status: "planned", phaseDates: { planned: "2025" }, skippedPhases: ["proposed"] });
  const projects = [steady, opening, later];
  // This year, every one is itself.
  expect(projectsInYear(projects, now, now)).toEqual(projects);
  expect(projectsInYear(projects, now, now)[0]).toBe(steady);
  const in2030 = projectsInYear(projects, 2030, now);
  expect(in2030[0]).toBe(steady);
  expect(in2030[1].status).toBe("completed");
  expect(isOpening(in2030[1])).toBe(true);
  expect(isUncertain(in2030[2])).toBe(false);
  // The same copy each time the year comes round.
  expect(projectsInYear(projects, 2030, now)[1]).toBe(in2030[1]);
  // Before it was there, it's left out.
  expect(projectsInYear(projects, 2022, now).map((item) => item.id)).toEqual([
    "steady",
    "opening",
  ]);
});
