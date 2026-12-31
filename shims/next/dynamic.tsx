/**
 * `next/dynamic` without Next.js: the component's code loads when it's first
 * rendered, `loading` in its place meanwhile, or before, by `load`. Loaded,
 * it's there at once (see lazy-part.tsx); drawn by the server, it waits for
 * its code with that in place (React.lazy). With `ssr: false` the server, and
 * the render that hydrates, show `loading` instead; then the component, as in
 * Next. With `ahead`, it's loaded while the page is idle.
 */
import { lazy, Suspense, useState, useSyncExternalStore, type ComponentType, type ReactNode } from "react";
import { lazyPart, loadsAhead, useLazyPart } from "../../app/components/lazy-part";

type Loaded<P> = ComponentType<P> | { default: ComponentType<P> };
const subscribe = () => () => {};

export default function dynamic<P extends object>(
  loader: () => Promise<Loaded<P>>,
  options: { ssr?: boolean; loading?: () => ReactNode; ahead?: boolean } = {},
): ComponentType<P> & { load: () => Promise<unknown> } {
  const part = lazyPart(async () => {
    const loaded = await loader();
    return "default" in loaded ? loaded : { default: loaded };
  });
  if (options.ahead) loadsAhead.push(part.load);
  const Lazy = lazy(part.load);
  const Loading = options.loading;
  function Dynamic(props: P) {
    const live = useSyncExternalStore(subscribe, () => true, () => false);
    const [waits] = useState(!live && options.ssr !== false);
    const module = useLazyPart(part, live && !waits);
    const fallback = Loading ? <Loading /> : null;
    if (options.ssr === false && !live) return fallback;
    // Come in since it first rendered, it's there in this render already.
    const Component = waits ? Lazy : (module ?? part.loaded)?.default;
    return <Suspense fallback={fallback}>{Component ? <Component {...props} /> : fallback}</Suspense>;
  }
  return Object.assign(Dynamic, { load: part.load });
}
