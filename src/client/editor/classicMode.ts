import type { MapDef } from '../../shared/map';
import { TILE_SWAP, classicIssues, isClassicTile } from '../../shared/classicgameCompat';
import { tidy } from './ops';

const KEY = 'tb.editor.classicMode';
/* the choice saved on this device; no choice yet is Classic */
export function readClassicMode(): boolean {
  try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; }
}
export function writeClassicMode(on: boolean) {
  try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* this visit only */ }
}
export const CLASSIC_TOOLS: ReadonlySet<string> = new Set(['pointer', 'pick', 'paint', 'line', 'rect', 'outline', 'fill', 'erase', 'wire', 'decor']);

/* how many things on the map aren't classic (the badge's count) */
export const notClassicCount = (def: MapDef) => classicIssues(def).reduce((n, i) => n + i.count, 0);

/* the mode a map opens in: the saved choice, but all pieces for a map that already has some the classic game doesn't
   (Classic mode would hide its layers and settings) */
export const classicModeFor = (def: MapDef) => readClassicMode() && notClassicCount(def) === 0;

/* The map with everything the classic game doesn't have taken out, the way the classic export would: tiles become
   what the export writes for them (walls stay walls, the rest floor), walls lose their materials, and the extras go:
   layers, curved and drawn walls, wall styles, objects, contraptions, tracks, terrain, signs, per-piece settings,
   team-sling, tether and ball rules, and portals' extra exits. The map's art and name stay. */
export function stripToClassic(def: MapDef): MapDef {
  const tiles = def.tiles.map((r) => [...r].map((c) => (isClassicTile(c) ? c : TILE_SWAP[c]?.to ?? '.')).join(''));
  const out: MapDef = { ...def, tiles, classic: true };
  for (const k of ['layers', 'shapes', 'drawn', 'wallStyle', 'wallMat', 'objects', 'contraptions', 'tracks', 'terrain', 'signs', 'tether', 'sling', 'collisions',
    'conveyorSpeed', 'bumperKick', 'holes', 'pieceOpts', 'traps', 'bouncy', 'oneWayWeight'] as const) delete (out as unknown as Record<string, unknown>)[k];
  if (out.tagging === false) delete out.tagging;
  if (out.mode === 'egg' || out.mode === 'rally') out.mode = 'ctf';
  /* green and gold portals: neutral */
  if (out.tileTeam) {
    const t = Object.fromEntries(Object.entries(out.tileTeam).filter(([, v]) => v <= 2));
    out.tileTeam = Object.keys(t).length ? t : undefined;
  }
  /* a portal with several exits keeps its first */
  if (out.oneWay?.length) {
    const seen = new Set<string>();
    out.oneWay = out.oneWay.filter(([a]) => { const k = `${a[0]},${a[1]}`; if (seen.has(k)) return false; seen.add(k); return true; });
  }
  return tidy(out);
}
