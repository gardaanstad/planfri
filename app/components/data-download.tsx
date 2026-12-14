"use client";
import { memo, useState } from "react";
import { useRouter } from "next/navigation";
import { Menu } from "./menu";
import { BookOpen, Download, FileJson, FileSpreadsheet } from "lucide-react";
import { cx } from "../lib/cn";
import {
  openDataFormats,
  openDataSearch,
  type OpenDataFilters,
  type OpenDataFormat,
} from "../lib/open-data";
import { menuItem, menuSeparator } from "../lib/ui";
import ActionSheet from "./action-sheet";
import { DropdownMenu, DropdownPopup, DropdownTrigger } from "./dropdown";

const label = "Last ned data";
const aboutHref = "/apne-data";

/** Saves the export of what the list shows, in one format. */
function download(format: OpenDataFormat, filters: Partial<OpenDataFilters>) {
  const { path, file } = openDataFormats[format];
  const link = document.createElement("a");
  link.href = `${path}${openDataSearch(filters)}`;
  link.download = file;
  document.body.append(link);
  link.click();
  link.remove();
}

/**
 * "Last ned data": the projects the list shows (its search, filters and the
 * map's view) as GeoJSON or CSV, and the page about the open data. A menu on
 * desktop, a drawer on phones. It sits at the list's end, out of the way.
 */
export default memo(function DataDownload({
  filters,
  mobile,
  className,
}: {
  /** What the list shows, read as a format is picked. */
  filters: () => Partial<OpenDataFilters>;
  mobile: boolean;
  /** The trigger's look: it shows its icon and label. */
  className: string;
}) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  if (mobile)
    return (
      <>
        <button
          type="button"
          className={className}
          aria-haspopup="dialog"
          aria-expanded={open}
          data-data-download=""
          onClick={() => setOpen(true)}
        >
          <Download size={16} aria-hidden="true" />
          <span className="narrow:sr-only">{label}</span>
        </button>
        {open && (
          <ActionSheet
            label={label}
            title={label}
            onClose={() => setOpen(false)}
            actions={[
              {
                id: "geojson",
                label: "GeoJSON",
                detail: "Kart og GIS, med tegningene",
                icon: <FileJson size={20} />,
                onSelect: () => download("geojson", filters()),
              },
              {
                id: "csv",
                label: "CSV",
                detail: "Regneark, én rad per prosjekt",
                icon: <FileSpreadsheet size={20} />,
                onSelect: () => download("csv", filters()),
              },
              {
                id: "about",
                label: "Om åpne data",
                icon: <BookOpen size={20} />,
                divided: true,
                onSelect: () => router.push(aboutHref),
              },
            ]}
          />
        )}
      </>
    );
  return (
    <DropdownMenu>
      <DropdownTrigger
        className={cx(className, "data-popup-open:text-ink")}
        data-data-download=""
      >
        <Download size={16} aria-hidden="true" />
        <span className="narrow:sr-only">{label}</span>
      </DropdownTrigger>
      <DropdownPopup wide>
        <div className="px-2.5 pt-1 pb-1.5 text-body font-semibold">{label}</div>
        <Menu.Item
          className={menuItem}
          onClick={() => download("geojson", filters())}
          data-download-format="geojson"
        >
          <FileJson size={16} />
          GeoJSON
        </Menu.Item>
        <Menu.Item
          className={menuItem}
          onClick={() => download("csv", filters())}
          data-download-format="csv"
        >
          <FileSpreadsheet size={16} />
          CSV
        </Menu.Item>
        <Menu.Separator className={menuSeparator} />
        <Menu.LinkItem
          className={menuItem}
          href={aboutHref}
          closeOnClick
          data-download-format="about"
        >
          <BookOpen size={16} />
          Om åpne data
        </Menu.LinkItem>
      </DropdownPopup>
    </DropdownMenu>
  );
});
