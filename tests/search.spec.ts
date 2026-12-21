import { expect, test } from "@playwright/test";
import { blankProject } from "../app/lib/data";
import { matchRanges, searchIndex, searchNames, searchProjects } from "../app/lib/search";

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
