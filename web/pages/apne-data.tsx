/** Åpne data, with the site's origin as a prop. */
import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import AuthShell from "../../app/components/auth-shell";
import { categoryTree, statusOrder, statuses } from "../../app/lib/data";
import { openDataFields, openDataFormats, openDataLicence } from "../../app/lib/open-data";
import { loneTextLink, textLink } from "../../app/lib/ui";
import { datasetGraph } from "../../app/lib/structured-data";
import { JsonLd } from "../../app/components/json-ld";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-7">
      <h2 className="text-heading text-ink">{title}</h2>
      <div className="mt-1.5 space-y-2 text-sm leading-6 text-ink-soft">{children}</div>
    </section>
  );
}

function Code({ children }: { children: ReactNode }) {
  return (
    <code className="rounded-sm bg-surface-muted box-decoration-clone px-1 py-0.5 font-mono text-xs wrap-anywhere text-ink">
      {children}
    </code>
  );
}

/** An address, breaking after its slashes where it doesn't fit a line. */
function Address({ children }: { children: string }) {
  return (
    <Code>
      {children.split(/(?<=[^/]\/)(?=[^/])/).map((part, index) => (
        <Fragment key={index}>
          {index > 0 && <wbr />}
          {part}
        </Fragment>
      ))}
    </Code>
  );
}

function Example({ children }: { children: string }) {
  return (
    <pre className="rounded-lg bg-surface-muted px-3 py-2 font-mono text-xs leading-5 whitespace-pre-wrap wrap-anywhere text-ink">
      {children}
    </pre>
  );
}

export default function OpenDataPage({ site }: { site: string }) {
  const geojson = new URL(openDataFormats.geojson.path, site).href;
  const csv = new URL(openDataFormats.csv.path, site).href;
  return (
    <AuthShell wide>
      <JsonLd data={datasetGraph(site)} />
      <h1 className="text-display text-ink">Åpne data</h1>
      <p className="mt-2 text-body leading-6 text-ink-soft">
        Prosjektene på Planfri kan lastes ned og brukes i egne kart, saker og
        analyser, av journalister, kommuner, Wikipedia og alle andre. Dataene
        er de samme som vises på kartet, og oppdateres hver gang et prosjekt
        endres.
      </p>
      {/* Wrapped, a finger's reach apart. */}
      <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm pointer-coarse:gap-y-6">
        <a href={openDataFormats.geojson.path} download={openDataFormats.geojson.file} className={loneTextLink}>
          Last ned alt som GeoJSON
        </a>
        <a href={openDataFormats.csv.path} download={openDataFormats.csv.file} className={loneTextLink}>
          Last ned alt som CSV
        </a>
      </p>

      <Section title="Adresser">
        <p>
          Begge kan hentes fritt, uten nøkkel, fra alle nettsteder (CORS), og
          mellomlagres i fem minutter.
        </p>
        <ul className="space-y-1.5">
          <li>
            <Address>{geojson}</Address>
            <br />
            En FeatureCollection. Hvert prosjekt er tegnet som et Polygon
            (område) eller en LineString (strekning), med koordinatene i
            rekkefølgen lengdegrad, breddegrad (WGS 84).
          </li>
          <li>
            <Address>{csv}</Address>
            <br />
            Én rad per prosjekt, med midtpunktet som <Code>lat</Code> og{" "}
            <Code>lng</Code>. UTF-8, komma mellom feltene.
          </li>
        </ul>
      </Section>

      <Section title="Filtre">
        <p>
          Adressene tar de samme filtrene som kartet, så en lenke fra kartet
          kan gjøres om til et uttrekk. Uten filtre får du alle prosjektene.
        </p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
          <dt><Code>q</Code></dt>
          <dd>Søk i navn, sted, kategori og utvikler.</dd>
          <dt><Code>status</Code></dt>
          <dd>
            Én eller flere, skilt med komma:{" "}
            {statusOrder.map((status, index) => (
              <span key={status}>
                {index > 0 && ", "}
                <Code>{status}</Code> ({statuses[status].label})
              </span>
            ))}
            .
          </dd>
          <dt><Code>kategori</Code></dt>
          <dd>
            Én eller flere kategorier, skilt med komma, for eksempel{" "}
            <Code>{categoryTree[0].name}</Code>.
          </dd>
          <dt><Code>sted</Code></dt>
          <dd>Et fylke eller en by, som i «Sted» på kartet: <Code>Bergen</Code>, <Code>Vestland</Code>.</dd>
          <dt><Code>bbox</Code></dt>
          <dd>
            Et utsnitt: <Code>vest,sør,øst,nord</Code> i grader. Med prosjekter
            som har en del tegnet innenfor.
          </dd>
          <dt><Code>id</Code></dt>
          <dd>Ett eller flere prosjekter, med ID-ene skilt med komma.</dd>
        </dl>
        <Example>{`${geojson}?status=planned,construction&sted=Oslo\n${csv}?kategori=Jernbane&bbox=10.6,59.8,10.9,60.0`}</Example>
      </Section>

      <Section title="Felter">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
          {openDataFields.map(([field, text]) => (
            <div key={field} className="contents">
              <dt><Code>{field}</Code></dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
        <p>
          Med er bare det prosjektsiden viser alle. Bilder, kommentarer,
          medlemmer og forslag som ikke er godkjent er ikke med.
        </p>
      </Section>

      <Section title="For AI-agenter og programmer">
        <p>
          Hver prosjektside finnes også som Markdown: legg til{" "}
          <Code>.md</Code> på slutten av adressen, eller be om{" "}
          <Code>text/markdown</Code> i <Code>Accept</Code>. Den har
          prosjektets felter øverst, og deretter beskrivelse, faser,
          oppdateringer og høringer.
        </p>
        <ul className="space-y-1.5">
          <li>
            <Address>{new URL("/llms.txt", site).href}</Address>
            <br />
            Hva Planfri er, hvordan adressene virker, og alle prosjektene, stedene
            og kategoriene. <Code>/llms-full.txt</Code> har alle prosjektene som
            Markdown i én fil.
          </li>
          <li>
            <Address>{new URL("/api/data/openapi.json", site).href}</Address>
            <br />
            Adressene og feltene over, beskrevet med OpenAPI.
          </li>
          <li>
            <Address>{new URL("/api/mcp", site).href}</Address>
            <br />
            En MCP-server, uten innlogging, med verktøyene{" "}
            <Code>search_projects</Code> og <Code>get_project</Code>.
          </li>
        </ul>
      </Section>

      <Section title="Bygg inn">
        <p>
          Et prosjekt kan bygges inn på andre nettsider med «Bygg inn» i
          prosjektets meny. Det gir et kort med kartet, status og tidslinjen:
        </p>
        <Example>{`<iframe src="${new URL("/embed/prosjekt/<id>", site).href}" width="100%" height="420" style="border:0" loading="lazy"></iframe>`}</Example>
        <p>
          Et kart over flere prosjekter tar de samme filtrene som over:{" "}
          <Address>{new URL("/embed?sted=Bergen&status=construction", site).href}</Address>.
          Legg til <Code>tema=lys</Code> eller <Code>tema=mork</Code> for å
          velge lyst eller mørkt; ellers følger det leserens innstilling.
        </p>
      </Section>

      <Section title="Lisens">
        <p data-open-data-licence="">
          <a href={openDataLicence.url} className={textLink}>
            {openDataLicence.name}
          </a>
          . {openDataLicence.text}
        </p>
        <p>Kreditering: {openDataLicence.attribution}.</p>
      </Section>

      <p className="mt-7 text-xs text-muted">
        <Link href="/personvern" className={loneTextLink}>
          Personvern
        </Link>
      </p>
    </AuthShell>
  );
}
