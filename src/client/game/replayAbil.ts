import { BF_ALIVE, BF_FROZEN, BF_STUN, type BallSnap, type GameState, type RoomInfo } from '../../shared/protocol';
import { EGG_ID } from '../../shared/eggball';
import { KEY_LEFT, KEY_RIGHT, KEY_UP, isBigBall } from '../../shared/constants';
import type { MapDef } from '../../shared/map';
import { ffaOn } from '../../shared/ballRules';
import { miniOf } from '../../shared/minis';
import { lerpAngle } from '../../shared/shapes';
import { EXTRAS_MAX, QA, QP, type RecAbExtras, type RecBall } from '../../shared/replayFrame';
import { DEATH_ARROW, readArrowBlock } from '../../shared/arrowAim';
import { ABIL, KEY_AB1, KEY_AB2, KEY_AB3, abilityCfg, arrowFromWire, newAb, readAbBlock, type AbCfg, type AbState, type Arrow } from '../../shared/simData/abilities';
import type { AbilityView } from './client';
import { ARROWS_STATE_MAX } from './replay';

/* ---------- the recorder's cap ---------- */

const AB_STOP = Math.round(EXTRAS_MAX * 0.6);
/* the frame's balls as the recorder writes them: with the ability state until the stream's extras reach AB_STOP, then
   (from the tick it writes its abcut record on) without (recorder.ts; scripts/lib/replayAbilRows.ts runs it on long sim games) */
export function abCapped(w: { extras: number; msg(tick: number, json: string): void }, st: { stopped: boolean }, tick: number, balls: readonly BallSnap[], withAb: () => readonly BallSnap[], stop = AB_STOP): readonly BallSnap[] {
  if (!st.stopped && w.extras >= stop) {
    st.stopped = true;
    w.msg(tick, JSON.stringify({ t: 'abcut' }));
  }
  return st.stopped ? balls : withAb();
}

/* ---------- packing (shared/replayFrame.ts has the layout) ---------- */

const GM_FULL = ABIL.grapple.meter & 255;
const TANK = ABIL.thrust.fuel;
/* the rope's length: 1/32 tiles, up to 1023 */
const LEN_Q = 32;
/* an extra as read: a whole number in [0, 2^31) (anything else, as a hostile caller might pass, is 0) */
const u31 = (v: number | undefined) => (v !== undefined && v >= 0 && v <= 0x7fffffff ? Math.floor(v) : 0);
const clampInt = (v: number, lo: number, hi: number) => (Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : lo);

interface AbExtrasIn {
  s?: AbState;
  aim?: number;
  dmg?: number;
}
/* One ball's extras (0 each at rest). The rope's end (abx, aby) is 0 with no rope: abOntoBalls keeps the last one
   instead, so the frame writes nothing for it. */
function abExtras({ s, aim = 0, dmg = 0 }: AbExtrasIn): { abg: number; abx: number; aby: number; abt: number; aba: number } {
  let abg = 0, abx = 0, aby = 0, abt = 0;
  if (s) {
    const k = (s.k & KEY_AB1 ? 1 : 0) | (s.k & KEY_AB2 ? 2 : 0) | (s.k & KEY_AB3 ? 4 : 0);
    const h = s.hook;
    const len = h ? clampInt(h.len * LEN_Q, 1, 1023) : 0;
    abg = k | ((s.gf & 3) << 3) | ((clampInt(s.gm, 0, 255) ^ GM_FULL) << 5) | (clampInt(s.gl, 0, 255) << 13) | (len << 21);
    if (h) {
      abx = clampInt(h.x * QP, 0, 0x7fffffff);
      aby = clampInt(h.y * QP, 0, 0x7fffffff);
    }
    abt = (clampInt(s.th * QA, -1e9, 1e9) & 4095) | (clampInt((TANK - s.fuel) * 2, 0, 0x7ffff) << 12);
  }
  const aba = s || aim || dmg ? clampInt(s?.chg ?? 0, 0, 127) | (clampInt(s?.cd ?? 0, 0, 127) << 7) | (clampInt(dmg, 0, 15) << 14) | (clampInt(aim, 0, 4096) << 18) : 0;
  return { abg, abx, aby, abt, aba };
}

/* The recorder's frame balls: the snapshot's balls with the extras from its ability block (`ab`) and arrows block
   (`arrows`). `ropes`: each ball's last rope end (the recorder's own, per stream), kept on its frames after the rope
   goes so they cost nothing. Balls with nothing set stay the same objects (never changed: the live page draws from
   them); with neither block and no kept rope end, the same array. */
export function abOntoBalls(balls: readonly BallSnap[], ab: Uint8Array | undefined, arrows: Uint8Array | undefined, ropes?: Map<number, number[]>): readonly RecBall[] {
  if (!ab?.length && !arrows?.length && !ropes?.size) return balls;
  const by = readAbBlock(ab), ar = readArrowBlock(arrows);
  if (!by.size && !ar.size && !ropes?.size) return balls;
  return balls.map((b) => {
    const s = by.get(b.id), r = ar.get(b.id), was = ropes?.get(b.id);
    if (!s && !r && !was) return b;
    const e = abExtras({ s, aim: r?.aim, dmg: r?.dmg });
    if (s?.hook) ropes?.set(b.id, [e.abx, e.aby]);
    else if (was) [e.abx, e.aby] = was;
    const out: RecBall = { ...b };
    if (e.abg) out.abg = e.abg;
    if (e.abx) out.abx = e.abx;
    if (e.aby) out.aby = e.aby;
    if (e.abt) out.abt = e.abt;
    if (e.aba) out.aba = e.aba;
    return out;
  });
}

/* One ball's ability state back from its extras (newAb() at rest), with the arrows block's aim. Every field comes back
   finite and in range whatever the numbers (a hostile file): the reader clamps each extra to [0, 2^31) and every field
   here is masked to its bits. */
function abStateOf(b: RecAbExtras): { s: AbState; aim: number } {
  const s = newAb();
  const g = u31(b.abg), t = u31(b.abt), a = u31(b.aba);
  s.k = (g & 1 ? KEY_AB1 : 0) | (g & 2 ? KEY_AB2 : 0) | (g & 4 ? KEY_AB3 : 0);
  s.gf = (g >>> 3) & 3;
  s.gm = ((g >>> 5) & 255) ^ GM_FULL;
  s.gl = (g >>> 13) & 255;
  const len = (g >>> 21) & 1023;
  if (len) s.hook = { x: u31(b.abx) / QP, y: u31(b.aby) / QP, len: len / LEN_Q, end: Number.MAX_SAFE_INTEGER };
  const tq = t & 4095;
  s.th = (tq >= 2048 ? tq - 4096 : tq) / QA;
  s.fuel = TANK - (t >>> 12) / 2;
  s.chg = a & 127;
  s.cd = (a >>> 7) & 127;
  const dmg = (a >>> 14) & 15;
  if (dmg) s.dmg = dmg;
  return { s, aim: Math.min(4096, (a >>> 18) & 8191) };
}

/* which thruster fires (1 left, 2 right) is not in the snapshot: the room's rule from the keys (server-rs abilities.rs
   ability_input; a gravity map from feel 2, thrustfeel.rs thrust_feel2, less its speed caps and feel 3's ground jump) */
function thrustersFiring(keys: number, s: AbState, cfg: AbCfg, o: { gravity: boolean; feel: number; stunned: boolean }) {
  if (o.stunned || (cfg.fuel && s.fuel <= 0)) return 0;
  if (o.gravity && o.feel >= 2) {
    const ux = (keys & KEY_RIGHT ? 1 : 0) - (keys & KEY_LEFT ? 1 : 0), up = (keys & KEY_UP) !== 0;
    return (up || ux > 0 ? 1 : 0) | (up || ux < 0 ? 2 : 0);
  }
  return (keys & (KEY_LEFT | KEY_UP) ? 1 : 0) | (keys & (KEY_RIGHT | KEY_UP) ? 2 : 0);
}

/* the game's abilities as client.ts abilitiesAt works them out (null: none) */
const cfgs = new WeakMap<RoomInfo, AbCfg | null>();
function replayAbCfg(room: RoomInfo, mapDef: MapDef): AbCfg | null {
  let c = cfgs.get(room);
  if (c === undefined) {
    const priv = !!room.private, rules = priv ? room.settings?.rules : undefined, m = miniOf(mapDef);
    c = abilityCfg(rules, mapDef, priv, priv && ffaOn(rules), m ? m.teams : true);
    cfgs.set(room, c);
  }
  return c;
}
const arrowLists = new WeakMap<GameState, Arrow[]>();
/* an arrow's longest flight any room gives (gravity maps', Death arrows'), and a little more */
const ARROW_LIFE_MAX = Math.max(ABIL.arrow.life, ABIL.arrow.lifeGravity, DEATH_ARROW.life) + 60;
const arrowsOfState = (st: GameState) => {
  let a = arrowLists.get(st);
  if (!a) {
    a = [];
    const list = Array.isArray(st.arrows) ? st.arrows : [];
    for (let i = 0; i < list.length && a.length < ARROWS_STATE_MAX; i++) {
      const x = arrowFromWire(list[i]);
      if (x && x.end - x.at <= ARROW_LIFE_MAX) a.push(x);
    }
    arrowLists.set(st, a);
  }
  return a;
};
function arrowsAt(all: readonly Arrow[], t: number, balls: number): Arrow[] {
  const cap = Math.max(1, balls) * ABIL.arrow.max * 2, out: Arrow[] = [];
  for (const x of all) {
    if (x.at > t + 1 || x.end + ABIL.arrow.stay + 1 < t) continue;
    out.push(x);
    if (out.length >= cap) break;
  }
  return out;
}

/* a Replay's stored values (replay.ts abOf) as the five fields */
const NO_AB: RecAbExtras = {};
const AB_KEYS = ['abg', 'abx', 'aby', 'abt', 'aba'] as const;
function abFields(v: readonly number[] | undefined): RecAbExtras {
  if (!v) return NO_AB;
  const o: RecAbExtras = {};
  for (let i = 0; i < AB_KEYS.length; i++) if (v[i]) o[AB_KEYS[i]] = v[i];
  return o;
}

/* what replayAbView reads of a Replay (client/game/replay.ts) */
interface ReplayAbSource {
  frames: readonly { tick: number; balls: ReadonlyMap<number, BallSnap> }[];
  ab: ReadonlyMap<number, unknown>;
  abOf(id: number, i: number): readonly number[] | undefined;
  abCut?: number;
  init: { map: MapDef };
  roomAt(t: number): RoomInfo;
  stateAt(t: number): GameState;
}

/* last frame at or before t (0 before the first) */
function frameAt(frames: ReplayAbSource['frames'], t: number) {
  let lo = 0, hi = frames.length - 1, ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].tick <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

export function replayAbView(replay: ReplayAbSource, t: number, follow: number): AbilityView | undefined {
  const f = replay.frames;
  if (!f.length) return undefined;
  const room = replay.roomAt(t);
  const cfg = room ? replayAbCfg(room, replay.init.map) : null;
  if (!cfg) return undefined;
  const balls = new Map<number, AbState>(), aims = new Map<number, number>();
  const k = frameAt(f, t), a = f[k], b = f[Math.min(f.length - 1, k + 1)];
  const u = b === a ? 0 : Math.max(0, Math.min(1, (t - a.tick) / Math.max(1, b.tick - a.tick)));
  const thrusters = cfg.kinds.includes('thrusters'), gravity = !!room.gravity, feel = room.tf ?? 1;
  let stunned = false;
  /* (none after the recorder's cap: recorder.ts AB_STOP) */
  const kept = replay.ab.size > 0 && !(replay.abCut !== undefined && t >= replay.abCut);
  if (kept) for (const [id, sb] of a.balls) {
    if (!(sb.flags & BF_ALIVE) || isBigBall(id) || id === EGG_ID) continue;
    const { s, aim } = abStateOf(abFields(replay.abOf(id, k)));
    const st = (sb.flags & (BF_STUN | BF_FROZEN)) !== 0;
    if (id === follow) stunned = st;
    s.hv = !!(cfg.slot.heavy && s.k & cfg.slot.heavy) && (!cfg.meter || Math.min(s.fuel, cfg.meter) > 0);
    if (thrusters) {
      const nb = b.balls.get(id);
      if (u > 0 && nb && nb.flags & BF_ALIVE) s.th = lerpAngle(s.th, abStateOf(abFields(replay.abOf(id, Math.min(f.length - 1, k + 1)))).s.th, u);
      s.thr = thrustersFiring(sb.keys ?? 0, s, cfg, { gravity, feel, stunned: st });
    }
    /* (no Grapple aim in the file: no guide line for the followed ball) */
    if (id === follow && cfg.slot.grapple && !s.hook) s.k &= ~cfg.slot.grapple;
    if (aim) aims.set(id, aim);
    balls.set(id, s);
  }
  return { cfg, balls, arrows: arrowsAt(arrowsOfState(replay.stateAt(t)), t, a.balls.size), tick: t, you: follow, aim: aims.get(follow) ?? 0, aims, keyAim: false, stunned };
}
