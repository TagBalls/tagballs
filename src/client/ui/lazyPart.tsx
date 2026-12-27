import { Suspense, createElement, lazy, useState, type ComponentType, type ReactNode } from 'react';

export function lazyPart<P extends object>(load: () => Promise<ComponentType<P>>, fallback: ReactNode = null) {
  const L = lazy(() => load().then((c) => ({ default: c })));
  return function LazyPart(p: P) {
    return <Suspense fallback={fallback}>{createElement(L as unknown as ComponentType<P>, p)}</Suspense>;
  };
}

export function readyPart<P extends object>(load: () => Promise<ComponentType<P>>, fallback: ReactNode = null) {
  let C: ComponentType<P> | null = null;
  let p: Promise<ComponentType<P>> | null = null;
  const get = () => (p ??= load().then((c) => (C = c), (e) => {
    p = null;
    throw e;
  }));
  const L = lazy(() => get().then((c) => ({ default: c })));
  function ReadyPart(props: P) {
    /* (picked once: switching from the lazy part to the loaded one would mount it again) */
    const [loaded] = useState(() => C);
    return loaded ? createElement(loaded, props) : <Suspense fallback={fallback}>{createElement(L as unknown as ComponentType<P>, props)}</Suspense>;
  }
  ReadyPart.preload = get;
  /* (its file is in) */
  ReadyPart.ready = () => !!C;
  return ReadyPart;
}
