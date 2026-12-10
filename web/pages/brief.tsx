/**
 * One of the front page's lists in full (`/horinger`, `/sist-endret`,
 * `/byggestart`, `/overskridelser`): its title and its rows.
 */
import PageShell from "../../app/components/page-shell";
import { BriefRows } from "../../app/components/brief-list";
import PageTitle from "../../app/components/page-title";
import { type BriefList, type BriefRow, briefLists } from "../../app/lib/front-page";

export type BriefProps = { list: BriefList; rows: BriefRow[] };

export default function BriefPage({ list, rows }: BriefProps) {
  return (
    <PageShell>
      <PageTitle title={briefLists[list].title} />
      <div className="mt-5 border-t border-border" data-brief-list={list}>
        <BriefRows rows={rows} empty={briefLists[list].empty} />
      </div>
    </PageShell>
  );
}
