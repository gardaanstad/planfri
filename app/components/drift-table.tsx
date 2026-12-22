import Link from "next/link";
import { changeText, type DriftRow } from "../lib/figures";
import { cx } from "../lib/cn";
import { figureCell, figureHead, figureTable, nameCell, nameHead, textLink } from "../lib/ui";

/** "3 av 8": of those with the figure, how many have moved. */
const ofText = (moved: number, of: number) => (moved ? `${moved} av ${of}` : "");

/**
 * Fewer moved than this, a median is one or two projects' own change:
 * shown muted, without its bar, not as how the row's projects tend to go.
 */
const fewMoved = 3;

/**
 * How projects have done, a row each for a category or a developer: how
 * many, what they cost, the median change in budget (a bar beside it, as
 * far as +200 %) and in years, among those whose figure has moved; muted
 * where only one or two have. In the sidebar's width, where how many and
 * what they cost give way, a row with nothing moved says nothing: it's
 * left out, a main category aside, which its own stand under.
 */
export default function DriftTable({ rows, label }: { rows: DriftRow[]; label: string }) {
  const nested = rows.some((row) => row.sub);
  return (
    <div className="-mx-1 mt-2 overflow-x-auto px-1" data-drift-table={label}>
      <table className={figureTable}>
        <thead>
          <tr>
            <th scope="col" className={nameHead}>
              {label}
            </th>
            <th scope="col" className={cx(figureHead, "@max-lg:hidden")}>
              Prosjekter
            </th>
            <th scope="col" className={cx(figureHead, "@max-lg:hidden")}>
              Budsjett
            </th>
            <th scope="col" className={figureHead}>
              Budsjettendring
            </th>
            <th scope="col" className={figureHead}>
              Forsinkelse
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const budget = changeText.budget(row);
            const year = changeText.year(row);
            return (
              <tr
                key={row.href}
                className={cx(!budget && !year && (row.sub || !nested) && "@max-lg:hidden")}
                data-drift-row={row.name}
              >
                <th scope="row" className={cx(nameCell, "font-normal", row.sub && "pl-4 text-ink-soft")}>
                  <Link href={row.href} className={cx(row.sub ? "text-ink-soft" : "text-ink", textLink)}>
                    {row.name}
                  </Link>
                </th>
                <td className={cx(figureCell, "@max-lg:hidden")}>{row.count}</td>
                <td className={cx(figureCell, "@max-lg:hidden")}>{row.budget ?? "–"}</td>
                <td className={figureCell}>
                  <span className="flex items-center justify-end gap-2">
                    {row.budgetChange !== undefined && row.budgetChange > 0 && row.budgetMoved >= fewMoved && (
                      <i
                        aria-hidden="true"
                        className="block h-1.5 rounded-full bg-ink-soft/45 @max-lg:hidden"
                        style={{ width: `${(Math.min(row.budgetChange, 200) / 200) * 4}rem` }}
                      />
                    )}
                    <span className={budget && row.budgetMoved >= fewMoved ? undefined : "text-muted"}>{budget ?? "–"}</span>
                  </span>
                  <span className="block text-xs text-muted">{ofText(row.budgetMoved, row.budgetOf)}</span>
                </td>
                <td className={figureCell}>
                  <span className={year && row.yearMoved >= fewMoved ? undefined : "text-muted"}>{year ?? "–"}</span>
                  <span className="block text-xs text-muted">{ofText(row.yearMoved, row.yearOf)}</span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
