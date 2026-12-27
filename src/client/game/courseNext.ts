import { useSyncExternalStore } from 'react';
import type { GameClient } from './client';
import { t } from '../../i18n/t/game';

export interface CoursePick { id: string; name: string }
interface State { open: boolean; next: (CoursePick & { room: string }) | null }
let state: State = { open: false, next: null };
const subs = new Set<() => void>();
const set = (s: Partial<State>) => {
  state = { ...state, ...s };
  for (const f of subs) f();
};
const sub = (f: () => void) => (subs.add(f), () => void subs.delete(f));
export const useCourseNext = () => useSyncExternalStore(sub, () => state);
export const openCourses = () => set({ open: true });
export const closeCourses = () => set({ open: false });
/* the host and co-hosts of a custom game change it (the room refuses anyone else: adminset.rs live_change) */
export const canSwitch = (c: GameClient) => !!c.room?.private && !c.room.cup && !c.room.scrim && !c.room.sandbox && !!(c.me?.host || c.me?.cohost);
/* the course for after this game, in this room only */
const roomOf = (c: GameClient) => c.room?.code ?? c.room?.id ?? '';
export const nextFor = (c: GameClient) => (state.next && state.next.room === roomOf(c) ? state.next : null);

/* switch now: the room's new map at once (from the end screen, its new game starts too) */
export function switchNow(c: GameClient, p: CoursePick) {
  if (p.id === c.room?.mapId) return;
  c.send({ t: 'live', mapId: p.id, ...(c.state.phase === 'ended' ? { restart: true } : {}) });
  set({ next: null, open: false });
}
/* after this game: kept here, told to the room once; null clears it */
export function setNext(c: GameClient, p: CoursePick | null) {
  const was = nextFor(c);
  set({ next: p && c.room ? { ...p, room: roomOf(c) } : null, open: false });
  if (p && p.id !== was?.id) c.send({ t: 'chat', text: t('game.course.nextChat', { name: p.name }), toTeam: false });
  else if (!p && was) c.send({ t: 'chat', text: t('game.course.nextOff'), toTeam: false });
  if (p) watch(c);
}

/* the end screen: the picked course a moment later (the results stay up first), then a fresh start on it */
const AFTER_MS = 4000;
const watched = new WeakSet<GameClient>();
function watch(c: GameClient) {
  if (watched.has(c)) return;
  watched.add(c);
  let timer = 0;
  c.onRoomMsg((m) => {
    if (m.t !== 'end') return;
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      const n = nextFor(c);
      if (!n || !canSwitch(c)) return;
      set({ next: null });
      if (n.id !== c.room?.mapId || c.state.phase === 'ended') c.send({ t: 'live', mapId: n.id, restart: true });
    }, AFTER_MS);
  });
}
