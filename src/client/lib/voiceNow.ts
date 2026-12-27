/* Voice right now, for the talking lights (ui/voiceNav.tsx: the top bar on every page, and the game's HUD): a tiny
   store with no voice code in it, so the bar can read it while voice itself loads only when needed.
 - Your own state: filled by game/voiceTalk.ts.
 - Who's talking, on your active channel only: the game's connections (game/voice.ts publishes them here) or the
   group's, read from game/groupVoiceStore.ts, the same source as the group page's rows. */
import { useCall } from '../game/callStore';
import { lookOf } from '../ui/avatarLooks';
import { useSyncExternalStore } from 'react';
import type { VoiceChannel } from '../../shared/voice';
import { useGroupVoice } from '../game/groupVoiceStore';

interface VoiceNow {
  /* in voice somewhere (a game's or the group's) */
  on: boolean;
  /* your microphone is on the connections, its level (0 to 1), the channel, and your mic muted */
  talking: boolean;
  /* you're talking now (ownSpeaking): the top bar's light comes on with the key, not when the microphone has opened */
  speaking: boolean;
  level: number;
  channel: VoiceChannel;
  muted: boolean;
  /* nobody on your channel can hear you yet */
  alone: boolean;
  /* the browser holds others' voices until the first click or key on this page (its autoplay rule) */
  locked: boolean;
}
const OFF: VoiceNow = { on: false, talking: false, speaking: false, level: 0, channel: 'team', muted: false, alone: false, locked: false };

let now: VoiceNow = OFF;
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());
const subscribe = (cb: () => void) => {
  subs.add(cb);
  return () => void subs.delete(cb);
};

export function setVoiceNow(v: VoiceNow) {
  if ((Object.keys(v) as (keyof VoiceNow)[]).every((k) => v[k] === now[k])) return;
  now = v;
  tell();
}

/* you're talking now, the same rule as your ring in a game (game/voice.ts ownRing): the talk key down while you may
   talk (at once, before the microphone has opened), or a mic locked on (or open mic) over your Talking threshold */
export function ownSpeaking(t: { may: boolean; muted: boolean; down: boolean; latched: boolean; talking: boolean; level: number }, threshold: number) {
  return t.may && !t.muted && (t.down || ((t.latched || t.talking) && t.level > threshold));
}
export function useVoiceNow(): VoiceNow {
  return useSyncExternalStore(subscribe, () => now);
}

/* ---------- who's in voice with you, and who's talking ---------- */

export interface Speaker {
  key: string;
  name: string;
  ch: VoiceChannel;
  /* their small picture and flair (shared/avatars.ts), when known */
  av?: string;
  flair?: string | null;
}
/* someone you're connected to: their account (for a mute), whether they're talking, muted by you (any mute), a
   teammate in this game, and which call: the game's (by their channel: Team, All or Nearby) or the group's */
export interface Person extends Speaker {
  user?: string;
  talking: boolean;
  muted: boolean;
  mate?: boolean;
  /* their voice's level now (0 to 1, in steps of 0.05) */
  level?: number;
}
let roomPeople: Person[] = [];
let roomKey = '';
/* (game/voice.ts, 20 times a second and on a change; only a change is passed on) */
/* (tests: a dev build lets a script set who's talking, scripts/avatar-e2e.mjs, scripts/voice-list-e2e.mjs; the list it
   sets stays until it sets null, over the game's own 20 a second) */
let pinned = false;
if (import.meta.env?.DEV && typeof window !== 'undefined') Object.assign(window, { __setRoomSpeakers: (l: (Speaker & Partial<Person>)[] | null) => { pinned = false; setRoomPeople((l ?? []).map((s) => ({ talking: true, muted: false, ...s }))); pinned = !!l; }, __setVoiceNow: (v: Partial<VoiceNow>) => setVoiceNow({ ...now, ...v }) });
export function setRoomPeople(list: Person[]) {
  if (pinned) return;
  const key = JSON.stringify(list);
  if (key === roomKey) return;
  roomKey = key;
  roomPeople = list;
  tell();
}

/* everyone on your active channel (one at a time: the game's in a game, the group's elsewhere), talkers first */
export function usePeople(): Person[] {
  const room = useSyncExternalStore(subscribe, () => roomPeople);
  const ch = useSyncExternalStore(subscribe, () => now.channel);
  const g = useGroupVoice();
  const c = useCall();
  /* (a group voice peer's picture: the one last seen for that name, ui/avatarLooks.ts lookOf; a call's the same) */
  const out: Person[] = ch === 'group' ? g.peers.map((p) => ({ key: `g${p.id}`, name: p.name, user: p.user, ch: 'group', talking: p.speaking, muted: p.muted, level: p.level, ...lookOf(p.user ?? p.name) }))
    : ch === 'call' ? c.members.filter((p) => p.link !== 'self' && p.peer).map((p) => ({ key: `c${p.id}`, name: p.name, user: p.name, ch: 'call', talking: !!p.speaking, muted: !!p.muted, level: p.level, ...lookOf(p.name) }))
    : [...room];
  return out.sort((a, b) => Number(b.talking) - Number(a.talking));
}

/* this game's player with account `user` talking now on a channel you hear (game/voice.ts lists only those), and
   which: the group's lists in a game (lib/voiceMarks.ts memberMark) */
function roomTalkCh(user: string, room: readonly Person[] = roomPeople): VoiceChannel | null {
  const u = user.toLowerCase();
  return room.find((p) => p.talking && p.user?.toLowerCase() === u)?.ch ?? null;
}
export function useRoomTalkCh(): (user: string) => VoiceChannel | null {
  const room = useSyncExternalStore(subscribe, () => roomPeople);
  return (user) => roomTalkCh(user, room);
}

/* everyone talking now that you hear (on the active channel) */
export function useSpeakers(): Person[] {
  return usePeople().filter((p) => p.talking);
}
