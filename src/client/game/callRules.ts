/* A voice call's pure state rules (game/callMesh.ts, ui/callSection.tsx, scripts/call-state-test.ts): the phase, the
   line when a call goes, the word on a person's row, and when a call of two can't connect. Kept out of
   game/callStore.ts so they load with the voice code, not on every page. */
import { CALL_MSG, type CallView } from '../../shared/calls';
import type { CallPerson, CallPhase } from './callStore';

/* the phase from the call as World sends it, and the connections: calling (you, and everyone else still ringing),
   connecting (someone in, no connection up yet), live (a connection up, or only people with no path) */
export function callPhase(v: CallView | null, people: readonly CallPerson[]): CallPhase {
  if (!v) return 'idle';
  const others = people.filter((p) => p.link !== 'self');
  const ins = others.filter((p) => p.state === 'in');
  if (!ins.length) return 'calling';
  if (ins.some((p) => p.peer === 'connected')) return 'live';
  if (ins.every((p) => p.link === 'none' || p.link === 'blocked' || p.peer === 'failed')) return 'live';
  return 'connecting';
}

/* the line when the call goes (was: the call you had; met: someone else was in it; ended: World's word for why, when
   the other page left a call of two that couldn't connect directly) */
export function callNote(was: CallView | null, now: CallView | null, met: boolean, ended?: string): string | undefined {
  if (!was || now) return undefined;
  if (ended === 'direct') return CALL_MSG.direct;
  return met ? 'Call ended' : 'No answer';
}

/* a call of two (you and one other in, nobody ringing) whose one connection failed for good without the relay: it
   can't connect, so the page leaves it (game/callMesh.ts) */
export function directFailed(people: readonly CallPerson[]): boolean {
  const others = people.filter((p) => p.link !== 'self');
  return others.length === 1 && others[0].state === 'in' && others[0].link === 'direct' && others[0].peer === 'failed' && !others[0].rl;
}

/* what a person's row says: nothing while in and connected */
export function personWord(p: CallPerson): string {
  if (p.link === 'self') return 'You';
  if (p.state === 'ringing') return 'Ringing';
  if (p.link === 'blocked') return 'Blocked';
  if (p.link === 'none') return 'Can’t connect';
  /* (the same word: someone who blocked you never reads differently from no path; a call of two that fails is left
     with CALL_MSG.direct, directFailed) */
  if (p.peer === 'failed') return 'Can’t connect';
  if (p.peer === 'connected') return '';
  if (p.again) return 'Reconnecting';
  return 'Connecting';
}
