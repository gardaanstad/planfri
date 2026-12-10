import { type Project, slugify } from "./data";

/*
 * Plans: what funds or starts a project, named on it (`plans`): a period of
 * Nasjonal transportplan, a concept study (KVU) and its quality assurance
 * (KS1), a regional or municipal plan. A plan's page (`/plan/ntp-2025-2036`)
 * gathers every project naming it, as a developer's does; nothing is stored
 * for the plan itself, so a moderator starts one by naming it on a project.
 * Names that come to the same slug are one plan ("NTP 2025-2036" and
 * "NTP 2025–2036").
 */

export type PlanKind = "ntp" | "kvu" | "regional" | "other";

/** What kind of plan a name is, by how plans are called. */
export function planKind(name: string): PlanKind {
  if (/^(ntp\b|nasjonal transportplan)/i.test(name)) return "ntp";
  if (/\b(kvu|ks1|konseptvalgutredning)\b/i.test(name)) return "kvu";
  if (/\b(regional|fylkes|rtp|byvekstavtale|bypakke|kommuneplan)/i.test(name)) return "regional";
  return "other";
}

/** The kinds as their heading names them, in the order a list of plans takes. */
export const planKinds: { kind: PlanKind; label: string }[] = [
  { kind: "ntp", label: "Nasjonal transportplan" },
  { kind: "kvu", label: "KVU og KS1" },
  { kind: "regional", label: "Regionale planer og avtaler" },
  { kind: "other", label: "Andre planer" },
];

/** A plan's name as it's kept: trimmed, single spaces, a dash between years. */
export function cleanPlanName(name: string) {
  return name
    .trim()
    .replace(/\s+/g, " ")
    .replace(/(\d{4})\s*[-–—]\s*(\d{4})/g, "$1–$2");
}

export const planSlug = (name: string) => slugify(cleanPlanName(name));
export const planHref = (name: string) => `/plan/${planSlug(name)}`;

export type Plan = {
  slug: string;
  name: string;
  kind: PlanKind;
  /** Its projects, programmes included. */
  count: number;
};

/** The plans a project names, each once, as they're kept. */
export function projectPlans(project: Pick<Project, "plans">) {
  const seen = new Set<string>();
  return (project.plans ?? []).map(cleanPlanName).filter((name) => {
    const slug = planSlug(name);
    if (!slug || seen.has(slug)) return false;
    seen.add(slug);
    return true;
  });
}

/**
 * Every plan a project names, NTP first (the latest period first), then
 * concept studies, then regional plans, then any other, A–Å within each.
 */
export function plansOf(projects: Pick<Project, "plans">[]): Plan[] {
  const found = new Map<string, { names: Map<string, number>; count: number }>();
  for (const project of projects)
    for (const name of projectPlans(project)) {
      const slug = planSlug(name);
      const entry = found.get(slug) ?? { names: new Map(), count: 0 };
      entry.names.set(name, (entry.names.get(name) ?? 0) + 1);
      entry.count++;
      found.set(slug, entry);
    }
  const order = planKinds.map(({ kind }) => kind);
  return [...found]
    .map(([slug, { names, count }]) => {
      const name = [...names].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "nb"))[0][0];
      return { slug, name, kind: planKind(name), count };
    })
    .sort(
      (a, b) =>
        order.indexOf(a.kind) - order.indexOf(b.kind) ||
        (a.kind === "ntp" ? b.name.localeCompare(a.name, "nb") : a.name.localeCompare(b.name, "nb")),
    );
}

/** Whether the project names the plan with this slug. */
export const inPlan = (project: Pick<Project, "plans">, slug: string) =>
  projectPlans(project).some((name) => planSlug(name) === slug);
