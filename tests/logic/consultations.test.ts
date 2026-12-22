import { expect, test } from "bun:test";
import type { ProjectUpdate } from "../../app/lib/data";
import { consultationState, daysLeftText, formatDay, osloDay } from "../../app/lib/consultations";

function consultation(
  id: string,
  opened: string,
  deadline: string,
): ProjectUpdate {
  return {
    id,
    title: "Reguleringsplan på høring",
    date: opened,
    sourceUrl: "https://example.org/horing",
    consultation: { deadline, by: "Oslo kommune" },
  };
}

test("a consultation is open through its deadline day in Norwegian time", () => {
  const update = consultation("c", "2026-11-20", "2027-01-15");
  expect(consultationState(update, "2026-11-19")).toBe("upcoming");
  expect(consultationState(update, "2026-11-20")).toBe("open");
  expect(consultationState(update, "2027-01-15")).toBe("open");
  expect(consultationState(update, "2027-01-16")).toBe("closed");
  // 23:30 UTC on the 15th is already the 16th in Oslo.
  expect(osloDay(Date.parse("2027-01-15T23:30:00Z"))).toBe("2027-01-16");
  expect(osloDay(Date.parse("2027-01-15T22:30:00Z"))).toBe("2027-01-15");
  // Opened in a month: open from its first day.
  expect(consultationState({ ...update, date: "2026-11" }, "2026-11-01")).toBe(
    "open",
  );
  expect(daysLeftText("2027-01-15", "2027-01-03")).toBe("om 12 dager");
  expect(daysLeftText("2027-01-15", "2027-01-14")).toBe("i morgen");
  expect(formatDay("2027-01-15", "2027-01-03")).toBe("15. januar");
  expect(formatDay("2027-01-15", "2026-12-03")).toBe("15. januar 2027");
});
