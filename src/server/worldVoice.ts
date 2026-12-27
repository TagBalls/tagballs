/* World's voice blocks at a join: before a join ticket is answered,
   World tells the room which of its members blocked the joiner, and retries in the background what it could not tell.
   Plain functions over the World state they name (VoiceHost); World keeps that state. */
import { blockedBy } from './social';
import type { World } from './worker';

type VoiceHost = Pick<World, 'membersOf' | 'roomCall' | 'rustNote' | 'sql' | 'voiceBgRun' | 'voiceBgWait' | 'voiceHoldMs' | 'voiceRetryMs' | 'voiceRetryWaitMs' | 'voiceWaitEach' | 'voiceWaiting'>;
/* voice-blocks (World.voiceHold): at most this many calls while a join waits (a Worker keeps 6 connections open at
   once; more would wait a round, and the wait would show the count), and at most this many background calls waiting */
const VOICE_HOLD_CALLS = 6;
const VOICE_RETRY_MAX = 1000;
const VOICE_RETRY_EACH = 64;
/* a pair World tells in the background (World.voiceRetry): `by`'s list in `room` names `user` */
export type VoiceWait = { room: string; by: number; user: number; step: number; gen: number; timer: ReturnType<typeof setTimeout> | null };
export async function voiceHold(w: VoiceHost, room: string, user: number, members: readonly number[]): Promise<void> {
  if (!members.some((m) => m !== user)) return;
  const t0 = performance.now();
  const by = blockedBy(w.sql, user, members);
  const now = by.slice(0, VOICE_HOLD_CALLS);
  const ok = await Promise.all((now.length ? now : [user]).map((m) => voiceTell(w, room, m, user, w.voiceHoldMs)));
  const failed = now.filter((_, i) => !ok[i]);
  console.log(`voice-hold ${Math.round(performance.now() - t0)} ms, ${ok.length} calls, ${ok.filter((x) => !x).length} unanswered`);
  if (ok.some((x) => !x)) w.rustNote('voice-hold', 'voice blocks: a room did not answer at a join; the join went ahead, the call is retried in the background');
  if (failed.length) voiceRetry(w, room, user, failed, 1);
  if (by.length > VOICE_HOLD_CALLS) voiceRetry(w, room, user, by.slice(VOICE_HOLD_CALLS), 0);
}
/* one voice-block call (`by`'s list in `room` names `user`): true when the room took it or is on older code (404);
   false on a failure, a 5xx or no answer within `ms` */
function voiceTell(w: VoiceHost, room: string, by: number, user: number, ms: number): Promise<boolean> {
  return voiceCall(w, room, by, user, ms, 1).ok;
}
/* (`ok`: that answer; `landed`: when the call itself is over, answered, failed or cut off, which can be after `ok`) */
function voiceCall(w: VoiceHost, room: string, by: number, user: number, ms: number, on: 0 | 1): { ok: Promise<boolean>; landed: Promise<boolean> } {
  const told = w.roomCall(room, `voice-block?user=${by}&other=${user}&on=${on}`, { method: 'POST' }, ms).then((r) => (void r.body?.cancel().catch(() => {}), r.ok || r.status === 404), () => false);
  let timer: ReturnType<typeof setTimeout> | null = null;
  const late = new Promise<boolean>((res) => (timer = setTimeout(() => res(false), ms)));
  return { ok: Promise.race([told, late]).finally(() => timer !== null && clearTimeout(timer)), landed: told };
}
function voiceRetry(w: VoiceHost, room: string, user: number, blockers: number[], step: number) {
  const each = (k: string) => w.voiceWaitEach.get(k) ?? 0;
  let full = false;
  for (const b of blockers) {
    const key = `${room}\n${b}\n${user}`;
    const e = w.voiceWaiting.get(key);
    if (e) {
      voiceSchedule(w, key, e, step);
      continue;
    }
    if (w.voiceWaiting.size >= VOICE_RETRY_MAX || each(`u ${user}`) >= VOICE_RETRY_EACH || each(`r ${room}`) >= VOICE_RETRY_EACH) {
      full = true;
      continue;
    }
    const n: VoiceWait = { room, by: b, user, step, gen: 0, timer: null };
    w.voiceWaiting.set(key, n);
    w.voiceWaitEach.set(`u ${user}`, each(`u ${user}`) + 1);
    w.voiceWaitEach.set(`r ${room}`, each(`r ${room}`) + 1);
    voiceSchedule(w, key, n, step);
  }
  if (full) w.rustNote('voice-retry-full', `voice blocks: background calls full (${VOICE_RETRY_MAX} in all, ${VOICE_RETRY_EACH} for one player or room); a room was not told`);
}
function voiceDone(w: VoiceHost, key: string) {
  const e = w.voiceWaiting.get(key);
  if (!e) return;
  if (e.timer !== null) clearTimeout(e.timer);
  w.voiceWaiting.delete(key);
  for (const k of [`u ${e.user}`, `r ${e.room}`]) {
    const n = (w.voiceWaitEach.get(k) ?? 1) - 1;
    if (n > 0) w.voiceWaitEach.set(k, n);
    else w.voiceWaitEach.delete(k);
  }
}
function voiceSchedule(w: VoiceHost, key: string, e: VoiceWait, step: number) {
  if (e.timer !== null) clearTimeout(e.timer);
  e.timer = null;
  e.step = step;
  const gen = ++e.gen;
  const wait = w.voiceRetryMs[step];
  if (wait === undefined) {
    voiceDone(w, key);
    w.rustNote('voice-retry-gave-up', `voice blocks: a room was not told after ${step} tries; the pair can hear each other there until either one joins again`);
    return;
  }
  e.timer = setTimeout(() => void voiceTry(w, key, e, gen), wait);
  /* (Node, in tests: a waiting try never keeps the process up) */
  (e.timer as { unref?: () => void }).unref?.();
}
function voiceBlocked(w: VoiceHost, by: number, user: number) {
  return !!w.sql.get('SELECT 1 x FROM blocks WHERE user_id = ? AND blocked_id = ?', by, user);
}
async function voiceTry(w: VoiceHost, key: string, e: VoiceWait, gen: number) {
  e.timer = null;
  /* (a repeat join started the tries again meanwhile, or the pair is done: this try's answer is not used) */
  const mine = () => w.voiceWaiting.get(key) === e && e.gen === gen;
  try {
    /* (checked when its turn in the queue comes: a lifted block or a blocker who left is dropped, counted as told) */
    const ok = await voiceBg(w, () => {
      if (!w.membersOf(e.room).includes(e.by) || !voiceBlocked(w, e.by, e.user)) return Promise.resolve(true);
      const c = voiceCall(w, e.room, e.by, e.user, w.voiceRetryWaitMs, 1);
      void c.landed.then(() => {
        if (!voiceBlocked(w, e.by, e.user)) void voiceBg(w, () => voiceCall(w, e.room, e.by, e.user, w.voiceRetryWaitMs, 0).ok);
      }).catch(() => {});
      return c.ok;
    });
    if (!mine()) return;
    if (ok) voiceDone(w, key);
    else voiceSchedule(w, key, e, e.step + 1);
  } catch {
    if (mine()) voiceDone(w, key);
  }
}
function voiceBg(w: VoiceHost, f: () => Promise<boolean>): Promise<boolean> {
  return new Promise<boolean>((res) => {
    const go = () => {
      w.voiceBgRun++;
      f().catch(() => false).then(res).finally(() => {
        w.voiceBgRun--;
        w.voiceBgWait.shift()?.();
      });
    };
    if (w.voiceBgRun < VOICE_HOLD_CALLS) go();
    else w.voiceBgWait.push(go);
  });
}
