/** Sign-in, with what server/pages.tsx reads from the request as props. */
import Link from "next/link";
import AuthShell from "../../app/components/auth-shell";
import GoogleSignIn from "../../app/components/google-sign-in";

export type LoginProps = { next: string; back: string; error: boolean; reauth: boolean };

export default function LoginPage({ next, back, error, reauth }: LoginProps) {
  return (
    <AuthShell back={back}>
      <h1 className="mb-6 text-display text-ink">Logg inn</h1>
      {error && (
        <p
          role="alert"
          className="mb-4 rounded-lg bg-danger-soft p-3 text-sm leading-6 text-danger"
        >
          Innloggingen ble avbrutt. Prøv igjen.
        </p>
      )}
      {reauth && (
        <p className="mb-4 text-sm leading-6 text-muted">
          Bekreft at det er deg.
        </p>
      )}
      <GoogleSignIn next={next} reauthenticate={reauth} />
      <p className="mt-5 text-center text-xs leading-5 text-muted">
        Navn og e-post fra Google vises aldri.{" "}
        <Link href="/personvern" className="underline hover:text-ink">
          Personvern
        </Link>
      </p>
    </AuthShell>
  );
}
