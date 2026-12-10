/** Under bygging nær meg (`/naer-meg`): projects being built, the nearest first. */
import PageShell from "../../app/components/page-shell";
import NearList, { type NearRow } from "../../app/components/near-list";
import PageTitle from "../../app/components/page-title";
import { mapHref } from "../../app/lib/explore-route";

export type NearProps = { rows: NearRow[] };

export default function NearPage({ rows }: NearProps) {
  return (
    <PageShell mapHref={mapHref({ status: "construction" })}>
      <PageTitle title="Under bygging nær meg" />
      <NearList rows={rows} />
    </PageShell>
  );
}
