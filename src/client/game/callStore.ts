import { useSyncExternalStore } from 'react';
import type { CallMember, CallRing } from '../../shared/calls';
import type { PeerState } from './voiceMesh';

/* someone in your call as the page shows them: their link (shared/calls.ts) and, once in voice, the connection's
   state, whether they talk now, and your mute of them */
export interface CallPerson extends CallMember {
  peer?: PeerState;
  /* the connection was up and dropped, being tried again */
  again?: boolean;
  /* this pair may use the relay (World's rl): without it a failed connection can't connect directly */
  rl?: true;
  speaking?: boolean;
  level?: number;
  muted?: boolean;
}
export type CallPhase = 'idle' | 'calling' | 'connecting' | 'live';
export interface CallState {
  phase: CallPhase;
  id: string | null;
  members: CallPerson[];
  rings: CallRing[];
  tx: boolean;
  why?: string;
  /* a line for a few seconds: No answer, Call ended, a refusal */
  note?: string;
  /* someone else was in the call at some point (a call that ends after that says Call ended, else No answer) */
  met?: boolean;
  /* the relay is off: a group call connects friends of each other only (CALL_MSG.relayOff) */
  ro?: true;
}
export const CALL_OFF: CallState = { phase: 'idle', id: null, members: [], rings: [], tx: false };

/* names in a line: "Ana", "Ana and Bo", "Ana, Bo and Cy" */
export const callNames = (l: readonly string[]) => (l.length <= 2 ? l.join(' and ') : `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}`);

/* the card's title for your own call */
export function callTitle(c: CallState): string {
  const others = c.members.filter((m) => m.link !== 'self');
  if (c.phase === 'calling') return `Calling ${callNames(others.map((m) => m.name))}`;
  if (c.phase === 'connecting') return others.some((m) => m.again) ? 'Reconnecting' : 'Connecting';
  return `Call with ${callNames(others.filter((m) => m.state === 'in').map((m) => m.name))}`;
}

let state: CallState = CALL_OFF;
let key = '';
const subs = new Set<() => void>();
export function setCallState(s: CallState) {
  const k = JSON.stringify(s);
  if (k === key) return;
  key = k;
  state = s;
  subs.forEach((f) => f());
}
function subscribeCall(cb: () => void) {
  subs.add(cb);
  return () => void subs.delete(cb);
}
export function useCall(): CallState {
  return useSyncExternalStore(subscribeCall, () => state);
}

/* the actions, before the voice code is loaded: each loads it (game/voiceHost.ts) and runs there */
type Actions = {
  start(names: string[]): Promise<string | null>;
  add(names: string[]): Promise<string | null>;
  answer(id: string, yes: boolean): Promise<string | null>;
  leave(): Promise<void>;
};
let actions: Actions | null = null;
let loading: Promise<Actions> | null = null;
export function setCallActions(a: Actions) {
  actions = a;
}
const load = (): Promise<Actions> => {
  if (actions) return Promise.resolve(actions);
  loading ??= import('./voiceHost').then((m) => {
    m.startVoiceHost();
    return actions!;
  });
  return loading;
};
/* null on success, else what to show */
export const startCall = (names: string[]) => load().then((a) => a.start(names));
export const addToCall = (names: string[]) => load().then((a) => a.add(names));
export const answerCall = (id: string, yes: boolean) => load().then((a) => a.answer(id, yes));
export const leaveCall = () => load().then((a) => a.leave());
