import { DT, KEY_DOWN, KEY_JUMP, KEY_LEFT, KEY_RIGHT, KEY_UP } from './constants';
import { ARROW_SPIN_LIVE } from './arrowSpinLive';

export type ArrowFx = 'damage' | 'pop' | 'knock';
export const ARROW_FX: readonly ArrowFx[] = ['damage', 'pop', 'knock'];
export const ARROW_FX_NAME: Record<ArrowFx, string> = { damage: 'Hit points', pop: 'One hit pops', knock: 'Knockback' };
/* the host's rules (rules.ts abArrowFx, abHp): 0 the map's own */
export const ARROW_FX_RULE_NAMES = ['Map default', 'Hit points', 'One hit pops', 'Knockback'] as const;
export const ARROW_HP_RULE_NAMES = ['Map default', '2', '3', '4', '5', '6', '8'] as const;
export const ARROW_HP_RULE_VALUES = [0, 2, 3, 4, 5, 6, 8] as const;

export const ARROW_HP = {
  /* hit points when nothing sets them, and the most a map may set (tuned on Longbow with six Elite bots: rounds of
     about 35 to 75 s, against 4 to 10 s with one hit) */
  hp: 5,
  min: 1,
  max: 8,
  /* a full draw takes two */
  full: 2,
  /* one comes back after this many ticks with no hit, then one more each time again */
  regen: 210,
  /* Knockback ('knock'): the push is this many times the usual (shared/abilitySets.ts ABIL.arrow knockMin..knockMax by
     the draw), unless the mode sets AbCfg.arrowKnock */
  knockMul: 1.7,
} as const;

/* Death arrows (one hit pops) fly further top-down while DEATH_ARROWS_LIVE (shared/deathArrowsLive.ts): their longest
   flight in ticks (the usual is ABIL.arrow.life, 90). At the slowest speed (13 tiles/s) that's about 45 tiles, a usual
   full draw; at full draw it's wall to wall in any arena. */
export const DEATH_ARROW = { life: 210 } as const;

/* the game's arrow effect: its own, else Deadly arrows pops and anything else knocks (the old rule) */
export const arrowFxOf = (c: { arrowFx?: ArrowFx; deadly: boolean } | null | undefined): ArrowFx => c?.arrowFx ?? (c?.deadly ? 'pop' : 'knock');
/* hit points per ball ('damage' games) */
export const arrowHpOf = (c: { hp?: number } | null | undefined) => Math.max(ARROW_HP.min, Math.min(ARROW_HP.max, Math.round(c?.hp ?? ARROW_HP.hp)));
export const isArrowFx = (v: unknown): v is ArrowFx => typeof v === 'string' && (ARROW_FX as readonly string[]).includes(v);

/* ---------- key aim ---------- */
const KEY_AIM = {
  /* how fast the aim turns (rad/s): a half turn in about 0.45 s at full speed */
  turn: 7,
  /* spinning: the speed it starts at (rad/s), and the ticks held to reach full speed */
  turnMin: 2.5,
  ramp: 18,
  /* rolling faster than this (tiles/s) when you start, the aim starts the way you roll */
  roll: 0.5,
} as const;
const MOVE = KEY_UP | KEY_DOWN | KEY_LEFT | KEY_RIGHT;
/* an angle (radians, screen: +y down) as the input's aim code (shared/abilities.ts aimCode, here without the physics) */
export const aimCodeOf = (rad: number) => 1 + (((Math.round((rad / (Math.PI * 2)) * 4096) % 4096) + 4096) % 4096);
const wrap = (a: number) => (a > Math.PI ? a - Math.PI * 2 : a < -Math.PI ? a + Math.PI * 2 : a);
/* the turn this tick (rad) after `held` ticks of turning: the spin's ramp up to KEY_AIM.turn */
const keyAimStep = (held: number, spin = ARROW_SPIN_LIVE) =>
  (spin ? KEY_AIM.turnMin + (KEY_AIM.turn - KEY_AIM.turnMin) * Math.min(1, held / KEY_AIM.ramp) : KEY_AIM.turn) * DT;
/* the angle drawn between two ticks' aims, `t` (0..1) of the way, the short way round */
export const aimLerp = (a: number, b: number, t: number) => wrap(a + wrap(b - a) * t);

/* on: aiming now; a: the aim (radians); held: ticks the aim has been turning (the spin's ramp); k0: the move keys
   already down when you started drawing, still down (they point the first aim and don't turn it: rolling left and
   drawing aims left and stays there; let go and press again to turn) */
interface KeyAim { on: boolean; a: number; held?: number; k0?: number }
export const newKeyAim = (): KeyAim => ({ on: false, a: 0, held: 0, k0: 0 });
interface KeyAimOpts { pass?: number; upHop?: boolean }
/* One input tick of key aim. arrowKey: the Arrows key's bit in this game (0: none); vx, vy: your ball's speed. While
   the key is held: the move keys are taken off and turn the aim (the first tick points it the way you press, else the
   way you roll, else where it was), but for o.pass. The tick you let go still carries the aim (the shot goes that way).
   Returns the keys to send and the aim code for this tick (0: key aim isn't on, the mouse's aim as before). */
export function keyAimTick(s: KeyAim, keys: number, arrowKey: number, vx: number, vy: number, spin = ARROW_SPIN_LIVE, o: KeyAimOpts = {}): { keys: number; aim: number } {
  if (!arrowKey) {
    s.on = false;
    return { keys, aim: 0 };
  }
  if (keys & arrowKey) {
    /* (keys that jump instead: kept out of the aim and sent as they are) */
    const keep = (o.pass ?? 0) | (o.upHop ? KEY_UP : 0), sent = keys;
    keys &= ~keep;
    const out = (sent & ~MOVE & ~(o.upHop ? KEY_JUMP : 0)) | (sent & (o.pass ?? 0) & MOVE) | (o.upHop && sent & KEY_UP ? KEY_JUMP : 0);
    /* (spin: keys carried from before the draw don't turn it) */
    if (spin && s.on) s.k0 = (s.k0 ?? 0) & keys;
    const k = spin && s.on ? keys & ~(s.k0 ?? 0) : keys;
    const ux = (k & KEY_RIGHT ? 1 : 0) - (k & KEY_LEFT ? 1 : 0), uy = (k & KEY_DOWN ? 1 : 0) - (k & KEY_UP ? 1 : 0);
    if (!s.on) {
      s.on = true;
      s.held = 0;
      s.k0 = keys & MOVE;
      if (ux || uy) s.a = Math.atan2(uy, ux);
      else if (Math.hypot(vx, vy) > KEY_AIM.roll) s.a = Math.atan2(vy, vx);
    } else if (spin && ux) {
      /* Left / Right: spin round, as far as held */
      s.a = wrap(s.a + ux * keyAimStep(s.held ?? 0, true));
      s.held = (s.held ?? 0) + 1;
    } else if (ux || uy) {
      /* (spin: Up / Down raise or lower the tip, the way it faces; off: toward the way the keys point) */
      const want = spin ? (uy < 0 ? -Math.PI / 2 : Math.PI / 2) : Math.atan2(uy, ux);
      let e = wrap(want - s.a);
      /* (straight behind: turn the way that keeps it on screen's clockwise, so it never stalls; spin: the way it faces) */
      if (Math.abs(Math.abs(e) - Math.PI) < 1e-6) e = spin ? (Math.cos(s.a) >= 0 ? -uy : uy) * Math.PI : Math.PI;
      const step = keyAimStep(s.held ?? 0, spin);
      s.a = wrap(s.a + Math.max(-step, Math.min(step, e)));
      s.held = Math.abs(e) > step ? (s.held ?? 0) + 1 : 0;
    } else s.held = 0;
    return { keys: out, aim: aimCodeOf(s.a) };
  }
  if (s.on) {
    s.on = false;
    return { keys, aim: aimCodeOf(s.a) };
  }
  return { keys, aim: 0 };
}

/* ---------- the snapshot's arrows block ---------- */
/* SNAP_ARROW_MARK: for each ball listed, id u8, bits u8 (1: an aim u16 follows, the ball is drawing with one; 2: its
   damage u8 follows), then those fields. A ball not listed: no aim shown, no damage. */
export const SNAP_ARROW_MARK = 0xb5;
export function readArrowBlock(b: Uint8Array | undefined): Map<number, { aim: number; dmg: number }> {
  const out = new Map<number, { aim: number; dmg: number }>();
  if (!b) return out;
  let o = 0;
  while (o + 2 <= b.length) {
    const id = b[o], bits = b[o + 1];
    o += 2;
    let aim = 0, dmg = 0;
    if (bits & 1) {
      if (o + 2 > b.length) break;
      aim = b[o] | (b[o + 1] << 8);
      o += 2;
    }
    if (bits & 2) {
      if (o + 1 > b.length) break;
      dmg = b[o++];
    }
    out.set(id, { aim, dmg });
  }
  return out;
}
