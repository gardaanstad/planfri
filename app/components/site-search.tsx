"use client";
import { Search } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import SearchResults, { type SearchOption, type SearchProject, searchOptionId } from "./search-results";
import { cx } from "../lib/cn";
import { type Point, projectHref } from "../lib/data";
import { mapHref, norwayMapHref } from "../lib/explore-route";
import { findPlace, inPlace, mainCities, places, projectPlaces } from "../lib/places";
import { searchIndex, searchNames, searchProjects } from "../lib/search";
import { menuPopupFrame, siteSearch } from "../lib/ui";

/** A project as `/api/search` sends it. */
type Entry = SearchProject & { slug?: string; developer: string; center: Point };

/** The projects to search, read once for every field on the page. */
let loading: Promise<Entry[]> | null = null;
function loadEntries() {
  loading ??= fetch("/api/search")
    .then((response) => (response.ok ? (response.json() as Promise<Entry[]>) : []))
    .catch(() => {
      loading = null;
      return [];
    });
  return loading;
}

const nearValue = "\u0000near";

/**
 * The pages' search, as the map's is: as it's typed, the places and the
 * projects it finds drop down under it, the arrows move through them and
 * Enter or a press opens one (a place on the map, a project on its page).
 * Enter on the field itself searches the map. What it searches loads the
 * first time it's focused.
 */
export default function SiteSearch({ className, mobile = false }: { className?: string; mobile?: boolean }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const listId = useId();
  const box = useRef<HTMLFormElement>(null);
  const typed = text.trim();

  const index = useMemo(() => searchIndex(entries), [entries]);
  const counts = useMemo(() => {
    const found = new Map<string, number>();
    for (const entry of entries)
      for (const name of projectPlaces(entry.city, entry.center)) found.set(name, (found.get(name) ?? 0) + 1);
    return found;
  }, [entries]);
  const options = useMemo((): SearchOption[] => {
    if (!typed) return [];
    const names = [
      ...mainCities,
      ...places
        .map(({ name }) => name)
        .filter((name) => counts.has(name) && !mainCities.includes(name))
        .sort((a, b) => a.localeCompare(b, "nb")),
    ];
    const foundPlaces = searchNames(["Nær meg", "Norge", ...names], typed)
      .slice(0, 4)
      .map((name): SearchOption => {
        if (name === "Nær meg")
          return { kind: "place", key: "place:near", value: nearValue, label: "Nær meg", note: "Din posisjon", near: true };
        if (name === "Norge") return { kind: "place", key: "place:", value: "Norge", label: "Norge", note: "Hele landet" };
        const found = findPlace(name);
        return {
          kind: "place",
          key: `place:${name}`,
          value: name,
          label: name,
          note: found?.kind === "county" ? "Fylke" : (found?.county ?? "By"),
          count: entries.filter((entry) => inPlace(projectPlaces(entry.city, entry.center), name)).length,
        };
      });
    const hits = searchProjects(index, typed) ?? [];
    return [
      ...foundPlaces,
      ...hits.slice(0, 8).map(({ item }): SearchOption => ({ kind: "project", key: item.id, project: item })),
    ];
  }, [typed, counts, entries, index]);
  const shown = open && typed !== "" && entries.length > 0;
  const current = active < options.length ? active : -1;

  // A press outside closes it.
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  function choose(option: SearchOption) {
    setOpen(false);
    if (option.kind === "project") {
      const entry = entries.find((item) => item.id === option.project.id);
      window.location.assign(projectHref(option.project.id, entry?.slug));
    } else if (option.value === nearValue) window.location.assign("/naer-meg");
    else if (option.value === "Norge") window.location.assign(norwayMapHref);
    else window.location.assign(mapHref({ sted: option.value }));
  }

  return (
    <form
      ref={box}
      action="/kart"
      method="get"
      role="search"
      className={cx("relative", className)}
      data-site-search=""
      onSubmit={(event) => {
        const option = shown && current >= 0 ? options[current] : undefined;
        if (!option) return;
        event.preventDefault();
        choose(option);
      }}
    >
      <Search
        size={16}
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted"
      />
      <input
        // Text rather than search: no clear button of the browser's own.
        type="text"
        inputMode="search"
        name="q"
        role="combobox"
        aria-label="Søk prosjekt eller sted"
        aria-expanded={shown}
        aria-controls={shown ? listId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={shown && current >= 0 ? searchOptionId(listId, current) : undefined}
        placeholder="Søk prosjekt eller sted"
        enterKeyHint="search"
        autoComplete="off"
        className={siteSearch}
        value={text}
        onFocus={() => {
          setOpen(true);
          void loadEntries().then(setEntries);
        }}
        onChange={(event) => {
          setText(event.target.value);
          setActive(-1);
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            if (shown) setOpen(false);
            else setText("");
          } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && shown) {
            event.preventDefault();
            // Round the rows and back to the field (-1), where Enter searches the map.
            const count = options.length;
            const step = event.key === "ArrowDown" ? 1 : -1;
            setActive(((current + 1 + step + count + 1) % (count + 1)) - 1);
          }
        }}
      />
      {shown && (
        <div
          className={cx(
            menuPopupFrame,
            "absolute inset-x-0 top-full z-50 mt-2 max-h-[min(70vh,560px)] overflow-y-auto",
          )}
          data-site-search-results=""
        >
          {options.length ? (
            <SearchResults
              id={listId}
              options={options}
              active={current}
              query={typed}
              mobile={mobile}
              menu
              onChoose={choose}
              onActive={setActive}
            />
          ) : (
            <p className="px-3 py-3 text-sm text-muted">Ingen treff på «{typed}».</p>
          )}
        </div>
      )}
    </form>
  );
}
