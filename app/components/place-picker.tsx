"use client";

import { Fragment, useMemo, useState, type InputHTMLAttributes } from "react";
import { AddIcon } from "./icons";
import { cn } from "../lib/cn";
import { mainCities } from "../lib/places";
import { useCommunity } from "./community-provider";
import { comboboxMenu, comboboxOption, useCombobox } from "./use-combobox";

const fold = (text: string) => text.trim().toLocaleLowerCase("nb");

/**
 * A project's place, typed: the main cities, then every other place
 * projects name, A–Å, show below to pick from, narrowed as it's typed. A
 * name none of them match is offered last, to add as a new place.
 */
export default function PlacePicker({
  value,
  onChange,
  className,
  ...inputProps
}: {
  value: string;
  onChange: (value: string) => void;
  /** The field's classes, as the form's other fields. */
  className?: string;
} & Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">) {
  const { projects } = useCommunity();
  // Typed since opening: the list narrows to what's typed.
  const [typed, setTyped] = useState(false);

  const places = useMemo(() => {
    const others = new Set(
      projects.map((project) => project.city.trim()),
    );
    for (const city of mainCities) others.delete(city);
    others.delete("");
    return [
      ...mainCities,
      ...[...others].sort((a, b) => a.localeCompare(b, "nb")),
    ];
  }, [projects]);

  const query = fold(value);
  const filtering = typed && !!query;
  // Names starting with it first, then those holding it, each in list order.
  const matches = filtering
    ? [
        ...places.filter((place) => fold(place).startsWith(query)),
        ...places.filter((place) => {
          const name = fold(place);
          return !name.startsWith(query) && name.includes(query);
        }),
      ]
    : places;
  const adding =
    filtering && !places.some((place) => fold(place) === query)
      ? value.trim()
      : "";
  const count = matches.length + (adding ? 1 : 0);

  const combobox = useCombobox({
    count,
    onChoose: (index) => pick(matches[index] ?? adding),
    onClose: () => setTyped(false),
  });
  const pick = (place: string) => {
    onChange(place);
    combobox.close();
  };
  const optionClass = (index: number) =>
    cn(
      comboboxOption(index === combobox.active),
      "items-center gap-2 text-ui text-ink",
    );

  return (
    <div className="relative min-w-0">
      <input
        {...inputProps}
        {...combobox.inputProps}
        className={className}
        maxLength={80}
        placeholder={inputProps.placeholder ?? "Skriv eller velg et sted"}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
          setTyped(true);
          combobox.typed(event.target.value);
        }}
      />
      <div
        {...combobox.menuProps}
        aria-label="Forslag til sted"
        data-slot="place-menu"
        className={comboboxMenu(combobox.open && count > 0)}
      >
        {matches.map((place, index) => (
          <Fragment key={place}>
            {!filtering && index === mainCities.length && (
              <div
                role="separator"
                className="mx-2.5 my-1 shrink-0 border-t border-border"
              />
            )}
            <div
              {...combobox.optionProps(index)}
              className={optionClass(index)}
              onClick={() => pick(place)}
            >
              <span className="min-w-0 truncate">{place}</span>
            </div>
          </Fragment>
        ))}
        {adding && (
          <div
            {...combobox.optionProps(matches.length)}
            aria-label={`Legg til ${adding}`}
            data-slot="place-add"
            className={optionClass(matches.length)}
            onClick={() => pick(adding)}
          >
            <AddIcon size={16} aria-hidden="true" className="shrink-0 text-muted" />
            <span className="min-w-0 truncate">{adding}</span>
            <span className="ml-auto shrink-0 text-xs text-muted">Nytt sted</span>
          </div>
        )}
      </div>
    </div>
  );
}
