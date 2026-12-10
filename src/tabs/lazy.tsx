import type { ComponentType } from 'preact';
import { useEffect, useState } from 'preact/hooks';

/**
 * A component whose code is fetched on first render (a dynamic import, so
 * Vite puts it in its own chunk). Renders nothing for the frame or two it
 * takes; after that the module is cached and it renders synchronously.
 */
export function lazyTab(load: () => Promise<ComponentType>): ComponentType {
  let loaded: ComponentType | null = null;
  let pending: Promise<ComponentType> | null = null;
  return function LazyTab() {
    const [Comp, setComp] = useState(() => loaded);
    useEffect(() => {
      if (Comp) return;
      let live = true;
      pending ??= load().then(
        (c) => (loaded = c),
        (err) => {
          pending = null; // let the next visit retry, e.g. after a network blip
          throw err;
        },
      );
      pending.then((c) => live && setComp(() => c)).catch(() => {});
      return () => {
        live = false;
      };
    }, []);
    return Comp ? <Comp /> : null;
  };
}
