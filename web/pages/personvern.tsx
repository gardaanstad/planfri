import Link from "next/link";
import type { ReactNode } from "react";
import AuthShell from "../../app/components/auth-shell";
import { joined } from "../../app/components/prose";
import { textLink } from "../../app/lib/ui";

const contact = "gardaanstad@gmail.com";
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-7">
      <h2 className="text-heading text-ink">{title}</h2>
      <p className="mt-1.5 text-sm leading-6 text-pretty text-ink-soft">
        {typeof children === "string" ? joined(children) : children}
      </p>
    </section>
  );
}

export default function PrivacyPage() {
  return (
    <AuthShell wide>
      <h1 className="text-display text-ink">Personvern</h1>
      <Section title="Hva vi lagrer">
        Navn, e-post og profilbilde fra Google-kontoen din, brukt kun til
        innlogging og aldri vist offentlig. Brukernavn, bio, sted, kommentarer,
        stemmer, prosjektene du har lagret, stedene du følger, varslene dine, og hvilke prosjekter du har åpnet
        og når du sist åpnet hvert av dem. Innloggingsøkter med IP-adresse og nettlesertype.
      </Section>
      <Section title="Hvorfor">
        For å drive tjenesten du har registrert deg for. Vi bruker ingen
        analyse, sporing eller reklame, og selger ikke data.
      </Section>
      <Section title="Informasjonskapsler">
        Én nødvendig informasjonskapsel holder deg innlogget. Valg du gjør
        selv, som mørk modus og Lesemodus, huskes i nettleseren din. Ingen av
        dem brukes til sporing.
      </Section>
      <Section title="Tredjeparter">
        Fly.io (drift, i Frankfurt), Cloudflare (CDN, og sikkerhetskopier av
        databasen i R2) og Google (innlogging). Kartet lastes fra OpenFreeMap
        og kollektivtrafikken fra Entur, som begge ser IP-adressen din.
      </Section>
      <Section title="Sletting og rettigheter">
        Du kan slette kontoen din under Innstillinger. Da slettes kontoen,
        kommentarene, stemmene, varslene, stedene du følger og prosjektene du har
        lagret og åpnet. Du har
        rett til innsyn, retting og sletting, og kan klage til Datatilsynet.
      </Section>
      <Section title="Åpne data">
        Prosjektene på kartet kan lastes ned og bygges inn av alle; se{" "}
        <Link href="/apne-data" className={textLink}>
          Åpne data
        </Link>
        . Opplysninger om medlemmer, kommentarer og forslag er ikke med.
      </Section>
      <Section title="Kontakt">
        <a href={`mailto:${contact}`} className={textLink}>
          {contact}
        </a>
      </Section>
    </AuthShell>
  );
}
