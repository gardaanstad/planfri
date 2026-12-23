import { expect, test } from "bun:test";
import { blankProject } from "../../app/lib/data";
import { askedFacts, matchRanges, searchIndex, searchNames, searchProjects } from "../../app/lib/search";
import { withTimeline } from "../../app/lib/timeline";

const projects = [
  { title: "E6 Kvænangsfjellet", city: "Nordreisa", categories: ["Vei"], developer: "Statens vegvesen" },
  { title: "Rv. 70 Oppdølsstranda", city: "Sunndal", categories: ["Vei"], developer: "Statens vegvesen" },
  { title: "Dobbeltspor til Tønsberg", city: "Vestfold", categories: ["Jernbane"], developer: "Bane NOR" },
  { title: "Northern Lights CO₂", city: "Øygarden", categories: ["Energi"], developer: "Equinor" },
  { title: "Tromsøbadet", city: "Tromsø", categories: ["Idrett"], developer: "Tromsø kommune" },
].map((project, index) => ({ ...blankProject, id: `p${index}`, ...project }) as typeof blankProject & { id: string });
const index = searchIndex(projects);
const found = (query: string) => searchProjects(index, query)?.map(({ item }) => item.title);

test("a road is found however its number is written", () => {
  for (const query of ["E6", "e 6", "Europavei 6"]) expect(found(query)).toEqual(["E6 Kvænangsfjellet"]);
  for (const query of ["rv70", "Rv. 70", "riksvei 70"]) expect(found(query)).toEqual(["Rv. 70 Oppdølsstranda"]);
  // Marked as it's written in the title.
  expect(matchRanges("Rv. 70 Oppdølsstranda", "rv70")).toEqual([[0, 6]]);
});

test("small words needn't match, and accents, small figures and a typo don't hide a project", () => {
  expect(found("jernbane i vestfold")).toEqual(["Dobbeltspor til Tønsberg"]);
  expect(found("co2")).toEqual(["Northern Lights CO₂"]);
  expect(found("tromsobadet")).toEqual(["Tromsøbadet"]);
  expect(found("dobeltspor")).toEqual(["Dobbeltspor til Tønsberg"]);
  // Nothing but marks and spaces narrows nothing.
  expect(found(" – ")).toBeUndefined();
  // A small word alone is searched for.
  expect(found("til")).toEqual(["Dobbeltspor til Tønsberg"]);
  expect(searchNames(["Østfold", "Oslo", "Tromsø"], "tromso")).toEqual(["Tromsø"]);
});

test("a search asks for where a project stands and when, not only for names", () => {
  const steps = (status: "planned" | "construction" | "completed", start: string, done: string) =>
    withTimeline({
      timeline: [
        { id: "planned", phase: "planned" as const, ...(status === "planned" && { now: true as const }) },
        { id: "construction", phase: "construction" as const, date: start, ...(status === "construction" && { now: true as const }) },
        { id: "completed", phase: "completed" as const, date: done, ...(status === "completed" && { now: true as const }) },
      ],
    });
  const known = [
    { title: "Fornebubanen", city: "Oslo", categories: ["T-bane"], budget: 3e10, yearEstimates: [{ value: "2025", date: "2018", source: "https://a.no" }], ...steps("construction", "2020", "2029") },
    { title: "E18 Vestkorridoren", city: "Bærum", categories: ["Vei"], budget: 4e10, ...steps("construction", "2021", "2027") },
    { title: "Majorstuen stasjon", city: "Oslo", categories: ["T-bane"], budget: 1e9, ...steps("planned", "2027", "2030") },
    { title: "Undersjøisk 2027-visjon", city: "Bergen", categories: ["Vei"], ...steps("completed", "2010", "2015") },
  ].map((project, index) => ({ ...blankProject, id: `k${index}`, ...project }) as typeof blankProject);
  const index = searchIndex(known);
  const found = (query: string) => searchProjects(index, query)?.map(({ item }) => item.title);
  // The largest first.
  expect(found("under bygging")).toEqual(["E18 Vestkorridoren", "Fornebubanen"]);
  expect(found("Under bygging Oslo")).toEqual(["Fornebubanen"]);
  expect(found("t-bane under planlegging")).toEqual(["Majorstuen stasjon"]);
  // Still being typed.
  expect(found("under byg")).toEqual(["E18 Vestkorridoren", "Fornebubanen"]);
  expect(found("forsin")).toEqual(["Fornebubanen"]);
  // By the year it's done, or its building starts; one named so first.
  expect(found("ferdig 2027")).toEqual(["E18 Vestkorridoren"]);
  expect(found("2027")).toEqual(["Undersjøisk 2027-visjon", "E18 Vestkorridoren"]);
  expect(found("byggestart i 2027")).toEqual(["Majorstuen stasjon"]);
  expect(found("ferdig 2027 oslo")).toEqual([]);
  expect(askedFacts("jernbane under bygging ferdig 2027")).toEqual(["Under bygging", "Ferdig 2027"]);
  expect(askedFacts("lagt på is")).toEqual(["Lagt på is"]);
  // A fact's words aren't marked in names, and a name alone asks for none.
  expect(matchRanges("Undersjøisk", "under bygging")).toEqual([]);
  expect(askedFacts("Fornebubanen")).toEqual([]);
});
