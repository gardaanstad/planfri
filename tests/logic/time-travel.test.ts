import { expect, test } from "bun:test";
import type { Project } from "../../app/lib/data";
import { type LegacyTimeline, upgradeProject } from "../../app/lib/timeline";
import {
  doneByYear,
  firstYear,
  isLongDone,
  isOpening,
  isUncertain,
  isYetToCome,
  projectsInYear,
  statusInYear,
  undatedReach,
  yearRange,
  yearScale,
} from "../../app/lib/time-travel";

const now = 2026;

/**
 * A project: its timeline as given, or the usual four phases read from
 * `status`, `year` and the old form's `phaseDates` and `skippedPhases`.
 */
function project(
  fields: Partial<Project> & Pick<LegacyTimeline, "phaseDates" | "skippedPhases">,
): Project {
  return upgradeProject({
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
  });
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

test("the time rail runs from the first railway to the last Ferdig year", () => {
  const projects = [
    project({ phaseDates: { planned: "2011" }, year: "2031" }),
    project({ status: "construction", year: "2038" }),
    project({ status: "proposed", year: "2050" }),
  ];
  expect(yearRange(projects, now)).toEqual({ min: firstYear, max: 2038 });
  expect(yearRange([project({ phaseDates: { planned: "2011" } })], now)).toEqual({ min: firstYear, max: now });
});

test("every year has its place on the time rail, those long gone closer together", () => {
  const scale = yearScale(firstYear, 2040, now);
  for (let year = firstYear; year <= 2040; year++) {
    expect(scale.yearAt(scale.at(year))).toBe(year);
    if (year > firstYear) expect(scale.at(year)).toBeGreaterThan(scale.at(year - 1));
  }
  expect(scale.at(firstYear)).toBe(0);
  expect(scale.at(2040)).toBe(1);
  expect(scale.at(2020) - scale.at(2019)).toBeGreaterThan(5 * (scale.at(1900) - scale.at(1899)));
  // Nothing ahead: this year is its end.
  expect(yearScale(firstYear, now, now).at(now)).toBe(1);
});

test("what's done in a year to come, but not today, is known for it", () => {
  const coming = project({ id: "coming", status: "construction", year: `${now + 3}`, phaseDates: { construction: `${now - 1}` }, skippedPhases: ["proposed", "planned"] });
  const done = project({ id: "done", status: "completed", year: `${now - 3}`, phaseDates: { construction: `${now - 5}` }, skippedPhases: ["proposed", "planned"] });
  const later = projectsInYear([coming, done], now + 5, now);
  expect(later.map(({ status }) => status)).toEqual(["completed", "completed"]);
  expect(later.map(isYetToCome)).toEqual([true, false]);
  // Before it's done it's as it is today, and so is one that was once being built.
  expect(projectsInYear([coming, done], now + 1, now).map(isYetToCome)).toEqual([false, false]);
  expect(projectsInYear([done], now - 4, now).map(isYetToCome)).toEqual([false]);
});

test("what's done is counted by its Ferdig year", () => {
  const done = doneByYear([project({ status: "construction", year: "2030" }), project({ id: "q", status: "construction", year: "2030" }), project({ id: "r", status: "proposed" })]);
  expect([...done]).toEqual([[2030, 2]]);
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

test("a project that went back is in each of its steps in turn", () => {
  // Planned from 2010, set aside in 2015, planned anew from 2022.
  const subject = project({
    timeline: [
      { id: "a", phase: "proposed", date: "2005" },
      { id: "b", phase: "planned", date: "2010" },
      { id: "c", phase: "proposed", shelved: true, date: "2015" },
      { id: "d", phase: "planned", date: "2022", now: true },
      { id: "e", phase: "construction", date: "2027" },
      { id: "f", phase: "completed", date: "2031" },
    ],
  });
  expect(at(subject, 2004)).toBeNull();
  expect(at(subject, 2008)).toEqual({ status: "proposed", certain: true, opens: false });
  expect(at(subject, 2012)?.status).toBe("planned");
  // On the shelf, it reads as Foreslått, set aside.
  expect(at(subject, 2016)).toEqual({
    status: "proposed",
    shelved: true,
    certain: true,
    opens: false,
  });
  expect(at(subject, 2023)).toMatchObject({ status: "planned", certain: true });
  expect(at(subject, now)).toMatchObject({ status: "planned", certain: true });
  expect(at(subject, 2028)?.status).toBe("construction");
  expect(at(subject, 2031)).toEqual({ status: "completed", certain: true, opens: true });
});

test("a project set aside stays on the shelf, with nothing ahead", () => {
  const subject = project({
    timeline: [
      { id: "a", phase: "proposed", date: "2012" },
      { id: "b", phase: "planned", date: "2016" },
      { id: "c", phase: "proposed", shelved: true, date: "2020", now: true },
    ],
  });
  expect(subject).toMatchObject({ status: "proposed", shelved: true, year: "" });
  expect(at(subject, 2018)?.status).toBe("planned");
  expect(at(subject, 2021)).toMatchObject({ status: "proposed", shelved: true });
  expect(at(subject, 2040)).toMatchObject({ status: "proposed", shelved: true, certain: true });
  // The map's copy for a shelved year is shelved; for a planned one, not.
  const [shelf] = projectsInYear([subject], 2021, now);
  expect(shelf).toBe(subject);
  const [planning] = projectsInYear([subject], 2018, now);
  expect(planning).toMatchObject({ status: "planned", shelved: undefined });
});

test("a project rebuilt is done, then planned and built again", () => {
  const subject = project({
    timeline: [
      { id: "a", phase: "construction", date: "1985" },
      { id: "b", phase: "completed", date: "1990" },
      { id: "c", phase: "planned", date: "2021" },
      { id: "d", phase: "construction", date: "2025", now: true },
      { id: "e", phase: "completed", date: "2029" },
    ],
  });
  expect(subject.year).toBe("2029");
  expect(at(subject, 1992)).toMatchObject({ status: "completed", opens: false });
  expect(at(subject, 1990)).toMatchObject({ status: "completed", opens: true });
  expect(at(subject, 2022)?.status).toBe("planned");
  expect(at(subject, 2029)).toMatchObject({ status: "completed", opens: true });
});

test("a project is long done more than two years after its date, or by the year shown", () => {
  const today = new Date();
  const monthsAgo = (months: number) => new Date(Date.UTC(today.getFullYear(), today.getMonth() - months, 1)).toISOString().slice(0, 7);
  const done = (date?: string): Project => ({ ...project({ status: "completed", phaseDates: {} }), timeline: [{ id: "a", phase: "completed", now: true, ...(date && { date }) }] });
  expect(isLongDone(done(monthsAgo(25)))).toBe(true);
  expect(isLongDone(done(monthsAgo(24)))).toBe(false);
  expect(isLongDone(done(`${today.getFullYear() - 2}`))).toBe(false);
  expect(isLongDone(done(`${today.getFullYear() - 3}`))).toBe(true);
  expect(isLongDone(done())).toBe(true);
  expect(isLongDone(done("2010"), 2012)).toBe(false);
  expect(isLongDone(done("2010"), 2013)).toBe(true);
  expect(isLongDone(project({ status: "construction", phaseDates: {}, year: "2010" }))).toBe(false);
});
