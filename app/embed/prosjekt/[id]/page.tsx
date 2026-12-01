import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { siteURL } from "../../../lib/auth";
import { readOpenProject } from "../../../lib/server/open-data";
import { EmbedProject } from "../../../components/embed";
import { EmbedTheme } from "../../embed-theme";

type Props = PageProps<"/embed/prosjekt/[id]">;

async function project(params: Props["params"]) {
  const { id } = await params;
  let decoded = id;
  try {
    decoded = decodeURIComponent(id);
  } catch {
    // Read as it came.
  }
  return readOpenProject(decoded);
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const found = await project(params);
  return {
    title: found ? `${found.title} · Planfri` : "Planfri",
    robots: { index: false },
  };
}

/** A project's card for other sites to frame; see "Bygg inn" in its menu. */
export default async function EmbedProjectPage({ params, searchParams }: Props) {
  const [found, { tema }] = await Promise.all([project(params), searchParams]);
  if (!found) notFound();
  // Only what the card shows: the photos and posts stay on Planfri.
  const shown = { ...found, image: "", images: undefined, description: "" };
  return (
    <>
      <EmbedTheme tema={tema} />
      <EmbedProject project={shown} site={siteURL()} />
    </>
  );
}
