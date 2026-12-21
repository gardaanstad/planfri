import { formatBudget } from "../lib/data";
import type { YearBar } from "../lib/figures";
import { cx } from "../lib/cn";

/** A round figure at or above `value` for the axis's top, its half round too. */
function niceTop(value: number) {
  if (value <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 3, 4, 5, 6, 8, 10].map((step) => step * power).find((top) => top >= value)!;
}

/**
 * What's being built each year, as columns in the colour of Under bygging:
 * years gone by solid, years ahead (read off plans) faint, this year's
 * named. Hairlines at half and full, labelled at the left; this year and
 * every third either way of it named, centred under its column. Each column names its year, sum and count
 * on hover, and a table holds the same for screen readers.
 */
export default function YearChart({ bars, now }: { bars: YearBar[]; now: number }) {
  const top = niceTop(Math.max(...bars.map((bar) => bar.budget)));
  const ticks = [top, top / 2, 0];
  return (
    <figure className="mt-3" data-year-chart="">
      <div className="flex gap-2">
        {/* The axis: round figures at the top, the middle and the baseline. */}
        <div className="relative h-44 w-16 shrink-0 text-right text-2xs leading-none text-muted tabular-nums" aria-hidden="true">
          {ticks.map((tick) => (
            <span key={tick} className="absolute right-0 -translate-y-1/2" style={{ top: `${(1 - tick / top) * 100}%` }}>
              {tick ? formatBudget(tick).replace(" kr", "") : "0"}
            </span>
          ))}
        </div>
        <div className="relative min-w-0 flex-1">
          <div className="relative h-44" aria-hidden="true">
            {ticks.map((tick) => (
              <i
                key={tick}
                className="absolute inset-x-0 border-t border-border"
                style={{ top: `${(1 - tick / top) * 100}%` }}
              />
            ))}
            <div className="absolute inset-0 flex items-end gap-0.5">
              {bars.map((bar) => (
                <div
                  key={bar.year}
                  className="group/bar relative flex h-full min-w-0 flex-1 items-end justify-center"
                  data-tooltip={`${bar.year}: ${bar.budget ? formatBudget(bar.budget) : "ingenting"}, ${bar.count} ${bar.count === 1 ? "prosjekt" : "prosjekter"}${bar.ahead ? " (etter planen)" : ""}`}
                  data-year={bar.year}
                >
                  <span
                    className={cx(
                      "block w-full max-w-6 rounded-t-[4px] group-hover/bar:opacity-80",
                      bar.ahead ? "bg-status-construction/40" : "bg-status-construction",
                    )}
                    style={{ height: `${(bar.budget / top) * 100}%` }}
                  />
                </div>
              ))}
            </div>
          </div>
          <div className="mt-1.5 flex gap-0.5 text-2xs leading-4 text-muted tabular-nums" aria-hidden="true">
            {bars.map((bar) => (
              // Wider than its column: centred on it all the same.
              <span
                key={bar.year}
                className={cx("flex min-w-0 flex-1 justify-center whitespace-nowrap", bar.year === now && "font-medium text-ink")}
              >
                {(bar.year - now) % 3 === 0 ? bar.year : ""}
              </span>
            ))}
          </div>
        </div>
      </div>
      <figcaption className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        <span className="inline-flex items-center gap-1.5">
          <i className="size-2.5 rounded-[3px] bg-status-construction" aria-hidden="true" />
          Bygget
        </span>
        <span className="inline-flex items-center gap-1.5">
          <i className="size-2.5 rounded-[3px] bg-status-construction/40" aria-hidden="true" />
          Etter planen
        </span>
      </figcaption>
      <table className="sr-only">
        <caption>Budsjett for prosjekter under bygging, per år</caption>
        <thead>
          <tr>
            <th scope="col">År</th>
            <th scope="col">Budsjett</th>
            <th scope="col">Prosjekter</th>
          </tr>
        </thead>
        <tbody>
          {bars.map((bar) => (
            <tr key={bar.year}>
              <th scope="row">{bar.year}</th>
              <td>{formatBudget(bar.budget)}</td>
              <td>{bar.count}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
