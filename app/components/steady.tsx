import { type ComponentType, memo, type ReactNode, useInsertionEffect, useState } from "react";

type Props = Record<string, unknown>;

/** A function standing in for each one a component is handed, calling the one it was handed last. */
function standIns() {
  let last: Props = {};
  const made: Record<string, (...args: unknown[]) => unknown> = {};
  return {
    for(props: Props) {
      const handed = { ...props };
      for (const name in props)
        if (typeof props[name] === "function")
          handed[name] = made[name] ??= (...args) => (last[name] as (...args: unknown[]) => unknown)(...args);
      return handed;
    },
    take(props: Props) {
      last = props;
    },
  };
}

/**
 * `Component`, drawn again only as what it shows changes: memoized, and
 * handed its functions as ones that stay the same, so what renders it needn't
 * keep them (the explorer makes all of its own anew, each time it renders).
 * For functions called as something happens, not while rendering, and not for
 * those that draw. Objects and elements it's handed still have to be kept.
 */
export function steady<P extends object>(Component: ComponentType<P>): (props: P) => ReactNode {
  const Kept = memo(Component as ComponentType<Props>);
  return function Steady(props: P) {
    const [handlers] = useState(standIns);
    // Before any other effect of the same commit, which may call them.
    useInsertionEffect(() => handlers.take(props as Props));
    return <Kept {...handlers.for(props as Props)} />;
  };
}
