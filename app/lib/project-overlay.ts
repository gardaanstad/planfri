// Projects open in the explorer; any component can request one, such as a
// programme's page opening one of its sections.
export const openProjectEvent = "planfri-open-project";

export type OpenProjectDetail = {
  id: string;
  /** In edit mode. */
  edit?: boolean;
};

export function openProject(id: string, { edit }: { edit?: boolean } = {}) {
  window.dispatchEvent(
    new CustomEvent<OpenProjectDetail>(openProjectEvent, { detail: { id, edit } }),
  );
}

// A project pointed at outside the list, such as a programme's section,
// lit up on the map as a hovered card is.
export const highlightProjectEvent = "planfri-highlight-project";

export function highlightProject(id: string, hovering: boolean) {
  window.dispatchEvent(
    new CustomEvent<{ id: string; hovering: boolean }>(highlightProjectEvent, {
      detail: { id, hovering },
    }),
  );
}
