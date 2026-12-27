import { useEffect, useMemo, useReducer, useRef, useSyncExternalStore } from 'react';
import type { GameClient } from './client';

/* The picked values, rendering again when any of them changed (each compared with ===). Pick stable things: the
   client's objects that are replaced on a message (state, players, room, end, me), numbers and strings. */
export function useClientSel<T extends readonly unknown[]>(client: GameClient, pick: (c: GameClient) => T): T {
  const last = useRef<T | null>(null);
  const subscribe = useMemo(() => (l: () => void) => client.subscribe(l), [client]);
  const get = () => {
    const v = pick(client);
    const p = last.current;
    if (p && p.length === v.length && p.every((x, i) => x === v[i])) return p;
    last.current = v;
    return v;
  };
  return useSyncExternalStore(subscribe, get, get);
}

/* Renders again on every message the client emits for, as the page itself did before: for a part whose reads are
   many and varied (the scoreboard, a lobby). */
export function useClientTick(client: GameClient) {
  const subscribe = useMemo(() => (l: () => void) => client.subscribe(l), [client]);
  return useSyncExternalStore(subscribe, () => client.emits, () => client.emits);
}

/* As useClientTick, but drawn again at most once every `ms` (the in-game scoreboard: chat lines, pings and stats come
   in bursts; a few redraws a second is plenty for a table, and none while it is closed: it isn't mounted then). The
   last change in a burst is always drawn, `ms` after the one before. */
export function useClientTickEvery(client: GameClient, ms: number) {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    let last = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const fire = () => {
      timer = null;
      last = performance.now();
      bump();
    };
    const off = client.subscribe(() => {
      if (timer) return;
      const wait = last + ms - performance.now();
      if (wait <= 0) fire();
      else timer = setTimeout(fire, wait);
    });
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
  }, [client, ms]);
}

/* A small store for things the page used to keep in its own state and set from the frame loop or an event (toasts,
   the center callout): the part that shows them subscribes here, so setting one doesn't render the whole page. */
export class HudStore<T> {
  private ls = new Set<() => void>();
  private ver = 0;
  constructor(public value: T) {}
  set(v: T) {
    if (v === this.value) return;
    this.value = v;
    this.ver++;
    this.ls.forEach((l) => l());
  }
  update(f: (v: T) => T) {
    this.set(f(this.value));
  }
  subscribe = (l: () => void) => {
    this.ls.add(l);
    return () => void this.ls.delete(l);
  };
  version = () => this.ver;
}
export function useHudStore<T>(s: HudStore<T>): T {
  useSyncExternalStore(s.subscribe, s.version, s.version);
  return s.value;
}
