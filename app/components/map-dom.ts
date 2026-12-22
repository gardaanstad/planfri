/** An element with its classes and what's in it, for what the map holds outside React. */
export function element<Tag extends keyof HTMLElementTagNameMap>(tag: Tag, className: string, ...content: (Node | string)[]) {
  const made = document.createElement(tag);
  if (className) made.className = className;
  made.append(...content);
  return made;
}

/** What a tooltip says of something named: its name, and a quieter line under it. */
export const nameAnd = (name: string, ...line: (Node | string)[]) =>
  element("div", "", element("strong", "block text-ui font-semibold", name), element("span", "mt-0.5 block text-xs text-muted", ...line));
