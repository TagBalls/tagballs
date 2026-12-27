import { useSyncExternalStore } from 'react';
import type { GameClient } from '../game/client';
import { lazyPart } from './lazyPart';

let open = false;
const subs = new Set<() => void>();
const set = (v: boolean) => {
  if (open === v) return;
  open = v;
  subs.forEach((s) => s());
};
export const openPeople = () => set(true);
const closePeople = () => set(false);

const PeopleSheet = lazyPart(() => import('./peoplePanel').then((m) => m.PeopleSheet));

export function PeopleLayer({ client }: { client: GameClient }) {
  const on = useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    () => open,
  );
  return on ? <PeopleSheet client={client} onClose={closePeople} /> : null;
}
