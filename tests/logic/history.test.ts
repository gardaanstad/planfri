import { expect, test } from "bun:test";
import { budgetDrift, budgetDriftText, figureHistory, yearDrift, yearDriftText } from "../../app/lib/drift";

test("drift reads from estimates and recorded changes as one history", () => {
  const space = /\s/g;
  const project = {
    budget: 7_800_000_000,
    budgetEstimates: [
      { value: 4_200_000_000, date: "2022", source: "https://example.no/a" },
    ],
    recorded: {
      budget: [
        { value: 4_200_000_000, at: "2026-02-01T00:00:00.000Z" },
        { value: 7_800_000_000, at: "2026-06-01T00:00:00.000Z", via: "kari" },
      ],
      year: [],
    },
    status: "construction" as const,
    year: "2029",
    yearEstimates: [
      { value: "2025", date: "2019", source: "https://example.no/b" },
      { value: "2027", date: "2023-04", source: "https://example.no/c" },
    ],
  };
  const budget = budgetDrift(project)!;
  // The same figure recorded later joins the hand-entered one.
  expect(budget.figures.map((figure) => figure.value)).toEqual([
    4_200_000_000, 7_800_000_000,
  ]);
  expect(budget.figures[1].via).toBe("kari");
  expect(budgetDriftText(budget)?.replace(space, " ")).toBe("+86 % siden 2022");
  expect(yearDriftText(yearDrift(project)!)).toBe("først 2025");
  // Back where it began, or never changed: nothing to say.
  expect(
    budgetDriftText(
      figureHistory(5e8, [{ value: 5e8, date: "2020", source: "https://x.no" }], [
        { value: 6e8, at: "2026-01-01T00:00:00.000Z" },
        { value: 5e8, at: "2026-02-01T00:00:00.000Z" },
      ])!,
    ),
  ).toBeUndefined();
  expect(budgetDrift({ budget: 5e8 })).toBeUndefined();
  // A smaller budget says so.
  expect(
    budgetDriftText(
      budgetDrift({
        budget: 180_000_000,
        budgetEstimates: [
          { value: 240_000_000, date: "2023", source: "https://x.no" },
        ],
      })!,
    )?.replace(space, " "),
  ).toBe("−25 % siden 2023");
  // A proposal has no year to drift.
  expect(yearDrift({ ...project, status: "proposed" })).toBeUndefined();
});
