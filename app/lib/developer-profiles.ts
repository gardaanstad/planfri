/*
 * What a developer's page says of the developer itself, beyond its
 * projects: written by hand, by its slug (see `developers.ts`), each part
 * optional. A developer without a profile gets the default page: its mark
 * (initials), its figures, `defaultSections` and its projects.
 *
 * To give a developer more: add its entry here. A logo goes in
 * `public/utviklere/<slug>.svg` (or .png) and is named in `logo`; a
 * section is one of `DeveloperSectionKind`, each drawn by
 * `developer-sections.tsx` from the developer's projects.
 */

export type DeveloperSectionKind =
  /** When each project is being built, as bars along the years. */
  | "schedule"
  /** Its projects by county or city, with what they cost. */
  | "places"
  /** Its projects by category. */
  | "categories"
  /** The plans that fund its projects. */
  | "plans";

export type DeveloperProfile = {
  /** In full, where the page's name is short: "Bane NOR SF". */
  fullName?: string;
  /** What kind of body it is: "Statsforetak", "Statlig etat". */
  kind?: string;
  /** Its own site, https. */
  website?: string;
  /** Its logo, from `public/`: `/utviklere/bane-nor.svg`. */
  logo?: string;
  /** Its mark's tone, without a logo; one of `avatarTone`'s. */
  tone?: "sage" | "clay" | "blue";
  /** Short facts under its name: who owns it, since when. */
  facts?: { label: string; value: string }[];
  /** What its page shows over its projects, in order; `defaultSections` otherwise. */
  sections?: DeveloperSectionKind[];
};

export const defaultSections: DeveloperSectionKind[] = ["schedule", "places"];

export const developerProfiles: Record<string, DeveloperProfile> = {
  "bane-nor": {
    fullName: "Bane NOR SF",
    kind: "Statsforetak",
    website: "https://www.banenor.no",
    tone: "blue",
    facts: [
      { label: "Eier", value: "Samferdselsdepartementet" },
      { label: "Siden", value: "2017" },
    ],
    sections: ["schedule", "plans", "places"],
  },
  "nye-veier": {
    fullName: "Nye Veier AS",
    kind: "Statlig aksjeselskap",
    website: "https://www.nyeveier.no",
    tone: "sage",
    facts: [
      { label: "Eier", value: "Samferdselsdepartementet" },
      { label: "Siden", value: "2015" },
    ],
    sections: ["schedule", "plans", "places"],
  },
  "statens-vegvesen": {
    kind: "Statlig etat",
    website: "https://www.vegvesen.no",
    tone: "clay",
    facts: [{ label: "Under", value: "Samferdselsdepartementet" }],
    sections: ["places", "schedule", "plans"],
  },
  sporveien: {
    fullName: "Sporveien AS",
    kind: "Kommunalt aksjeselskap",
    website: "https://www.sporveien.com",
    tone: "blue",
    facts: [{ label: "Eier", value: "Oslo kommune" }],
    sections: ["schedule", "categories"],
  },
  "oslo-kommune": {
    kind: "Kommune",
    website: "https://www.oslo.kommune.no",
    tone: "sage",
    sections: ["categories", "places", "schedule"],
  },
  statsbygg: {
    kind: "Statlig forvaltningsbedrift",
    website: "https://www.statsbygg.no",
    tone: "clay",
  },
  avinor: {
    fullName: "Avinor AS",
    kind: "Statlig aksjeselskap",
    website: "https://www.avinor.no",
    tone: "blue",
    facts: [{ label: "Eier", value: "Samferdselsdepartementet" }],
  },
};

export const developerProfile = (slug: string): DeveloperProfile => developerProfiles[slug] ?? {};

/** "Bane NOR" → "BN", "Statens vegvesen" → "SV", "Oslo kommune" → "OK". */
export function developerInitials(name: string) {
  const words = name.replace(/[^\p{L}\p{N}\s-]/gu, "").split(/[\s-]+/).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? "?").slice(0, 2)).toLocaleUpperCase("nb");
}

/** A tone for a developer without one, steady by its slug. */
export function developerTone(slug: string): NonNullable<DeveloperProfile["tone"]> {
  const tones = ["sage", "clay", "blue"] as const;
  const profile = developerProfiles[slug];
  if (profile?.tone) return profile.tone;
  let sum = 0;
  for (const char of slug) sum += char.charCodeAt(0);
  return tones[sum % tones.length];
}
