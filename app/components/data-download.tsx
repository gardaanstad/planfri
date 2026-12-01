"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Menu } from "@base-ui/react/menu";
import { BookOpen, Download, FileJson, FileSpreadsheet } from "lucide-react";
import { cn } from "../lib/cn";
import {
  openDataFormats,
  openDataSearch,
  type OpenDataFilters,
  type OpenDataFormat,
} from "../lib/open-data";
import { menuItem, menuSeparator } from "../lib/ui";
import ActionSheet from "./action-sheet";
import { DropdownPopup } from "./dropdown";

const trigger = cn(
  // 36px on a fine pointer, 44px on a coarse one, as the view switch beside it.
  "relative inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-muted pointer-coarse:size-11",
  "hover:bg-ink/[0.05] hover:text-ink data-popup-open:bg-ink/[0.05] data-popup-open:text-ink",
);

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
 * desktop, a drawer on phones.
 */
export default function DataDownload({
  filters,
  mobile,
}: {
  filters: Partial<OpenDataFilters>;
  mobile: boolean;
}) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  if (mobile)
    return (
      <>
        <button
          type="button"
          className={trigger}
          aria-label={label}
          aria-haspopup="dialog"
          aria-expanded={open}
          data-data-download=""
          onClick={() => setOpen(true)}
        >
          <Download size={16} aria-hidden="true" />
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
                onSelect: () => download("geojson", filters),
              },
              {
                id: "csv",
                label: "CSV",
                detail: "Regneark, én rad per prosjekt",
                icon: <FileSpreadsheet size={20} />,
                onSelect: () => download("csv", filters),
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
    <Menu.Root>
      <Menu.Trigger
        className={trigger}
        aria-label={label}
        data-tooltip={label}
        data-data-download=""
      >
        <Download size={16} aria-hidden="true" />
      </Menu.Trigger>
      <DropdownPopup className="min-w-60">
        <div className="px-2.5 pt-1 pb-1.5 text-body font-semibold">{label}</div>
        <Menu.Item
          className={menuItem}
          onClick={() => download("geojson", filters)}
          data-download-format="geojson"
        >
          <FileJson size={16} />
          GeoJSON
        </Menu.Item>
        <Menu.Item
          className={menuItem}
          onClick={() => download("csv", filters)}
          data-download-format="csv"
        >
          <FileSpreadsheet size={16} />
          CSV
        </Menu.Item>
        <Menu.Separator className={menuSeparator} />
        <Menu.Item
          className={menuItem}
          render={<a href={aboutHref} />}
          data-download-format="about"
        >
          <BookOpen size={16} />
          Om åpne data
        </Menu.Item>
      </DropdownPopup>
    </Menu.Root>
  );
}
