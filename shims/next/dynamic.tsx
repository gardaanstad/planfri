/**
 * `next/dynamic` without Next.js, on React.lazy: the component loads when
 * first rendered. With `ssr: false` the server, and the render that
 * hydrates, show `loading` instead; then the component, as in Next.
 */
import { lazy, Suspense, useSyncExternalStore, type ComponentType, type ReactNode } from "react";

type Loaded<P> = ComponentType<P> | { default: ComponentType<P> };
const subscribe = () => () => {};

export default function dynamic<P extends object>(
  loader: () => Promise<Loaded<P>>,
  options: { ssr?: boolean; loading?: () => ReactNode } = {},
): ComponentType<P> {
  const Lazy = lazy(async () => {
    const loaded = await loader();
    return { default: "default" in loaded ? loaded.default : loaded };
  });
  const Loading = options.loading;
  function Dynamic(props: P) {
    const mounted = useSyncExternalStore(subscribe, () => true, () => false);
    const fallback = Loading ? <Loading /> : null;
    if (options.ssr === false && !mounted) return fallback;
    return (
      <Suspense fallback={fallback}>
        <Lazy {...props} />
      </Suspense>
    );
  }
  return Dynamic;
}
