import type { KeyboardEvent } from "react";

/**
 * A `radiogroup` of buttons answering the keys a radio group does: the
 * arrows choose the next or the one before, round from the ends, Home and
 * End the first and the last, and Tab stops at the chosen one alone
 * (`radioTab`). `onKeyDown` on the group.
 */
export function radioKeys(event: KeyboardEvent<HTMLElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const radios = [
    ...event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]:not(:disabled)'),
  ];
  const at = radios.indexOf(event.target as HTMLElement);
  if (at < 0) return;
  const { length } = radios;
  const to = {
    ArrowRight: (at + 1) % length,
    ArrowDown: (at + 1) % length,
    ArrowLeft: (at + length - 1) % length,
    ArrowUp: (at + length - 1) % length,
    Home: 0,
    End: length - 1,
  }[event.key];
  if (to === undefined) return;
  event.preventDefault();
  event.stopPropagation();
  radios[to].focus();
  radios[to].click();
}

export const radioTab = (checked: boolean) => (checked ? 0 : -1);
