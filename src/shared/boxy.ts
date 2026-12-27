import type { MapDef } from './map';
import { BOXY_LIVE } from './boxyLive';
import { ruleValue, type Rules } from './rules';

export { BOXY_LIVE };

/* Is Box movement on in this game? The host's rule, else the map's setting; gravity maps only, never in mini-games or
   arenas with a ceiling. Public games pass no rules: the map's. */
export function boxyOn(rules: Rules | undefined, def: Pick<MapDef, 'mode' | 'shell' | 'gravity' | 'gravityStyle'> | null | undefined, live = BOXY_LIVE): boolean {
  if (!live || !def || !def.gravity || def.mode === 'mini' || def.shell) return false;
  const v = rules ? ruleValue(rules, 'boxy') : 0;
  if (v === 1) return true;
  if (v === 2) return false;
  return def.gravityStyle === 'box';
}

/* ---------- side-view zoom ---------- */
const SIDE_ZOOM_MAX = 2;
/* a map's zoom as saved: 1 to SIDE_ZOOM_MAX in quarter steps; 1 or anything else is none */
export function cleanViewZoom(v: unknown): number | undefined {
  if (typeof v !== 'number' || !Number.isFinite(v)) return undefined;
  const q = Math.round(Math.max(1, Math.min(SIDE_ZOOM_MAX, v)) * 4) / 4;
  return q > 1 ? q : undefined;
}
/* How many times as far each way the view shows on this map (1: the fair view). isPrivate: a custom room (custom games,
   solo and course runs, offline); pick: the player's setting (0 or missing: the map's). */
export function sideZoom(def: Pick<MapDef, 'gravity' | 'viewZoom'> | null | undefined, isPrivate: boolean, pick?: number, live = BOXY_LIVE): number {
  if (!live || !def?.gravity) return 1;
  const map = cleanViewZoom(def.viewZoom) ?? 1;
  if (!isPrivate || !pick) return map;
  /* (a pick sees no farther than the map lets everyone: game/fairView.ts; it can only bring the view closer) */
  return Math.max(1, Math.min(map, pick));
}
/* The renderer's zoom (render.ts Renderer.zoom: 1 is the fair view, under 1 shows more) for this viewer: a spectator's
   own zoom; a player on a side-view map, 1 / sideZoom; anyone else 1. */
export function viewZoomFor(o: { spectator: boolean; specZoom: number; def: Pick<MapDef, 'gravity' | 'viewZoom'> | null | undefined; isPrivate: boolean; pick?: number }, live = BOXY_LIVE): number {
  if (o.spectator) return o.specZoom;
  return 1 / sideZoom(o.def, o.isPrivate, o.pick, live);
}
