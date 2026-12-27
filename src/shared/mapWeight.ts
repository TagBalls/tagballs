import type { MapDef } from './map';
import { defHasPit, pitWanted } from './pit';
import { movablesOf } from './movable';
import { CRUMBLE_CHAR, TRAP_OBJ_KINDS, TRAP_TILE_CHARS } from './traps';

type MapWeightLevel = 'light' | 'medium' | 'heavy';
interface MapWeightPart { label: string; n: number; cost: number }
interface MapWeight { level: MapWeightLevel; score: number; parts: MapWeightPart[] }

/* ms of physics a frame on a slow laptop, per piece */
const WEIGHT_COST = {
  /* a pit ball: 1.1 ms / 120 top-down; on gravity maps they rest on each other, 1.8 ms / 90 */
  pitBall: 0.0095,
  pitBallGravity: 0.02,
  /* each pit ball, per contraption on the map: moving parts keep pit balls awake (Lab: Big, Hangout; Lab: Gravity) */
  pitStir: 0.0007,
  pitStirGravity: 0.003,
  /* a motor (spinner, pendulum): always moving, so its contacts never sleep (Contraptions: 6 motors of its 1.8 ms) */
  motor: 0.2,
  /* a body balls push (crate, see-saw, turnstile, glass, a launcher's cannonballs, an anvil, a movable block or
     shape): asleep until touched */
  body: 0.04,
  /* a rope bridge plank: a body and two joints (Contraptions gravity: 10 planks and 8 contraptions, 0.9 ms) */
  plank: 0.03,
  /* gravity maps: bodies resting on each other keep their contacts awake */
  gravityBodies: 1.5,
  /* a hazard (laser, spike trap, saw, crusher, platform, moving floor) or a track: the Sandbox, 0.2 ms for 27
     hazards and 3 tracks */
  hazard: 0.006,
  track: 0.006,
  /* a crumbling floor: nothing runs until a ball breaks it (Erosion, 324 of them, measured no physics time) */
  crumble: 0.0003,
  /* an elastic band */
  band: 0.05,
  /* a map ball (objects kind 'ball'): a whole ball in the game (guess: a few pit balls' worth) */
  mapBall: 0.05,
  /* a layer above the ground: layer checks for every ball and body (Lab: Layers, small) */
  layer: 0.05,
  /* a map script runs every tick on the server (guess) */
  script: 0.2,
} as const;
const WEIGHT_MEDIUM = 1;
const WEIGHT_HEAVY = 4;

/* bodies each contraption kind adds (contraptions.ts propCount; kept here so this file needs no planck) */
const CT_BODIES: Record<string, number> = { turnstile: 1, seesaw: 1, flap: 1, slider: 1, crate: 1, tramp: 1, glass: 1, dropper: 1, catapult: 1, launcher: 3 };
const CT_MOTOR = new Set(['spinner', 'pendulum']);

export function mapWeight(def: MapDef): MapWeight {
  const grav = !!def.gravity;
  const g = grav ? WEIGHT_COST.gravityBodies : 1;
  const parts: MapWeightPart[] = [];
  const add = (label: string, n: number, each: number) => {
    if (n > 0) parts.push({ label, n, cost: n * each });
  };

  let bodies = 0, motors = 0, planks = 0;
  for (const c of def.contraptions ?? []) {
    if (c.kind === 'bridge') planks += c.segs ?? 8;
    else if (CT_MOTOR.has(c.kind)) motors++;
    else bodies += CT_BODIES[c.kind] ?? 1;
  }
  const mov = movablesOf(def);
  const movable = mov.drawn.length + mov.objs.length;
  const pit = defHasPit(def) ? pitWanted(def) : 0;
  const stirred = (def.contraptions?.length ?? 0) + movable;
  add('Pit balls', pit, grav ? WEIGHT_COST.pitBallGravity + stirred * WEIGHT_COST.pitStirGravity : WEIGHT_COST.pitBall + stirred * WEIGHT_COST.pitStir);
  if (bodies + motors) parts.push({ label: 'Contraptions', n: bodies + motors, cost: (bodies * WEIGHT_COST.body + motors * WEIGHT_COST.motor) * g });
  add('Bridge planks', planks, WEIGHT_COST.plank * g);
  add('Movable blocks', movable, WEIGHT_COST.body * g);

  let hazards = 0, crumbles = 0;
  for (const rows of [def.tiles, ...(def.layers ?? []).map((L) => L?.tiles)])
    for (const r of rows ?? []) for (const ch of r) {
      if (ch === CRUMBLE_CHAR) crumbles++;
      else if (TRAP_TILE_CHARS.includes(ch)) hazards++;
    }
  const objs = def.objects ?? [];
  hazards += objs.filter((o) => (TRAP_OBJ_KINDS as readonly string[]).includes(o.kind)).length;
  add('Hazards', hazards, WEIGHT_COST.hazard);
  add('Crumbling floors', crumbles, WEIGHT_COST.crumble);
  add('Tracks', def.tracks?.length ?? 0, WEIGHT_COST.track);
  add('Bands', objs.filter((o) => o.kind === 'band').length, WEIGHT_COST.band);
  add('Map balls', objs.filter((o) => o.kind === 'ball').length, WEIGHT_COST.mapBall);
  add('Layers', def.layers?.length ?? 0, WEIGHT_COST.layer);
  add('Map script', def.script?.trim() ? 1 : 0, WEIGHT_COST.script);

  parts.sort((a, b) => b.cost - a.cost);
  const score = Math.round(parts.reduce((s, p) => s + p.cost, 0) * 100) / 100;
  return { level: score >= WEIGHT_HEAVY ? 'heavy' : score >= WEIGHT_MEDIUM ? 'medium' : 'light', score, parts };
}

export const WEIGHT_LABEL: Record<MapWeightLevel, string> = { light: 'Light to run', medium: 'Medium to run', heavy: 'Heavy to run' };

/* the hover line: the main pieces, biggest first ("120 pit balls, 28 contraptions, 60 hazards") */
export function weightTip(w: MapWeight, top = 3): string {
  if (!w.parts.length) return `${WEIGHT_LABEL[w.level]}: no moving pieces`;
  const shown = w.parts.slice(0, top).map((p) => (p.label === 'Map script' ? 'a map script' : `${p.n} ${p.label.toLowerCase().replace(p.n === 1 ? /s$/ : /$^/, '')}`));
  return `${WEIGHT_LABEL[w.level]}: ${shown.join(', ')}`;
}
