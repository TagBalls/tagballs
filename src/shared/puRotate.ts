import { POWERUPS, type PowerupKind } from './constants';
import type { Feature, MapDef } from './map';
import { cleanViewZoom } from './boxy';

/* the powerups a rotating orb turns through, in a game that allows these */
function rotList(f: Pick<Feature, 'pick'>, allowed: readonly PowerupKind[]): PowerupKind[] {
  const own = (f.pick ?? []).filter((k) => allowed.includes(k));
  return own.length ? own : [...allowed];
}

/* which step of its list an orb is on at `tick`, and the tick it turns next */
function rotStep(f: Pick<Feature, 'rot' | 'i'>, tick: number): { step: number; next: number } {
  const rot = f.rot ?? 1;
  const t = Math.max(0, tick) + ((f.i * 7919) % rot);
  const step = Math.floor(t / rot);
  return { step, next: tick + (rot - (t % rot)) };
}

/* what a rotating orb gives at `tick`, and what it turns to next (null for an orb that doesn't rotate) */
export function rotKind(f: Pick<Feature, 'rot' | 'i' | 'pick'>, tick: number, allowed: readonly PowerupKind[]): { kind: PowerupKind; next: PowerupKind; at: number } | null {
  if (!f.rot) return null;
  const list = rotList(f, allowed);
  if (!list.length) return null;
  const { step, next } = rotStep(f, tick);
  return { kind: list[step % list.length], next: list[(step + 1) % list.length], at: next };
}

/* a powerup's code (a powerup feature's state: 1 + its POWERUPS index) */
export const puCode = (k: PowerupKind) => POWERUPS.indexOf(k) + 1;

/* the Phase 3 map settings as saved (rotating orbs, checkpoint picking, Nimble gravity): known values only */
/* (and Box movement and the side-view zoom, shared/boxy.ts) */
/* (and wall jump switched off, shared/wallJump.ts; a gravity map's jump count and instant pads, server-rs grav-jumps and
   pad-instant) */
export function cleanPhase3(d: Partial<MapDef>): Pick<MapDef, 'puRotate' | 'checkpointPick' | 'gravityStyle' | 'viewZoom' | 'wallJump' | 'jumps' | 'padInstant'> {
  const out: Pick<MapDef, 'puRotate' | 'checkpointPick' | 'gravityStyle' | 'viewZoom' | 'wallJump' | 'jumps' | 'padInstant'> = {};
  if (d.puRotate && typeof d.puRotate === 'object' && !Array.isArray(d.puRotate)) {
    const r: Record<string, number> = {};
    for (const [k, v] of Object.entries(d.puRotate)) if (/^\d{1,4},\d{1,4}$/.test(k) && typeof v === 'number' && v >= 5 && v <= 30) r[k] = Math.round(v);
    if (Object.keys(r).length) out.puRotate = r;
  }
  if (d.checkpointPick === true) out.checkpointPick = true;
  if (d.gravityStyle === 'nimble' || d.gravityStyle === 'box') out.gravityStyle = d.gravityStyle;
  const vz = d.gravity ? cleanViewZoom(d.viewZoom) : undefined;
  if (vz) out.viewZoom = vz;
  if (d.gravity && d.wallJump === false) out.wallJump = false;
  if (d.gravity && Number.isInteger(d.jumps) && d.jumps! >= -1 && d.jumps! <= 5) out.jumps = d.jumps;
  if (d.padInstant === true) out.padInstant = true;
  return out;
}
