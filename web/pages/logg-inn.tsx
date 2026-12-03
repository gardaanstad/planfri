/** Sign-in, with what server/pages.tsx reads from the request as props. */
import Link from "next/link";
import AuthShell from "../../app/components/auth-shell";
import GoogleSignIn from "../../app/components/google-sign-in";
import { cx } from "../../app/lib/cn";
import { noteFlagFrame, noteFrame } from "../../app/lib/ui";

export type LoginProps = { next: string; back: string; error: boolean; reauth: boolean };

export default function LoginPage({ next, back, error, reauth }: LoginProps) {
  return (
    <AuthShell back={back}>
      <h1 className="text-display text-ink">
        Logg inn
      </h1>
      <p className="mt-2 mb-6 text-sm leading-6 text-muted">
        Lagre og kommenter prosjekter.
      </p>
      {error && (
        <p role="alert" className={cx(noteFrame, "mb-4 text-sm leading-6 text-danger")}>
          <span aria-hidden="true" className={cx(noteFlagFrame, "text-danger/70")} />
          <span className="px-3.5 py-3">
            Innloggingen ble avbrutt eller kunne ikke fullføres. Prøv igjen når
            du er klar.
          </span>
        </p>
      )}
      {reauth && (
        <p className="mb-4 text-sm leading-6 text-muted">
          Bekreft Google-kontoen din på nytt for å administrere kontoen.
        </p>
      )}
      <GoogleSignIn next={next} reauthenticate={reauth} />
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
