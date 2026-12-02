/** The not-found page, alone or in the explorer's layout (server/app.ts). */
import Link from "next/link";
import type { Metadata } from "../../server/metadata";
import AuthShell from "../../app/components/auth-shell";
import { primaryButton } from "../../app/lib/ui";

// Nothing here to preview.
export const metadata: Metadata = {
  title: "Fant ikke siden · Planfri",
  description: null,
  openGraph: null,
  twitter: null,
};

/** A path, or a project, that isn't there. */
export default function NotFound() {
  return (
    <AuthShell back={null}>
      <h1 className="text-display text-ink">Fant ikke siden</h1>
      <p className="mt-2 mb-6 text-sm leading-6 text-muted">
        Prosjektet eller siden finnes ikke, eller er fjernet.
      </p>
      <Link href="/" className={`${primaryButton} w-full`}>
        Til kartet
      </Link>
    </AuthShell>
  );
}
