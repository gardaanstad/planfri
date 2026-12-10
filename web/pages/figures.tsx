/**
 * Tall (`/tall`): what's being built, year by year, and how budgets and
 * years have moved, by category and by developer.
 */
import PageShell from "../../app/components/page-shell";
import { SectionHead } from "../../app/components/brief-list";
import DriftTable from "../../app/components/drift-table";
import FigurePlate, { type PlateFigure } from "../../app/components/figure-plate";
import PageTitle from "../../app/components/page-title";
import YearChart from "../../app/components/year-chart";
import { type DriftRow, nearPath, type YearBar } from "../../app/lib/figures";

export type FiguresProps = {
  figures: PlateFigure[];
  years: YearBar[];
  now: number;
  categories: DriftRow[];
  developers: DriftRow[];
};

export default function FiguresPage({ figures, years, now, categories, developers }: FiguresProps) {
  return (
    <PageShell>
      <PageTitle title="Tall" />
      <FigurePlate figures={figures} className="mt-7" />
      <section className="mt-9" aria-labelledby="per-ar-title">
        <SectionHead id="per-ar-title" title="Under bygging per år" href={nearPath} hrefLabel="Nær meg" />
        <YearChart bars={years} now={now} />
      </section>
      <section className="mt-9" aria-labelledby="per-kategori-title">
        <SectionHead id="per-kategori-title" title="Per kategori" />
        <DriftTable rows={categories} label="Kategori" />
      </section>
      <section className="mt-9" aria-labelledby="per-utvikler-title">
        <SectionHead id="per-utvikler-title" title="Per utvikler" href="/utviklere" hrefLabel="Alle" />
        <DriftTable rows={developers} label="Utvikler" />
      </section>
    </PageShell>
  );
}
