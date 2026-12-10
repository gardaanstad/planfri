/** The not-found page, alone or in the explorer's layout (server/app.ts). */
import Link from "next/link";
import PageShell from "../../app/components/page-shell";
import { mapPath } from "../../app/lib/explore-route";
import { primaryButton } from "../../app/lib/ui";

/** A path, or a project, that isn't there. */
export default function NotFound() {
  return (
    <PageShell column="max-w-2xl">
      <h1 className="text-display text-ink">Fant ikke siden</h1>
      <p className="mt-2 mb-6 text-sm leading-6 text-muted">
        Prosjektet eller siden finnes ikke, eller er fjernet.
      </p>
      <Link href={mapPath} className={`${primaryButton} max-sm:w-full`}>
        Til kartet
      </Link>
    </PageShell>
  );
}
