/* Group voice's state for the page (ui/voiceHud.tsx, game/voice.ts): a small module with no voice code in it, so
   every page can read it while the voice itself (game/groupVoice.ts) loads only once you're in a group. */
import { useSyncExternalStore } from 'react';
import type { PeerState } from './voiceMesh';

interface GroupVoicePeer {
  id: number;
  name: string;
  user?: string;
  state: PeerState;
  speaking: boolean;
  muted: boolean;
  /* their voice's level now (0 to 1, steps of 0.05) */
  level?: number;
}
export interface GroupVoiceState {
  on: boolean;
  tx: boolean;
  why?: string;
  err?: string;
  /* someone in voice here is out of reach without a relay (VOICE_MSG.friendsOnly) */
  fo?: boolean;
  peers: GroupVoicePeer[];
}
export const GROUP_VOICE_OFF: GroupVoiceState = { on: false, tx: false, peers: [] };

let state: GroupVoiceState = GROUP_VOICE_OFF;
let stateKey = '';
/* members talking to the group right now, with their level (0 to 1): the rings in a game */
let speakers: { id: number; name: string; user?: string; level: number }[] = [];
const subs = new Set<() => void>();

export function setGroupVoiceState(s: GroupVoiceState) {
  const key = JSON.stringify(s);
  if (key === stateKey) return;
  stateKey = key;
  state = s;
  subs.forEach((f) => f());
}
export const setGroupSpeakers = (list: typeof speakers) => void (speakers = list);
export const groupSpeakers = () => speakers;

const subscribe = (cb: () => void) => {
  subs.add(cb);
  return () => void subs.delete(cb);
};
export function useGroupVoice(): GroupVoiceState {
  return useSyncExternalStore(subscribe, () => state);
}
