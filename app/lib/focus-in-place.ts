/**
 * Focuses a field without iOS scrolling the page to it, which would shift
 * what is fixed to the screen: out of sight over the screen's top for that
 * one synchronous focus, it isn't chased. Within a tap, so the keyboard
 * comes up.
 */
export function focusInPlace(field: HTMLElement) {
  const { opacity, transform, transition } = field.style;
  Object.assign(field.style, { transition: "none", opacity: "0", transform: "translateY(-2000px)" });
  try {
    field.focus({ preventScroll: true });
  } finally {
    Object.assign(field.style, { opacity, transform, transition });
  }
}
