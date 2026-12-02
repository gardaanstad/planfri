import Link from "next/link";
import { redirect } from "next/navigation";
import { getPageSession } from "../lib/auth";
import {
  authBackHref,
  safeReturnPath,
} from "../lib/account-rules";
import AuthShell from "../components/auth-shell";
import GoogleSignIn from "../components/google-sign-in";
import { cn } from "../lib/cn";
import { noteFlag, noteFrame } from "../lib/ui";
export const metadata = { title: "Logg inn · Planfri" };
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string; reauth?: string }>;
}) {
  const params = await searchParams;
  const next = safeReturnPath(params.next);
  const session = await getPageSession();
  if (session && !params.reauth)
    redirect(session.user.username ? next : authBackHref(next));
  return (
    <AuthShell back={authBackHref(next)}>
      <h1 className="text-display text-ink">
        Logg inn
      </h1>
      <p className="mt-2 mb-6 text-sm leading-6 text-muted">
        Lagre og kommenter prosjekter.
      </p>
      {params.error && (
        <p role="alert" className={cn(noteFrame, "mb-4 text-sm leading-6 text-danger")}>
          <span aria-hidden="true" className={cn(noteFlag, "text-danger/70")} />
          <span className="px-3.5 py-3">
            Innloggingen ble avbrutt eller kunne ikke fullføres. Prøv igjen når
            du er klar.
          </span>
        </p>
      )}
      {params.reauth && (
        <p className="mb-4 text-sm leading-6 text-muted">
          Bekreft Google-kontoen din på nytt for å administrere kontoen.
        </p>
      )}
      <GoogleSignIn next={next} reauthenticate={!!params.reauth} />
      <p className="mt-5 text-center text-xs leading-5 text-muted">
        Nye brukere velger et offentlig brukernavn. Navn og e-post fra Google
        vises ikke.{" "}
        <Link href="/personvern" className="underline hover:text-ink">
          Personvern
        </Link>
      </p>
    </AuthShell>
  );
}
