/* Abilities' sets and the map setting (shared/abilities.ts has the rest): kept free of physics so map saving, the
   editor and pages can read them without the physics engine. */

import { ruleValue, type Phys, type Rules } from './rules';
import type { MapDef } from './map';
import { ARROW_FX, ARROW_HP, ARROW_HP_RULE_VALUES, isArrowFx, type ArrowFx } from './arrowAim';

/* the ability keys' bits in the keys byte (KEY_UP..KEY_ACTION are 1 to 16) */
export const KEY_AB1 = 32;
export const KEY_AB2 = 64;
/* (Ability 3, default F: games with three keyed abilities, Knockout's Arrows; above KEY_ITEM in the input's high byte) */
export const KEY_AB3 = 2048;
export const KEY_ABS = KEY_AB1 | KEY_AB2 | KEY_AB3;

/* the numbers (tiles, seconds as ticks) */
export const ABIL = {
  grapple: {
    /* rope reach by abRope, shortest rope, reel speeds (tiles/s), a rope breaks when something takes you this far past it */
    range: [6, 9, 13] as readonly number[],
    minLen: 1,
    reelKeys: 7,
    reelPull: 5,
    breakPast: 3,
    /* the meter (shared/grappleMeterLive.ts), in ticks of rope: 3 s full (bots' swings measured 35 to 55 ticks, the
       longest about 100, so two or three swings in a row fit but nobody hangs all game), drained one a tick on a rope,
       refilled one every `refill` ticks off it (6 s from empty). Empty, no new rope until it's back to `rearm` (1.5 s).
       A hit that changes your speed by `snapDv` tiles/s in one tick snaps the rope (measured: a Heavy ball ramming you
       at top speed 3.9 to 4.9, a head-on at top speed 6.8, a bomb within about half its reach; a plain ball rolling into
       you at top speed 2.5 to 3.1, so it holds), then `snapLock` ticks before the next. Whole numbers below 256 (but
       snapDv): the snapshot carries them as bytes. */
    meter: 180,
    refill: 2,
    rearm: 45,
    snapDv: 3.5,
    snapLock: 60,
  },
  heavy: {
    /* mass multiple, acceleration share, extra gravity share while falling or not (gravity maps) */
    mass: 3.5,
    accel: 0.55,
    fall: 0.9,
    /* Knockout's meter (AbCfg.meter): ticks of heavy when full, drained one a tick while on, refilled one every
       `refill` ticks while the key is up (a whole number: it rides in the snapshot's fuel byte) */
    meter: 120,
    refill: 2,
  },
  thrust: {
    /* each thruster's push: a share of the map's gravity (gravity maps), or tiles/s² top-down */
    each: 0.95,
    topDown: 7,
    /* no push along the heading past this speed (tiles/s) */
    max: 13,
    /* turning: rad/s² for one thruster, the stabilizer's pull back upright (1/s², gravity maps), turn damping (1/s) */
    torque: 9,
    right: 11,
    damp: 6,
    dampTD: 4,
    /* the most it tilts on a gravity map (rad) */
    maxTilt: 1.3,
    /* fuel (rule abFuel): ticks of one thruster, refilled per tick on the ground, and one every refillAir ticks in the
       air (whole numbers: the snapshot carries it as a byte) */
    fuel: 360,
    refillGround: 4,
    refillAir: 4,
  },
  arrow: {
    /* ticks to full draw, least draw for a shot, speed (tiles/s) from a tap to full draw */
    charge: 40,
    minCharge: 3,
    speedMin: 9,
    speedMax: 18,
    /* share of the map's gravity on an arrow in flight */
    grav: 0.55,
    /* longest flight (ticks): top-down an arrow drops where it is then; gravity maps are closed anyway */
    life: 90,
    lifeGravity: 300,
    cd: 36,
    max: 2,
    /* knockback (tiles/s) from a tap to full draw; a heavy ball takes a share by its mass */
    knockMin: 5,
    knockMax: 11,
    /* the arrow's hit reach beyond a ball's radius, how long a stuck or spent arrow stays (ticks), drawn length */
    r: 0.1,
    stay: 0,
    len: 0.9,
  },
} as const;

export type AbKind = 'grapple' | 'heavy' | 'thrusters' | 'arrows';
export const AB_KINDS: readonly AbKind[] = ['grapple', 'heavy', 'thrusters', 'arrows'];
export const AB_NAME: Record<AbKind, string> = { grapple: 'Grapple', heavy: 'Heavy', thrusters: 'Thrusters', arrows: 'Arrows' };

/* the sets a game can give (rule `abilities` 2.. and MapDef.abilities.set): index 0 is none */
export const AB_SETS: readonly (readonly AbKind[])[] = [[], ['grapple'], ['heavy'], ['grapple', 'heavy'], ['thrusters'], ['arrows'], ['grapple', 'arrows'], ['heavy', 'arrows'], ['thrusters', 'arrows']];
export const abSetId = (kinds: readonly AbKind[]) => kinds.join('+');
export const AB_SET_IDS = AB_SETS.map(abSetId);
export const abSetName = (kinds: readonly AbKind[]) => (kinds.length ? kinds.map((k, i) => (i ? AB_NAME[k].toLowerCase() : AB_NAME[k])).join(' and ') : 'Off');
/* the map setting as saved: a set id, and Deadly arrows / fuel on; fx and hp: the arrow effect and hit points
   (shared/arrowAim.ts; fx beats deadly where it's set) */
export interface MapAbilities { set: string; deadly?: boolean; fuel?: boolean; fx?: ArrowFx; hp?: number }
export function cleanMapAbilities(v: unknown): MapAbilities | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  const set = typeof o.set === 'string' ? o.set : '';
  if (!set || !AB_SET_IDS.includes(set)) return undefined;
  const hp = typeof o.hp === 'number' && Number.isInteger(o.hp) && o.hp >= ARROW_HP.min && o.hp <= ARROW_HP.max ? o.hp : 0;
  return { set, ...(o.deadly === true ? { deadly: true } : {}), ...(o.fuel === true ? { fuel: true } : {}), ...(isArrowFx(o.fx) ? { fx: o.fx } : {}), ...(hp ? { hp } : {}) };
}

/* rule `abilities`: 0 the map's own, 1 off, then each set */
export const AB_RULE_NAMES = ['Map default', 'Off', ...AB_SETS.slice(1).map(abSetName)] as const;
export const AB_ROPE_NAMES = ['Short', 'Normal', 'Long'] as const;
export const AB_REEL_NAMES = ['Off', 'Up and down', 'Pulls in'] as const;
export const AB_MAP_NAMES = ['Map default', 'Off', 'On'] as const;

/* A game's abilities: which, the key each one is on, and the settings */
export interface AbCfg {
  kinds: AbKind[];
  /* the key bit each keyed ability is on (thrusters use the move keys) */
  slot: Partial<Record<AbKind, number>>;
  rope: number;
  reel: 0 | 1 | 2;
  fuel: boolean;
  deadly: boolean;
  /* arrows hit teammates too (free for all, everyone-for-themselves mini-games) */
  ffa: boolean;
  /* the room's physics (ball size, for fitBall) */
  phys?: Phys;
  /* Heavy runs on a meter of this many ticks (Knockout; 0 or missing: as long as you hold it). The meter is the
     ball's fuel (AbState.fuel), as thrusters' fuel is (a game never has both). */
  meter?: number;
  /* balls bounce off each other this much (restitution, over the usual 0.2: Knockout's hits knock) */
  bump?: number;
  /* what an arrow hit does (shared/arrowAim.ts: 'damage' hit points, 'pop' at once, 'knock' a hard push; missing: deadly
     pops, else the usual push), hit points in 'damage' games, and the push's multiple (missing: arrowKnockOf) */
  arrowFx?: ArrowFx;
  hp?: number;
  arrowKnock?: number;
}
/* the arrow effect and hit points the host's rules (abArrowFx, abHp) or the map ask for */
function arrowPick(rules: Rules | undefined, map: MapAbilities | undefined): { fx?: ArrowFx; hp?: number } {
  const r = ruleValue(rules, 'abArrowFx'), h = ruleValue(rules, 'abHp');
  const fx = r >= 1 ? ARROW_FX[r - 1] : map?.fx;
  const hp = h >= 1 ? ARROW_HP_RULE_VALUES[h] : map?.hp;
  return { ...(fx ? { fx } : {}), ...(hp ? { hp } : {}) };
}

const setOf = (id: string | undefined): AbKind[] => [...(AB_SETS[AB_SET_IDS.indexOf(id ?? '')] ?? [])];

/* The game's abilities: the host's pick (custom games), else the map's own. Public games never have any. */
export function abilityCfg(rules: Rules | undefined, def: Pick<MapDef, 'abilities' | 'mode' | 'mini'> & { sumo?: boolean } | null | undefined, isPrivate: boolean, ffa = false, teamsMini = true): AbCfg | null {
  /* Knockout (shared/knock.ts), public games too: Heavy, Grapple and Arrows on three keys, unless the host picked a set */
  const knock = def?.mode === 'knock' || (def?.mode === 'mini' && def.mini === 'knockout');
  if (knock && (!isPrivate || ruleValue(rules, 'abilities') === 0) && !def?.abilities?.set) {
    const teams = def?.mode === 'knock' && isPrivate && ruleValue(rules, 'knockTeams') !== 0;
    /* (Sumo, MapDef.sumo: Heavy alone, on Ability 1) */
    if (def?.mode === 'knock' && def.sumo) return { ...KNOCK_SET, kinds: ['heavy'], slot: { heavy: KEY_AB1 }, ffa: !teams };
    /* (the host's arrow rules over Knockout's own effect) */
    const ap = isPrivate ? arrowPick(rules, undefined) : {};
    return { ...KNOCK_SET, slot: { ...KNOCK_SET.slot }, kinds: [...KNOCK_SET.kinds], ffa: !teams, ...(ap.fx ? { arrowFx: ap.fx, deadly: ap.fx === 'pop' } : {}), ...(ap.hp ? { hp: ap.hp } : {}) };
  }
  /* Heavyweights (shared/heavyweights.ts), public games too: Heavy alone on Ability 1, on Knockout's meter, and a
     harder bounce between balls (HW_BUMP: a hit at speed sends you flying; a lean below the solver's threshold is
     still a lean) */
  if (def?.mode === 'mini' && def.mini === 'heavyweights' && (!isPrivate || ruleValue(rules, 'abilities') === 0) && !def.abilities?.set) {
    return { ...KNOCK_SET, kinds: ['heavy'], slot: { heavy: KEY_AB1 }, bump: HW_BUMP, ffa: !(isPrivate && ruleValue(rules, 'hwTeams') !== 0) };
  }
  if (!isPrivate && !knock) return null;
  const v = isPrivate ? ruleValue(rules, 'abilities') : 0;
  const kinds = v === 1 ? [] : v >= 2 ? [...(AB_SETS[v - 1] ?? [])] : setOf(def?.abilities?.set);
  if (!kinds.length) return null;
  const keyed = (['grapple', 'arrows', 'heavy'] as const).filter((k) => kinds.includes(k));
  const slot: AbCfg['slot'] = {};
  keyed.forEach((k, i) => (slot[k] = i ? KEY_AB2 : KEY_AB1));
  const pick = (k: 'abFuel' | 'abDeadly', map: boolean | undefined) => {
    const r = ruleValue(rules, k);
    return r === 2 ? true : r === 1 ? false : !!map;
  };
  /* arrows: the host's effect, else their Deadly arrows switch over the map's effect, else the map's */
  const ap = arrowPick(rules, def?.abilities);
  const dr = ruleValue(rules, 'abDeadly');
  const fx = ruleValue(rules, 'abArrowFx') ? ap.fx : dr === 2 ? 'pop' : dr === 1 && ap.fx === 'pop' ? undefined : ap.fx;
  return {
    kinds,
    slot,
    rope: ABIL.grapple.range[ruleValue(rules, 'abRope')] ?? ABIL.grapple.range[1],
    reel: (ruleValue(rules, 'abReel') as 0 | 1 | 2) ?? 1,
    fuel: pick('abFuel', def?.abilities?.fuel),
    deadly: fx ? fx === 'pop' : pick('abDeadly', def?.abilities?.deadly),
    ffa: ffa || !teamsMini,
    ...(fx ? { arrowFx: fx } : {}),
    ...(ap.hp ? { hp: ap.hp } : {}),
  };
}
export const sameCfg = (a: AbCfg | null | undefined, b: AbCfg | null | undefined) =>
  (!a && !b) || (!!a && !!b && a.kinds.join() === b.kinds.join() && a.rope === b.rope && a.reel === b.reel && a.fuel === b.fuel && a.deadly === b.deadly && a.ffa === b.ffa && a.phys === b.phys && (a.meter ?? 0) === (b.meter ?? 0) && (a.bump ?? 0) === (b.bump ?? 0) && a.slot.arrows === b.slot.arrows && a.arrowFx === b.arrowFx && (a.hp ?? 0) === (b.hp ?? 0) && (a.arrowKnock ?? 0) === (b.arrowKnock ?? 0));
/* Heavyweights' bounce between balls (restitution over 1: measured with a heavy ram at top speed, 4.7 tiles/s at 0.65,
   6.4 at 1.3) */
export const HW_BUMP = 1.3;
/* Knockout's abilities (shared/knock.ts): Heavy on Ability 1 (hold, on a meter), Grapple on Ability 2 (a normal rope that
   reels you in) and Arrows on Ability 3 */
export const KNOCK_SET: Readonly<Omit<AbCfg, 'ffa'>> = {
  kinds: ['heavy', 'grapple', 'arrows'],
  slot: { heavy: KEY_AB1, grapple: KEY_AB2, arrows: KEY_AB3 },
  rope: ABIL.grapple.range[1],
  reel: 2,
  fuel: false,
  deadly: false,
  meter: ABIL.heavy.meter,
  bump: 0.65,
  arrowFx: 'knock',
};

/* the lobby and HUD tag */
export const abilityTag = (c: AbCfg | null) => (c ? `Abilities: ${abSetName(c.kinds)}${!c.kinds.includes('arrows') ? '' : c.arrowFx === 'damage' ? `, ${Math.round(c.hp ?? ARROW_HP.hp)} hit points` : c.deadly ? ', deadly' : ''}` : '');

