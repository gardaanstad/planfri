/**
 * A list of pages of one kind (`/planer`, `/utviklere`): its title, then
 * its pages under headings, each a row with what it holds.
 */
import PageShell from "../../app/components/page-shell";
import { BriefRows, SectionHead } from "../../app/components/brief-list";
import PageTitle from "../../app/components/page-title";
import type { BriefRow } from "../../app/lib/front-page";
import { slugify } from "../../app/lib/data";

export type DirectoryProps = {
  title: string;
  groups: { title?: string; rows: BriefRow[] }[];
  empty: string;
};

export default function DirectoryPage({ title, groups, empty }: DirectoryProps) {
  return (
    <PageShell>
      <PageTitle title={title} />
      {groups.length ? (
        groups.map((group, index) => (
          <section key={group.title ?? index} className="mt-6" data-directory-group={group.title ?? ""}>
            {group.title ? (
              <SectionHead id={`${slugify(group.title)}-title`} title={group.title} />
            ) : (
              <div className="border-t border-border" />
            )}
            <BriefRows rows={group.rows} empty={empty} />
          </section>
        ))
      ) : (
        <p className="mt-5 text-sm text-muted">{empty}</p>
      )}
    </PageShell>
  );
}
