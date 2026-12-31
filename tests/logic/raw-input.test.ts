import { readFileSync } from "node:fs";
import { expect, test } from "bun:test";
import {
  blankProject,
  categoryTree,
  dotZoomOf,
  formatBudget,
  parseBudget,
  type Project,
} from "../../app/lib/data";
import { places } from "../../app/lib/places";
import { asListed } from "../../app/lib/agent-project";
import { changedFields, toDraft } from "../../app/lib/project-draft";
import { photoNotUploaded, readRawInput } from "../../app/lib/raw-input";
import { projectResearch } from "../../app/lib/research-json";
import { seedProjects } from "../../scripts/seed-data";
import { standing } from "../../app/lib/timeline";

/** A new project's form: the usual four phases, "Nå" on Planlegges. */
const blank: Project = { ...blankProject, geometryType: "line" };

const research = {
  planfri: 1,
  title: "Sandbukta – Moss – Såstad",
  categories: ["Jernbane"],
  city: "Østfold",
  district: "Moss",
  status: "construction",
  timeline: { proposed: null, planned: "2014", construction: "2019-06", completed: 2029 },
  skip: ["proposed"],
  events: [
    {
      date: "2019-03",
      title: "Reguleringsplan vedtatt",
      body: "Moss bystyre vedtok planen.",
      source: "https://www.moss.kommune.no/plan",
    },
    { date: "snart", title: "Uten dato" },
  ],
  description: "Nytt dobbeltspor mellom Sandbukta og Såstad.\n\n(Fra Bane NOR)",
  developer: "Bane NOR",
  budget: "4,2 mrd.",
  website: "https://www.banenor.no/prosjekter/moss",
  shape: "line",
  sources: {
    planned: "https://www.banenor.no/historikk",
    Byggestart: "https://www.nrk.no/byggestart",
    description: "https://www.banenor.no/prosjekter/moss",
  },
};

test("research in the first version fills every field it names, dates as the form types them", () => {
  // As copied from the thread: the code fence and words around it too.
  const pasted = `Her er prosjektet:\n\n\`\`\`json\n${JSON.stringify(research, null, 2)}\n\`\`\`\n`;
  const result = readRawInput(pasted, blank);
  if ("error" in result) throw new Error(result.error);
  expect(result.filled).toEqual([
    "title",
    "categories",
    "place",
    "timeline",
    "description",
    "developer",
    "budget",
    "website",
  ]);
  const { patch } = result;
  expect(patch).toMatchObject({
    geometryType: "line",
    title: "Sandbukta – Moss – Såstad",
    categories: ["Samferdsel", "Jernbane"],
    city: "Østfold",
    district: "Moss",
    developer: "Bane NOR",
    budget: 4_200_000_000,
    website: "https://www.banenor.no/prosjekter/moss",
    descriptionSource: "https://www.banenor.no/prosjekter/moss",
  });
  // Each date and source on its phase's step, "Nå" on the status's, the
  // phase it skips off the line.
  expect(patch.timeline).toEqual([
    {
      id: "planned",
      phase: "planned",
      date: "2014",
      source: "https://www.banenor.no/historikk",
    },
    {
      id: "construction",
      phase: "construction",
      date: "06.2019",
      source: "https://www.nrk.no/byggestart",
      now: true,
    },
    { id: "completed", phase: "completed", date: "2029" },
  ]);
  expect(standing(patch.timeline!)).toEqual({
    status: "construction",
    shelved: undefined,
    year: "2029",
  });
  expect(patch.description).toContain("(Fra Bane NOR)");
  expect(
    patch.updates?.map(({ title, date, body, sourceUrl }) => ({
      title,
      date,
      body,
      sourceUrl,
    })),
  ).toEqual([
    {
      title: "Reguleringsplan vedtatt",
      date: "03.2019",
      body: "Moss bystyre vedtok planen.",
      sourceUrl: "https://www.moss.kommune.no/plan",
    },
  ]);
  expect(result.warnings).toEqual([
    "Hendelsen «Uten dato» mangler en dato den kan bruke",
  ]);
});

test("research leaves what it doesn't name, and adds only new events", () => {
  const draft: Project = {
    ...blank,
    title: "Eget navn",
    description: "Skrevet for hånd.",
    timeline: blank.timeline.map((step) =>
      step.phase === "proposed" ? { ...step, date: "1996" } : step,
    ),
    updates: [
      { id: "post", title: "Nyhet", body: "Tekst", date: "2024-01-01T00:00:00Z" },
      { id: "m-1", title: "Reguleringsplan vedtatt", date: "03.2019" },
    ],
  };
  const result = readRawInput(
    JSON.stringify({
      timeline: { Byggestart: "6.2019" },
      events: [
        {
          date: "2019-03",
          title: "reguleringsplan vedtatt",
          description: "Vedtatt i bystyret.",
          sourceUrl: "https://example.no/vedtak",
        },
        { date: 2021, title: "Kontrakt signert", source: "http://example.no" },
      ],
    }),
    draft,
  );
  if ("error" in result) throw new Error(result.error);
  expect(result.filled).toEqual(["timeline"]);
  expect(result.patch.title).toBeUndefined();
  expect(result.patch.description).toBeUndefined();
  // Nothing drawn: it starts as research says; the drawing is never changed.
  expect(readRawInput('{"shape": "trasé"}', blank)).toHaveProperty("error");
  const drawn = readRawInput('{"title": "Ny", "shape": "line"}', {
    ...blank,
    geometryType: "area",
    geometry: [[59, 10]],
  });
  expect(drawn).not.toHaveProperty("patch.geometryType");
  expect(result.patch.timeline?.map((step) => step.date)).toEqual([
    "1996",
    undefined,
    "06.2019",
    undefined,
  ]);
  expect(result.patch.updates?.map((update) => update.title)).toEqual([
    "Nyhet",
    "Reguleringsplan vedtatt",
    "Kontrakt signert",
  ]);
  // One there already gets the text and source it lacked, keeping its name.
  expect(result.patch.updates?.[1]).toMatchObject({
    id: "m-1",
    body: "Vedtatt i bystyret.",
    sourceUrl: "https://example.no/vedtak",
  });
  expect(result.patch.updates?.[2]?.sourceUrl).toBeUndefined();
  expect(result.warnings).toEqual([
    "Kilden til «Kontrakt signert» må være en https-lenke: http://example.no",
  ]);
});

test("research corrects an event by its id, and leaves the others as they are", () => {
  const project: Project = {
    ...blank,
    id: "p",
    title: "Markveien",
    updates: [
      { id: "post", title: "Nyhet", body: "Tekst", date: "2024-01-01T00:00:00Z" },
      { id: "m-1", title: "Planforslaget lagt ut", date: "2024-04", body: "Seks uker.", sourceUrl: "https://example.no/a" },
      { id: "m-2", title: "Planforslaget sendt", date: "2025-07", body: "To alternativer.", sourceUrl: "https://example.no/a" },
      { id: "m-3", title: "Høring", date: "2024-04", consultation: { deadline: "2024-05-20" } },
    ],
  };
  const draft = toDraft(project);
  const events = projectResearch(project).events as Record<string, unknown>[];
  expect(events.map((event) => event.id)).toEqual(["m-1", "m-2"]);
  const read = (list: unknown[]) => {
    const result = readRawInput(JSON.stringify({ planfri: 2, title: "Markveien", events: list }), draft);
    if ("error" in result) throw new Error(result.error);
    return result;
  };
  const byId = (list: unknown[]) => Object.fromEntries((read(list).patch.updates ?? []).map((update) => [update.id, update]));

  // As they are, they change nothing.
  expect(read(events).patch.updates).toBeUndefined();

  // Another date in the same year, with the page that says so; the text the page doesn't have goes.
  const source = "https://example.no/saken";
  const redated = byId([{ id: "m-2", date: "2025-06", title: "Planforslaget sendt", source }]);
  expect(Object.keys(redated)).toEqual(["post", "m-1", "m-2", "m-3"]);
  expect(redated["m-2"]).toEqual({ id: "m-2", title: "Planforslaget sendt", date: "06.2025", body: undefined, sourceUrl: source });
  for (const id of ["m-1", "m-3"]) expect(redated[id]).toEqual(draft.updates.find((update) => update.id === id)!);

  // Another year or name is the same event still, and a new one may take the name it had.
  const renamed = read([
    { ...events[1], date: "2026", title: "Planforslaget til bystyret" },
    { date: "2025", title: "Planforslaget sendt" },
  ]).patch.updates!;
  expect(renamed.map(({ title, date }) => [title, date])).toEqual([
    ["Nyhet", "2024-01-01T00:00:00Z"],
    ["Planforslaget lagt ut", "04.2024"],
    ["Planforslaget til bystyret", "2026"],
    ["Høring", "04.2024"],
    ["Planforslaget sendt", "2025"],
  ]);

  // Without its id it only fills in what's lacking; a date or a source it can't use changes nothing.
  expect(read([{ date: "2025-06", title: "Planforslaget sendt", source }]).patch.updates).toBeUndefined();
  const unclear = read([{ ...events[1], date: "i sommer" }, { ...events[0], source: "http://example.no" }]);
  expect(unclear.patch.updates).toBeUndefined();
  expect(unclear.warnings).toHaveLength(2);
});

test("an address's point places a new project as a dot, which needs no drawing", () => {
  const result = readRawInput(
    JSON.stringify({
      planfri: 2,
      title: "Kirkegata 3",
      categories: ["Bolig"],
      shape: "line",
      address: "Kirkegata 3, 1530 Moss",
      point: [59.43578, 10.66024],
    }),
    blank,
  );
  if ("error" in result) throw new Error(result.error);
  expect(result.filled).toContain("geometry");
  expect(result.address).toBe("Kirkegata 3, 1530 Moss");
  // The spot alone, a dot at every zoom, whatever the shape said.
  expect(result.patch.geometryType).toBe("area");
  expect(result.patch.geometry).toEqual([[59.43578, 10.66024]]);
  expect(result.patch.center).toEqual([59.43578, 10.66024]);
  expect(dotZoomOf({ ...blank, ...result.patch } as Project)).toBe(Infinity);
  // Drawn already, or outside Norway: the drawing stays as it is.
  const drawn = readRawInput('{"title": "Ny", "point": [59.4, 10.6]}', {
    ...blank,
    geometry: [[59, 10], [59.1, 10.1]],
  });
  expect(drawn).not.toHaveProperty("patch.geometry");
  const abroad = readRawInput('{"title": "Ny", "point": [48.85, 2.35]}', blank);
  if ("error" in abroad) throw new Error(abroad.error);
  expect(abroad.patch.geometry).toBeUndefined();
  expect(abroad.warnings).toEqual(["Punktet er ikke i Norge; tegn prosjektet i kartet"]);
});

test("a drawing the research script built fills the map; one not built yet only warns", () => {
  const line = [
    [62.2, 9.3],
    [62.21, 9.3],
    [62.22, 9.31],
  ];
  const result = readRawInput(
    JSON.stringify({
      planfri: 2,
      title: "Testbanen",
      drawing: { name: "Testbanen", kind: "rail" },
      shape: "line",
      geometry: line,
    }),
    { ...blank, geometryType: "area" },
  );
  if ("error" in result) throw new Error(result.error);
  expect(result.filled).toEqual(["title", "geometry"]);
  expect(result.patch).toMatchObject({ geometry: line, geometryType: "line" });
  expect(result.patch.center![0]).toBeCloseTo(62.21, 5);
  expect(result.warnings).toEqual([]);

  // Over a drawing the project has, it says so; a dot it replaces quietly.
  const over = readRawInput(JSON.stringify({ shape: "line", geometry: line }), {
    ...blank,
    geometry: [[59, 10], [59.1, 10.1]],
  });
  if ("error" in over) throw new Error(over.error);
  expect<unknown>(over.patch.geometry).toEqual(line);
  expect(over.warnings).toEqual(["Erstatter tegningen prosjektet har"]);
  const dot = readRawInput(JSON.stringify({ shape: "area", geometry: [...line, [62.2, 9.31]] }), {
    ...blank,
    geometryType: "area",
    geometry: [[62.2, 9.3]],
  });
  if ("error" in dot) throw new Error(dot.error);
  expect(dot.patch.geometryType).toBe("area");
  expect(dot.warnings).toEqual([]);

  // The spec alone, or a drawing without its shape, or abroad.
  const unbuilt = readRawInput('{"title": "Ny", "drawing": {"osm": "r1"}}', blank);
  if ("error" in unbuilt) throw new Error(unbuilt.error);
  expect(unbuilt.patch.geometry).toBeUndefined();
  expect(unbuilt.warnings).toEqual(["Tegningen er ikke laget ennå; kjør research-skriptets check"]);
  for (const [raw, warning] of [
    [{ title: "Ny", geometry: line }, "Tegningen sier ikke om den er en trasé eller et område"],
    [{ title: "Ny", shape: "line", geometry: [[48.85, 2.35], [48.86, 2.35]] }, "Tegningen er ikke gyldig; tegn prosjektet i kartet"],
    [{ title: "Ny", shape: "area", geometry: line.slice(0, 2) }, "Tegningen er ikke gyldig; tegn prosjektet i kartet"],
  ] as const) {
    const read = readRawInput(JSON.stringify(raw), blank);
    if ("error" in read) throw new Error(read.error);
    expect(read.patch.geometry).toBeUndefined();
    expect(read.warnings).toEqual([warning]);
  }
});

test("research adds consultations with their deadlines, and updates one it knows", () => {
  const draft: Project = {
    ...blank,
    updates: [
      {
        id: "m-h",
        title: "Planprogram på høring",
        date: "01.11.2026",
        consultation: { deadline: "2026-12-01" },
      },
    ],
  };
  const result = readRawInput(
    JSON.stringify({
      planfri: 1,
      consultations: [
        {
          title: "planprogram på høring",
          opened: "2026-11-01",
          deadline: "15.1.2027",
          by: "Oslo kommune",
          url: "https://www.oslo.kommune.no/horing",
        },
        {
          title: "Detaljregulering av stasjonen",
          opened: "2026-11",
          deadline: "2027-02-01",
          url: "https://example.no/regulering",
          body: "Planforslaget er lagt ut til offentlig ettersyn.",
        },
        { title: "Uten frist", url: "https://example.no/x" },
        { title: "Uten lenke", opened: "2026-11-20", deadline: "2027-01-10" },
      ],
    }),
    draft,
  );
  if ("error" in result) throw new Error(result.error);
  expect(result.filled).toEqual(["timeline"]);
  expect(result.patch.updates).toEqual([
    {
      id: "m-h",
      title: "Planprogram på høring",
      date: "01.11.2026",
      sourceUrl: "https://www.oslo.kommune.no/horing",
      consultation: { deadline: "2027-01-15", by: "Oslo kommune" },
    },
    expect.objectContaining({
      title: "Detaljregulering av stasjonen",
      date: "11.2026",
      body: "Planforslaget er lagt ut til offentlig ettersyn.",
      sourceUrl: "https://example.no/regulering",
      consultation: { deadline: "2027-02-01" },
    }),
    expect.objectContaining({
      title: "Uten lenke",
      date: "20.11.2026",
      consultation: { deadline: "2027-01-10" },
    }),
  ]);
  expect(result.warnings).toEqual([
    "Høringen «Uten frist» mangler en frist den kan bruke",
    "Høringen «Uten lenke» mangler lenke",
  ]);
});

test("research says what it couldn't use, in Norwegian names too", () => {
  const result = readRawInput(
    JSON.stringify({
      status: "Under bygging",
      categories: ["Bane", "Vei", "Energi"],
      skip: ["Under bygging", "Ferdig"],
      timeline: { start: "2020", planlagt: "13.2020" },
      website: "http://example.no",
      sources: { åpning: "https://example.no", tidspunkt: "https://example.no" },
    }),
    blank,
  );
  if ("error" in result) throw new Error(result.error);
  expect(standing(result.patch.timeline!).status).toBe("construction");
  expect(result.patch.categories).toEqual(["Samferdsel", "Vei", "Annet"]);
  // Ferdig comes off; the phase it's in can't.
  expect(result.patch.timeline?.map((step) => step.phase)).toEqual([
    "proposed",
    "planned",
    "construction",
  ]);
  expect(result.patch.website).toBeUndefined();
  expect(result.warnings).toEqual([
    "Kjenner ikke kategorien «Bane»",
    "Kjenner ikke fasen «start»",
    "Forstod ikke datoen «13.2020» for Planlegges",
    "Kan ikke ta bort fasen «Under bygging»",
    "Tidslinjen har ingen Ferdig å gi kilden: https://example.no",
    "Vet ikke hva kilden «tidspunkt» gjelder",
    "Lenken må være https: http://example.no",
  ]);
});

test("research lists the timeline's steps in order, a phase as often as it came", () => {
  const source = "https://example.no/historikk";
  const result = readRawInput(
    JSON.stringify({
      planfri: 2,
      timeline: [
        { phase: "proposed", date: "2005", source },
        { phase: "Planlegges", date: "2010-03", source },
        { phase: "shelved", date: "2015", source },
        { phase: "planned", date: "2022", source, now: true },
        { phase: "construction" },
        { phase: "completed", date: 2031, source },
      ],
      sources: { description: "https://example.no/om" },
    }),
    blank,
  );
  if ("error" in result) throw new Error(result.error);
  expect(result.warnings).toEqual([]);
  expect(result.filled).toEqual(["timeline", "description"]);
  const steps = result.patch.timeline!;
  expect(steps.map(({ phase, date, shelved, now }) => ({ phase, date, shelved, now }))).toEqual([
    { phase: "proposed", date: "2005", shelved: undefined, now: undefined },
    { phase: "planned", date: "03.2010", shelved: undefined, now: undefined },
    { phase: "proposed", date: "2015", shelved: true, now: undefined },
    { phase: "planned", date: "2022", shelved: undefined, now: true },
    { phase: "construction", date: undefined, shelved: undefined, now: undefined },
    { phase: "completed", date: "2031", shelved: undefined, now: undefined },
  ]);
  expect(steps.every((step, index) => index === 4 || step.source === source)).toBe(true);
  // The form's steps keep their ids, in order of their phase.
  expect(steps.map((step) => step.id).slice(0, 2)).toEqual(["proposed", "planned"]);
  expect(new Set(steps.map((step) => step.id)).size).toBe(steps.length);
  expect(standing(steps)).toEqual({ status: "planned", shelved: undefined, year: "2031" });
});

test("a timeline that doesn't say where it is now goes by its status, else by its dates", () => {
  const timeline = [
    { phase: "proposed", date: "2005" },
    { phase: "planned", date: "2010" },
    { phase: "construction", date: "2090" },
  ];
  const by = (extra: object) => {
    const result = readRawInput(JSON.stringify({ planfri: 2, timeline, ...extra }), blank);
    if ("error" in result) throw new Error(result.error);
    return result;
  };
  expect(standing(by({ status: "proposed" }).patch.timeline!).status).toBe("proposed");
  // The last whose date has gone by, said to be a guess.
  const guessed = by({});
  expect(standing(guessed.patch.timeline!).status).toBe("planned");
  expect(guessed.warnings).toEqual(["Tidslinjen sa ikke hvor prosjektet er nå (now)"]);
  // Set aside, by its Norwegian name.
  const shelved = by({
    timeline: [{ phase: "Foreslått", date: "2012" }, { phase: "lagt på is", now: true }],
  });
  expect(standing(shelved.patch.timeline!)).toEqual({
    status: "proposed",
    shelved: true,
    year: "",
  });
});

test("a timeline's steps Planfri can't use are left out, with what was wrong", () => {
  const result = readRawInput(
    JSON.stringify({
      planfri: 2,
      timeline: [
        { phase: "idé", date: "2001", now: true },
        { phase: "tunnel", date: "2004" },
        { phase: "planned", date: "våren 2010", source: "http://example.no" },
      ],
    }),
    blank,
  );
  if ("error" in result) throw new Error(result.error);
  expect(result.patch.timeline?.map(({ phase, date, source, now }) => ({ phase, date, source, now }))).toEqual([
    { phase: "proposed", date: "2001", source: undefined, now: true },
    { phase: "planned", date: undefined, source: undefined, now: undefined },
  ]);
  expect(result.warnings).toEqual([
    "Kjenner ikke fasen «tunnel»",
    "Forstod ikke datoen «våren 2010» for Planlegges",
    "Kilden må være en https-lenke: http://example.no",
  ]);
  // Nothing it could use: what was wrong first.
  expect(readRawInput('{"planfri": 2, "timeline": [{"phase": "x"}]}', blank)).toEqual({
    error: "Kjenner ikke fasen «x»",
  });
  expect(readRawInput('{"planfri": 3, "title": "Fremtidig"}', blank)).toEqual({
    error: "Formatet er nyere enn denne versjonen av Planfri",
  });
});

test("a budget reads as typed, and shows rounded or exact", () => {
  expect(parseBudget("")).toBeUndefined();
  expect(parseBudget("4,2 mrd.")).toBe(4_200_000_000);
  expect(parseBudget("1.5 milliarder kroner")).toBe(1_500_000_000);
  expect(parseBudget("850 mill. kr")).toBe(850_000_000);
  expect(parseBudget("4200 MNOK")).toBe(4_200_000_000);
  expect(parseBudget("1 200 000 000")).toBe(1_200_000_000);
  // Too small to be a budget: the unit left off.
  expect(parseBudget("850")).toBeNaN();
  expect(parseBudget("mange penger")).toBeNaN();
  const space = /\s/g;
  expect(formatBudget(4_235_000_000).replace(space, " ")).toBe("4,2 mrd. kr");
  expect(formatBudget(4_235_000_000, true).replace(space, " ")).toBe("4,235 mrd.");
  expect(formatBudget(850_000_000).replace(space, " ")).toBe("850 mill. kr");
  expect(formatBudget(350_000).replace(space, " ")).toBe("350 000 kr");
  // What the editor writes out reads back the same.
  for (const kroner of [4_235_000_000, 850_000_000, 2_500_000, 350_000])
    expect(parseBudget(formatBudget(kroner, true))).toBe(kroner);
});

test("an estimated budget reads as its figure", () => {
  for (const budget of ["Est. 53,2 mrd. kr", "ca. 53,2 mrd.", "Anslått 53,2 mrd."]) {
    const result = readRawInput(JSON.stringify({ planfri: 1, budget }), blank);
    if ("error" in result) throw new Error(result.error);
    expect(result.patch.budget).toBe(53_200_000_000);
    expect(result.warnings).toEqual([]);
  }
});

test("text without project data fills nothing", () => {
  for (const pasted of ["", "Dobbeltspor Moss", "{ ikke json", '{"sources": []}', "[1, 2]"])
    expect(readRawInput(pasted, blank)).toHaveProperty("error");
  expect(readRawInput('{"planfri": 3, "title": "Fra fremtiden"}', blank)).toEqual({
    error: "Formatet er nyere enn denne versjonen av Planfri",
  });
});

test("the research skill lists every category and county, and nothing else", () => {
  const skill = readFileSync(".agents/skills/research/SKILL.md", "utf8");
  const listed = (heading: string) => {
    // The paragraph or list after the heading, up to the next blank line.
    const start = skill.indexOf(heading) + heading.length;
    const from = start + (skill.slice(start).length - skill.slice(start).trimStart().length);
    const section = skill.slice(from, skill.indexOf("\n\n", from));
    return [...section.matchAll(/`([^`]+)`/g)].map((match) => match[1]);
  };
  expect(listed("Categories (main: subcategories):")).toEqual(
    categoryTree.flatMap((node) => [node.name, ...node.subcategories]),
  );
  expect(listed("Counties (since 2024")).toEqual(
    places.filter((place) => place.kind === "county").map((place) => place.name),
  );
});

test("names the programme a project is a section of, and projects related to it, by title", () => {
  const programme = { ...blank, id: "p-ic", title: "InterCity Vestfoldbanen", programme: true };
  const station = { ...blank, id: "p-station", title: "Ny Moss stasjon" };
  const other = { ...blank, id: "p-other", title: "Fornebubanen" };
  const projects = [programme, station, other];
  const result = readRawInput(
    JSON.stringify({
      planfri: 1,
      partOf: "intercity vestfoldbanen",
      related: ["Ny Moss stasjon", "p-other", "Finnes ikke"],
    }),
    blank,
    projects,
  );
  if ("error" in result) throw new Error(result.error);
  expect(result.patch.partOf).toBe("p-ic");
  expect(result.patch.related).toEqual(["p-station", "p-other"]);
  expect(result.filled).toEqual(["partOf", "related"]);
  expect(result.warnings).toEqual(["Fant ikke prosjektet «Finnes ikke» på Planfri"]);
  // Only a programme can hold sections.
  const notOne = readRawInput('{"partOf": "Fornebubanen", "title": "Ny"}', blank, projects);
  if ("error" in notOne) throw new Error(notOne.error);
  expect(notOne.patch.partOf).toBeUndefined();
  expect(notOne.warnings).toEqual(["«Fornebubanen» er ikke et program"]);
  // A new project can be a programme; an existing one can't become one.
  const whole = readRawInput('{"title": "E39 Ferjefri", "programme": true}', blank, projects);
  if ("error" in whole) throw new Error(whole.error);
  expect(whole.patch.programme).toBe(true);
  const existing = readRawInput('{"title": "X y z", "programme": true}', { ...blank, id: "p-x" });
  if ("error" in existing) throw new Error(existing.error);
  expect(existing.patch.programme).toBeUndefined();
});

test("a programme names its sections in order, by title", () => {
  const a = { ...blank, id: "p-a", title: "Drammen – Kobbervikdalen" };
  const b = { ...blank, id: "p-b", title: "Holm – Holmestrand – Nykirke" };
  const whole = { ...blank, id: "p-ic", title: "InterCity", programme: true };
  const projects = [a, b, whole];
  const result = readRawInput(
    JSON.stringify({
      planfri: 1,
      programme: true,
      title: "InterCity Vestfoldbanen",
      sections: ["Holm – Holmestrand – Nykirke", "drammen – kobbervikdalen", "InterCity"],
    }),
    blank,
    projects,
  );
  if ("error" in result) throw new Error(result.error);
  expect(result.patch.sections).toEqual(["p-b", "p-a"]);
  expect(result.warnings).toEqual(["«InterCity» kan ikke være en delstrekning"]);
  // A project that isn't a programme has none.
  const plain = readRawInput('{"title": "Ny", "sections": ["Drammen – Kobbervikdalen"]}', blank, projects);
  if ("error" in plain) throw new Error(plain.error);
  expect(plain.patch.sections).toBeUndefined();
  expect(plain.warnings).toEqual(["Bare et program har delstrekninger"]);
});

test("research carries earlier budgets and years, with their sources", () => {
  const result = readRawInput(
    JSON.stringify({
      planfri: 1,
      budget: "7,8 mrd.",
      estimates: {
        budget: [
          { value: "4,2 mrd.", date: "2017", source: "https://www.banenor.no/a" },
          { value: "5,3 mrd.", date: "2020-06", source: "https://www.banenor.no/b" },
          { value: "mye", date: "2021", source: "https://www.banenor.no/c" },
        ],
        ferdig: [{ value: "2025", date: "6.2017", source: "https://www.banenor.no/a" }],
      },
    }),
    blank,
  );
  if ("error" in result) throw new Error(result.error);
  expect(result.filled).toEqual(["timeline", "budget"]);
  // Dates as the form types them.
  expect(result.patch.budgetEstimates).toEqual([
    { value: 4_200_000_000, date: "2017", source: "https://www.banenor.no/a" },
    { value: 5_300_000_000, date: "06.2020", source: "https://www.banenor.no/b" },
  ]);
  expect(result.patch.yearEstimates).toEqual([
    { value: "2025", date: "06.2017", source: "https://www.banenor.no/a" },
  ]);
  expect(result.warnings).toHaveLength(1);
});

test("a project written as research reads back as it is, every value with its page", () => {
  const all = seedProjects.map((project) => asListed(project, seedProjects));
  for (const project of seedProjects) {
    const draft = toDraft(project);
    const research = projectResearch(project, all);
    expect(research.project).toBe(project.id);
    const read = readRawInput(JSON.stringify(research), draft, all);
    if ("error" in read) throw new Error(`${project.id}: ${read.error}`);
    expect(read.warnings, project.id).toEqual([]);
    expect(changedFields({ ...draft, ...read.patch }, project), project.id).toEqual([]);
  }
});

test("research adds photos and orders them, the first the cover, keeping those it leaves out", () => {
  const project = {
    ...blank,
    id: "p",
    title: "Nordbybanen",
    image: "/images/bjorvika.jpg",
    imageCredit: "HAV Eiendom",
    images: [{ src: "/images/park.jpg", alt: "Parken", credit: "Oslo kommune" }],
  };
  const upload = "a".repeat(32);
  const result = readRawInput(
    JSON.stringify({
      planfri: 2,
      photos: [
        {
          url: `https://www.planfri.no/api/uploads/${upload}`,
          source: "https://www.banenor.no/nordbybanen/",
          credit: "Trond Isaksen / Bane NOR",
          date: "2024-05",
          alt: "Anlegget ved Nordby",
        },
        { url: "https://www.planfri.no/images/bjorvika.jpg" },
        { url: "https://www.banenor.no/bilde.jpg", source: "https://www.banenor.no/", credit: "Bane NOR" },
      ],
    }),
    project,
  );
  if ("error" in result) throw new Error(result.error);
  expect(result.filled).toEqual(["photos"]);
  // The new photo is the cover; the old cover follows with its credit, and the photo left out after it.
  expect(result.patch.image).toBe(`/api/uploads/${upload}`);
  expect(result.patch.imageCredit).toBe("Trond Isaksen / Bane NOR");
  expect(result.patch.imageSource).toBe("https://www.banenor.no/nordbybanen/");
  expect(result.patch.imageDate).toBe("2024-05");
  expect(result.patch.images).toEqual([
    { src: "/images/bjorvika.jpg", alt: "Nordbybanen", credit: "HAV Eiendom" },
    { src: "/images/park.jpg", alt: "Parken", credit: "Oslo kommune" },
  ]);
  // A photo not on Planfri yet is the research script's to upload.
  expect(result.warnings).toEqual([`${photoNotUploaded}: https://www.banenor.no/bilde.jpg`]);

  // Named as they are, in the order they are, they change nothing.
  const research = projectResearch(project, [], "https://www.planfri.no");
  expect(research.photos).toEqual([
    { url: "https://www.planfri.no/images/bjorvika.jpg", credit: "HAV Eiendom" },
    { url: "https://www.planfri.no/images/park.jpg", credit: "Oslo kommune", alt: "Parken" },
  ]);
  const again = readRawInput(JSON.stringify({ planfri: 2, title: "Nordbybanen", photos: research.photos }), project);
  if ("error" in again) throw new Error(again.error);
  expect(again.filled).not.toContain("photos");
});

test("a drawing may go abroad, but begins in Norway", () => {
  const cable = (geometry: unknown) =>
    readRawInput(JSON.stringify({ planfri: 2, title: "NorNed", shape: "line", geometry }), blank);
  expect(cable([[58.28, 6.86], [53.44, 6.86]])).toHaveProperty("patch.geometry", [[58.28, 6.86], [53.44, 6.86]]);
  expect(cable([[53.5, 6.86], [53.44, 6.86]])).not.toHaveProperty("patch.geometry");
  expect(cable([[58.28, 6.86], ["x", 6.86]])).not.toHaveProperty("patch.geometry");
});
