/* MapPreview's drawing (ui/MapPreview.tsx), apart from it so a page of map cards loads the map code (shared/map.ts and
   its clipper, the game's drawing code) only once a card nears the screen (perf #8: Home loaded them as it opened). */
import { parseMap, type MapDef, type ParsedMap } from '../../shared/map';
import { coverFrame } from '../lib/mapCover';
import { BB_RADIUS, bbSpot } from '../../shared/boostballRules';
import { drawSoccerStill, soccerGame } from '../game/soccerArt';
import { MARS_MAX, PHYS } from '../../shared/constants';
import { marsSpot } from '../../shared/marsBall';

type RenderMod = typeof import('../game/render');

/* a thumbnail onto `c` (already sized by MapPreview): `cover` fills its box framed on the map's busiest part near its
   start (lib/mapCover.ts), else the whole map at `px` device pixels a tile */
export function drawPreview(r: RenderMod, c: HTMLCanvasElement, def: MapDef, dpr: number, px: number, cover?: { w: number; h: number }) {
  let m;
  try {
    m = parseMap(def);
  } catch {
    return;
  }
  const g = c.getContext('2d')!;
  if (cover) {
    const f = coverFrame(m, cover.w, cover.h);
    const fpx = f.px * dpr;
    const x1 = Math.min(m.w, Math.ceil(f.x0 + cover.w / f.px) + 1), y1 = Math.min(m.h, Math.ceil(f.y0 + cover.h / f.px) + 1);
    r.drawStatic(g, m, fpx, false, { x0: f.x0, y0: f.y0, x1, y1 });
    g.setTransform(fpx, 0, 0, fpx, -f.x0 * fpx, -f.y0 * fpx);
    drawMapPieces(r, g, m, fpx, false, (x, y) => x >= f.x0 - 1 && x <= x1 + 1 && y >= f.y0 - 1 && y <= y1 + 1);
    return;
  }
  r.drawStatic(g, m, px);
  g.setTransform(px, 0, 0, px, 0, 0);
  drawMapPieces(r, g, m, px, false);
}

/* The pieces over a map's static layer, in tile units (g's transform is set): flags, then boosts, powerups, bombs,
   portals, gates and buttons as dots (or as the game draws them when idle, with `fine`: the map viewer zoomed in,
   ui/mapViewer.tsx), Boostball's ball, mars balls and crates. `near` skips what's out of view. */
export function drawMapPieces(r: RenderMod, g: CanvasRenderingContext2D, m: ParsedMap, px: number, fine: boolean, near: (x: number, y: number) => boolean = () => true) {
  const def = m.def;
  const { drawFlag } = r;
  for (const f of m.features) {
    if (!near(f.cx, f.cy)) continue;
    if (fine && f.type !== 'flag') r.drawFeatureIdle(g, f);
    else if (f.type === 'flag') drawFlag(g, f.cx, f.cy, f.team, 1, 1.6);
    else if (f.type === 'boost' || f.type === 'powerup' || f.type === 'bomb' || f.type === 'portal' || f.type === 'gate' || f.type === 'button') {
      g.fillStyle = { boost: '#ffe27a', powerup: '#3ee6c4', bomb: '#ff7a59', portal: '#b48cff', gate: '#7ce38b', button: '#ffe27a' }[f.type];
      g.globalAlpha = f.type === 'gate' ? 0.45 : 0.9;
      if (f.type === 'gate') g.fillRect(f.x, f.y, 1, 1);
      else {
        g.beginPath();
        g.arc(f.cx, f.cy, 0.3, 0, Math.PI * 2);
        g.fill();
      }
      g.globalAlpha = 1;
    }
  }
  /* Boostball's big ball on its spot: the soccer ball (soccerArt.ts) */
  if (soccerGame(def)) {
    const at = bbSpot(def, m.w, m.h);
    drawSoccerStill(g, at.x, at.y, BB_RADIUS, px);
  }
  /* mars balls on their start spots (shared/marsBall.ts), as the game draws them */
  if (def.mode !== 'rally') {
    let n = 0;
    for (const f of m.features) {
      if (f.type !== 'rally' || (f.layer ?? 0) !== 0 || n++ >= MARS_MAX) continue;
      const at = marsSpot(m, f.x, f.y, PHYS.puckRadius);
      r.drawMarsBall(g, at.x, at.y);
    }
  }
  /* crates (a Herding arena's flock), so a field of them doesn't look empty */
  g.fillStyle = '#c9a46a';
  for (const ct of def.contraptions ?? []) {
    if (ct.kind !== 'crate' || ct.body?.k !== 'bar') continue;
    const { w, h } = ct.body;
    g.fillRect(ct.x - w / 2, ct.y - h / 2, w, h);
  }
}
