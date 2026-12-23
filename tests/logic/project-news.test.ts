import { expect, test } from "bun:test";
import { blankProject, type PhaseStep, type Project } from "../../app/lib/data";
import { projectChanges, standsAnew } from "../../app/lib/project-changes";
import { silenceFor } from "../../app/lib/project-checks";
import { latestPost, standingNews } from "../../app/lib/project-news";
import { answeredTimeline, dueYears, projectQuestion } from "../../app/lib/project-question";
import { withTimeline } from "../../app/lib/timeline";

const step = (phase: PhaseStep["phase"], date?: string, more: Partial<PhaseStep> = {}): PhaseStep => ({
  id: `${phase}${more.shelved ? "-shelved" : ""}`,
  phase,
  ...(date && { date }),
  ...more,
});
const made = (timeline: PhaseStep[], more: Partial<Project> = {}): Project =>
  withTimeline({ ...blankProject, id: "p", title: "Prosjekt", timeline, ...more });
const today = "2026-12-23";
const now = Date.parse(`${today}T12:00:00Z`);

test("a row says when a project came to where it stands, while that's news", () => {
  const news = (timeline: PhaseStep[]) => standingNews(made(timeline), today);
  expect(news([step("planned", "2020"), step("proposed", "2026-12", { shelved: true, now: true })])).toBe("i desember");
  expect(news([step("construction", "2026-11", { now: true })])).toBe("siden november");
  expect(news([step("completed", "2026-10", { now: true })])).toBe("i oktober");
  // Older, dated by its year alone, or by a month still ahead: nothing new.
  expect(news([step("completed", "2026-09", { now: true })])).toBeUndefined();
  expect(news([step("completed", "2026", { now: true })])).toBeUndefined();
  expect(news([step("completed", "2027-01", { now: true })])).toBeUndefined();
  // Over the turn of the year.
  expect(standingNews(made([step("completed", "2026-12", { now: true })]), "2027-02-01")).toBe("i desember");
  // Another year's standing (Tidsreise) isn't the step it's in now, and the server's render without a day says nothing.
  const project = made([step("construction", "2026-11", { now: true })]);
  expect(standingNews({ ...project, status: "completed" }, today)).toBeUndefined();
  expect(standingNews(project, null)).toBeUndefined();
});

test("a row tells the newest post of the last three months", () => {
  const post = (id: string, date: string) => ({ id, title: id, body: "Tekst", date });
  const updates = [post("old", "2026-06-01T10:00:00Z"), post("new", "2026-11-18T10:00:00Z"), post("before", "2026-11-01T10:00:00Z")];
  expect(latestPost({ updates }, today)?.id).toBe("new");
  expect(latestPost({ updates: updates.slice(0, 1) }, today)).toBeUndefined();
  // An event is on the timeline, not news.
  expect(latestPost({ updates: [{ id: "event", title: "Vedtak", date: "2026-12" }] }, today)).toBeUndefined();
});

test("a save's changes are those a follower would call one", () => {
  const before = made([step("planned", "2024", { now: true }), step("construction"), step("completed", "2028")], { budget: 1e9 });
  expect(projectChanges(before, before)).toEqual([]);
  const built = made([step("planned", "2024"), step("construction", "2026-12", { now: true }), step("completed", "2030")], { budget: 1.4e9 });
  expect(projectChanges(before, built)).toEqual([
    { kind: "phase", from: "planned", to: "construction", when: "2026-12" },
    { kind: "year", from: "2028", to: "2030" },
    { kind: "budget", from: 1e9, to: 1.4e9 },
  ]);
  // A figure first known is no change, nor one that reads the same.
  expect(projectChanges({ ...before, budget: undefined, year: "" }, before)).toEqual([]);
  expect(projectChanges(before, { ...before, budget: 1.0001e9 })).toEqual([]);
  // Done: the year isn't told twice.
  const done = made([step("construction", "2024"), step("completed", "2026", { now: true })], { budget: 1e9 });
  expect(projectChanges(before, done).map((change) => change.kind)).toEqual(["phase"]);
});

test("history filled in is no news for those who follow a place", () => {
  expect(standsAnew(made([step("completed", "1995", { now: true })]), now)).toBe(false);
  expect(standsAnew(made([step("completed", undefined, { now: true })]), now)).toBe(false);
  expect(standsAnew(made([step("completed", "2026", { now: true })]), now)).toBe(true);
  expect(standsAnew(made([step("construction", "2025-12", { now: true })]), now)).toBe(true);
  expect(standsAnew(made([step("construction", "2025-11", { now: true })]), now)).toBe(false);
  expect(standsAnew(made([step("planned", undefined, { now: true })]), now)).toBe(true);
});

test("a project whose date has gone by asks about it, once a moderator hasn't settled it", () => {
  const late = made([step("planned", "2020", { now: true }), step("construction", "2024"), step("completed", "2027")]);
  const question = projectQuestion(late, now)!;
  expect(question).toMatchObject({ check: "start-passed", text: "Har byggingen startet?", to: "construction", why: "Byggestart var ventet 2024" });
  expect(projectQuestion(late, now, [silenceFor(late, "start-passed", now)])).toBeUndefined();
  // Yes: it moves on, the date as it was said.
  const yes = made(answeredTimeline(late.timeline, question, { yes: true }, "2026-12"));
  expect(yes.status).toBe("construction");
  expect(yes.timeline.find((one) => one.now)?.date).toBe("2024");
  // Not yet: the step moves, and a Ferdig before it isn't known any more.
  const later = made(answeredTimeline(late.timeline, question, { due: "2028", source: "https://example.no" }, "2026-12"));
  expect(later.status).toBe("planned");
  expect(later.timeline.map((one) => one.date)).toEqual(["2020", "2028", undefined]);
  expect(later.timeline[1].source).toBe("https://example.no");

  const overdue = made([step("construction", "2020", { now: true }), step("completed", "2025")]);
  expect(projectQuestion(overdue, now)).toMatchObject({ check: "overdue", text: "Er det ferdig?", to: "completed" });
  const past = made([step("planned", "2020", { now: true }), step("construction"), step("completed", "2025")]);
  expect(projectQuestion(past, now)).toMatchObject({ check: "finish-passed", text: "Har byggingen startet?", whenDue: "Når ventes det ferdig?" });
  // In its last month: already asked, as what's expected.
  const closing = made([step("construction", "2020", { now: true }), step("completed", "2026")]);
  expect(projectQuestion(closing, now)).toMatchObject({ text: "Er det ferdig?", why: "Ferdig ventes 2026" });
  expect(projectQuestion(closing, Date.parse("2026-11-20T12:00:00Z"))).toBeUndefined();
  // In step with its dates, or shelved: nothing to ask.
  expect(projectQuestion(made([step("construction", "2020", { now: true }), step("completed", "2027")]), now)).toBeUndefined();
  expect(projectQuestion(made([step("proposed", "2010", { shelved: true, now: true })]), now)).toBeUndefined();
  expect(dueYears(today)).toEqual(["2027", "2028", "2029", "2030"]);
  expect(dueYears("2026-06-01")[0]).toBe("2026");
});
