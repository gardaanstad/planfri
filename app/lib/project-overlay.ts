// Projects open in the explorer; any component can request one, such as a
// programme's page opening one of its sections.
export const openProjectEvent = "planfri-open-project";

export function openProject(id: string) {
  window.dispatchEvent(new CustomEvent<string>(openProjectEvent, { detail: id }));
}
