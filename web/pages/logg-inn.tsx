/**
 * Sign-in (app/logg-inn/page.tsx, with what it reads from the request as
 * props). Keep the two the same until Next.js is removed.
 */
import Link from "next/link";
import AuthShell from "../../app/components/auth-shell";
import GoogleSignIn from "../../app/components/google-sign-in";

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
        <p
          role="alert"
          className="mb-4 rounded-lg bg-danger-soft p-3 text-sm leading-6 text-danger"
        >
          Innloggingen ble avbrutt eller kunne ikke fullføres. Prøv igjen når du
          er klar.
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
