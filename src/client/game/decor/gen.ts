import { isDiagChar, isSolidChar, type MapDef, type ParsedMap } from '../../../shared/map';

import { DECOR_THEMES, cleanDecor, type DecorItem, type DecorSetting } from '../../../shared/mapArt';
import { KIT_BY_ID, front as inFront, itemBox } from '../../../shared/decorKit';
import { decorKeepClear } from '../../../shared/map';
import { cozySide, cozyTop, TOP_THEMES, type Amb, type Ray } from './cozy';
export type DecorThemeId = (typeof DECOR_THEMES)[number];
const DECOR_KINDS = [
  'lamp', 'bench', 'chair', 'sign', 'fence', 'railing', 'crate', 'barrel', 'pot', 'grass', 'flower', 'puddle', 'door', 'mushroom',
  'stalagmite', 'crystal', 'scaffold', 'shelf', 'vine', 'ivy', 'stalactite', 'lantern', 'banner', 'bunting', 'cable', 'bird', 'pipe',
  'vent', 'window', 'frame', 'awning', 'chimney', 'tower', 'skyline', 'hills', 'cloud', 'star', 'moon',
] as const;
export type DecorKind = (typeof DECOR_KINDS)[number];
/* x, y the anchor in tiles (a ground prop: its foot's middle on the ground line; a hanging one: its top on the ceiling
   line; a band: its horizon); w, h its reach for culling; s its own random 0 to 1; x2, y2 a cable's or bunting's far end;
   live: it moves (1 on Medium and High, 2 on High only) */
/* (cozy, decor/cozy.ts: sh a soft shadow's half width under a standing prop; op its opacity: far layers, ground detail) */
export interface DecorProp { k: DecorKind; x: number; y: number; w: number; h: number; s: number; x2?: number; y2?: number; live?: 1 | 2; it?: PlacedOf; sh?: number; op?: number }
/* a prop placed by hand (art.decor.items): the item, its box on the map, in front of the walls or not */
interface PlacedOf { item: DecorItem; box: [number, number, number, number]; front: boolean }
interface DecorHint extends DecorSetting { hero?: [DecorKind, number, number][] }
/* (Full only, decor/cozy.ts: amb the moving specks, High only; rays light shafts; worn paths; vignette the soft edge) */
export interface Decor { theme: DecorThemeId; props: DecorProp[]; live: DecorProp[]; sky: boolean[]; horizon: number; amb?: Amb[]; rays?: Ray[]; worn?: number[][]; vignette?: boolean; ground?: string }
/* Light: Auto as before (gravity maps only); Full: the cozy layer too, and top-down maps; season: the calendar look's id */
interface DecorOpts { full?: boolean; season?: string }

/* the built-in gravity maps: theme and density picked by looking */
const DECOR_HINTS: Record<string, DecorHint> = {
  freefall: { k: 'city' },
  'goal-climb': { k: 'garden' },
  'hangout-park': { k: 'garden' },
  'hang-cave': { k: 'cave' },
  'lantern-hill': { k: 'garden', d: 0.8 },
  speedloop: { k: 'city', d: 0.8 },
  'pogo-park': { k: 'garden' },
  honeycomb: { k: 'cave', d: 0.7 },
  deepvein: { k: 'cave' },
  topsy: { k: 'works', d: 0.8 },
  updraft: { k: 'works' },
  'grand-tour': { k: 'city', d: 0.8 },
  'mini-hoops': { k: 'hall' },
  'mini-volley': { k: 'garden' },
  /* (Sand and Water volleyball: their own scenery is the court's, game/minis/groupF.ts CourtLook; a light hand here) */
  'mini-dunes': { k: 'garden', d: 0.4 },
  'mini-boardwalk': { k: 'garden', d: 0.4 },
  'mini-lagoon': { k: 'garden', d: 0.3 },
  'mini-poolside': { k: 'city', d: 0.3 },
  'mini-ledges': { k: 'garden', d: 0.8 },
  'mini-hw-tiers': { k: 'city' },
  'mini-hw-plank': { k: 'city' },
  'mini-hw-dish': { k: 'garden' },
  'mini-hw-islands': { k: 'garden' },
  'mini-hw-rafters': { k: 'works' },
  'mini-bossfight': { k: 'cave' },
};

export const decorSettingOf = (def: MapDef): DecorSetting => {
  const own = cleanDecor(def.art?.decor);
  return { ...(DECOR_HINTS[def.id] ?? {}), ...(own ?? {}) };
};

const hashStr = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};
const rng = (seed: number) => {
  let s = seed % 2147483647 || 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
};
/* far background: drawn faint and see-through, so they may pass behind a margin */
const FAR_KINDS = new Set<string>(['skyline', 'hills', 'star', 'cloud', 'moon']);

/* the live props drawn at most, per setting (fxTiers.ts decorLive) */
const LIVE_MAX = { high: 24, medium: 8 };

/* Auto's props and the maker's own, the live ones capped: Auto on a gravity map unless it's off; placed props on any map */
export function decorFor(m: ParsedMap, set: DecorSetting = decorSettingOf(m.def), opts: DecorOpts = {}): Decor | null {
  const placed: DecorProp[] = [];
  for (const item of cleanDecor({ items: set.items }, m.w, m.h)?.items ?? []) {
    const kind = KIT_BY_ID[item[0]], box = itemBox(item);
    if (!kind || !box) continue;
    placed.push({ k: item[0] as DecorKind, x: item[1] / 8, y: item[2] / 8, w: box[2] - box[0], h: box[3] - box[1], s: 0.3, live: kind.live, it: { item, box, front: inFront(item) } });
  }
  const auto = set.k === 'off' ? null : autoDecor(m, set, opts);
  if (!auto && !placed.length) return null;
  const d: Decor = auto ?? { theme: set.k && set.k !== 'auto' && set.k !== 'off' ? set.k : 'city', props: [], live: [], sky: [], horizon: m.h };
  /* "Clear Auto near my props": Auto's near props whose box comes within half a tile of a placed one go */
  if (auto && set.n && placed.length) d.props = d.props.filter((p) => FAR_KINDS.has(p.k) || !placed.some((q) => { const a = propBox(p), b = q.it!.box; return a[0] < b[2] + 0.5 && a[2] > b[0] - 0.5 && a[1] < b[3] + 0.5 && a[3] > b[1] - 0.5; }));
  d.props.push(...placed);
  /* the live ones: High draws up to LIVE_MAX.high, Medium only the class-1 ones up to LIVE_MAX.medium (Auto's first) */
  const live = d.props.filter((p) => p.live || (p.k === 'lamp' && !p.it));
  for (const p of live) if (!p.live) p.live = 1;
  let n1 = 0, n2 = 0;
  for (const p of live) { if (p.live === 1 && ++n1 > LIVE_MAX.medium) p.live = 2; if (++n2 > LIVE_MAX.high) p.live = undefined; }
  d.live = live.filter((p) => p.live);
  return d;
}

function autoDecor(m: ParsedMap, set: DecorSetting, opts: DecorOpts): Decor | null {
  if (!(m.gravity > 0)) {
    if (!opts.full) return null;
    /* top-down: the cozy layer alone (decor/cozy.ts); a maker's theme picks the matching set */
    const tk = set.k === 'works' ? 'city' : set.k === 'hall' ? 'market' : set.k === 'cave' ? 'camp' : set.k;
    const c = cozyTop(m, Math.max(0, Math.min(2, set.d ?? 1)), opts.season ?? '', tk && TOP_THEMES.includes(tk) ? tk : undefined);
    return c ? { theme: 'garden', props: c.props, live: [], sky: [], horizon: m.h, amb: c.amb, worn: c.worn, vignette: c.vignette, ground: c.ground } : null;
  }
  if (m.w < 8 || m.h < 6) return null;
  const W = m.w, H = m.h, G = m.grid;
  const at = (x: number, y: number) => (y < 0 ? '.' : G[y]?.[x]);
  const solid = (x: number, y: number) => {
    if (y < 0) return false;
    if (x < 0 || x >= W || y >= H) return true;
    const c = G[y][x];
    return isSolidChar(c) || isDiagChar(c) || !!m.cover?.[y * W + x];
  };
  const plain = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && G[y][x] === '.' && !m.cover?.[y * W + x];
  /* keep-clear (shared/map.ts decorKeepClear): 1 tile round every special cell, 2 round the big ones and objects */
  const busy = decorKeepClear(m);
  const free = (x: number, y: number) => plain(x, y) && !busy[y * W + x];
  /* open air straight up from each cell (to a wall), and across */
  const up = new Int16Array(W * H), across = new Int16Array(W * H);
  for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) up[y * W + x] = solid(x, y) ? 0 : (y ? up[(y - 1) * W + x] : 30) + 1;
  for (let y = 0; y < H; y++) {
    let x0 = 0;
    for (let x = 0; x <= W; x++) if (x === W || solid(x, y)) { for (let k = x0; k < x; k++) across[y * W + k] = x - x0; x0 = x + 1; }
  }
  /* the sky: open air with 9 or more tiles over it, or open to the map's top */
  const sky: boolean[] = new Array(W * H).fill(false);
  let open = 0, outdoor = 0;
  for (let i = 0; i < W * H; i++) if (!solid(i % W, Math.floor(i / W))) { open++; if (up[i] >= 9 && plain(i % W, Math.floor(i / W))) { sky[i] = true; outdoor++; } }
  if (!open) return null;
  const id = String(m.def.id ?? '') || `${W}x${H}:${G.map((r) => r.join('')).join('').length}`;
  const h0 = hashStr(id);
  const share = outdoor / open;
  const auto: DecorThemeId = share < 0.25 ? (['cave', 'hall', 'works'] as const)[h0 % 3] : (['city', 'garden', 'works'] as const)[h0 % 3];
  const theme: DecorThemeId = set.k && set.k !== 'auto' && set.k !== 'off' && (DECOR_THEMES as readonly string[]).includes(set.k) ? set.k : auto;
  const dens = Math.max(0, Math.min(2, set.d ?? 1));
  const R = rng(hashStr(`${id}:${theme}`));
  const props: DecorProp[] = [];
  const BLOCK = 10, bw = Math.ceil(W / BLOCK);
  const blocks = new Uint8Array(bw * Math.ceil(H / BLOCK));
  const cap = Math.max(1, Math.round(8 * dens));
  /* a prop is kept if every cell it covers is free plain air and its block has room (small ones count a third) */
  const fits = (x0: number, y0: number, x1: number, y1: number) => {
    for (let y = Math.floor(y0); y < Math.ceil(y1); y++) for (let x = Math.floor(x0); x < Math.ceil(x1); x++) if (!free(x, y)) return false;
    return true;
  };
  let small = 0;
  const add = (p: DecorProp, tiny = false) => {
    const b = Math.floor(Math.max(0, Math.min(H - 1, p.y - 0.5)) / BLOCK) * bw + Math.floor(Math.max(0, Math.min(W - 1, p.x)) / BLOCK);
    if (tiny) { if (++small % 3) return props.push(p), true; }
    if (blocks[b] >= cap) return false;
    blocks[b]++;
    props.push(p);
    return true;
  };
  const chance = (p: number) => R() < p * dens;
  const T = theme;

  /* ---- ground: runs of open cells on a wall ---- */
  const lampsOn: DecorProp[][] = [];
  for (let y = 0; y < H; y++) {
    let x = 0;
    while (x < W) {
      if (!(plain(x, y) && solid(x, y + 1))) { x++; continue; }
      let x1 = x;
      while (x1 + 1 < W && plain(x1 + 1, y) && solid(x1 + 1, y + 1)) x1++;
      const run = x1 - x + 1, gy = y + 1;
      const roof = up[y * W + Math.floor((x + x1) / 2)] >= 7;
      const lamps: DecorProp[] = [];
      /* lamps (and cave lanterns on posts) spaced along long floors, each with its pool of light */
      if (run >= 7 && (T !== 'hall' || run >= 10)) {
        const gap = T === 'cave' ? 13 : 10;
        for (let lx = x + 2 + Math.floor(R() * 3); lx <= x1 - 2; lx += gap + Math.floor(R() * 5)) {
          if (fits(lx - 0.5, y - 2.4, lx + 0.5, y + 1) && up[y * W + lx] >= 4 && across[y * W + lx] >= 6 && chance(0.85)) {
            const p: DecorProp = { k: 'lamp', x: lx + 0.5, y: gy, w: 1.6, h: 3, s: R() };
            if (add(p)) lamps.push(p);
          }
        }
      }
      lampsOn.push(lamps);
      /* props between them */
      const kinds: DecorKind[] = T === 'city' ? ['bench', 'sign', 'crate', 'barrel', 'pot', 'puddle', 'railing']
        : T === 'garden' ? ['bench', 'chair', 'fence', 'pot', 'flower', 'grass', 'mushroom']
        : T === 'cave' ? ['stalagmite', 'mushroom', 'crystal', 'crate', 'barrel', 'mushroom']
        : T === 'works' ? ['crate', 'barrel', 'sign', 'crate', 'railing', 'barrel']
        : ['chair', 'pot', 'shelf', 'chair', 'pot'];
      for (let px = x + 1; px <= x1 - 1; px++) {
        if (!chance(0.32)) continue;
        const k = kinds[Math.floor(R() * kinds.length)];
        const wide = k === 'bench' || k === 'fence' || k === 'railing' || k === 'shelf' ? 2 : 1;
        const tall = k === 'shelf' ? 2.6 : k === 'sign' ? 1.6 : k === 'fence' || k === 'railing' ? 0.8 : 1;
        if (px + wide > x1 + 1 || across[y * W + px] < 5 || up[y * W + px] < Math.ceil(tall) + 1) continue;
        if (lamps.some((l) => Math.abs(l.x - (px + wide / 2)) < 1.4)) continue;
        if (!fits(px, y - tall + 1, px + wide, y + 1)) continue;
        if (add({ k, x: px + wide / 2, y: gy, w: wide, h: tall, s: R() })) px += wide + 1;
      }
      /* grass and flowers on top of outdoor ground (garden), moss and tufts elsewhere outdoors */
      if (roof && (T === 'garden' || T === 'city')) for (let px = x; px <= x1; px++) {
        if (free(px, y) && chance(T === 'garden' ? 0.42 : 0.12)) add({ k: T === 'garden' && R() < 0.3 ? 'flower' : 'grass', x: px + 0.5, y: gy, w: 1, h: 0.5, s: R() }, true);
      }
      /* a door against a wall at a floor's end, under a roof (city, hall, works) */
      if ((T === 'city' || T === 'hall' || T === 'works') && run >= 5) for (const [dx, side] of [[x, -1], [x1, 1]] as const) {
        if (solid(dx + side, y) && solid(dx + side, y - 1) && fits(dx, y - 1.9, dx + 1, y + 1) && chance(0.35)) {
          if (add({ k: 'door', x: dx + 0.5, y: gy, w: 1, h: 2, s: R() }) && T === 'city' && chance(0.6) && fits(dx - 0.2, y - 2.6, dx + 1.2, y - 1.9)) add({ k: 'awning', x: dx + 0.5, y: gy - 2.2, w: 1.6, h: 0.5, s: R() }, true);
        }
      }
      /* roofs: chimneys with smoke, a water tower on a wide one */
      if ((T === 'city' || T === 'works') && roof && run >= 4) {
        const cx = x + 1 + Math.floor(R() * Math.max(1, run - 2));
        if (up[y * W + cx] >= 6 && fits(cx, y - 4, cx + 1, y + 1) && chance(0.4)) add({ k: 'chimney', x: cx + 0.5, y: gy, w: 1, h: 5, s: R(), live: 1 });
        if (run >= 7 && chance(0.25)) {
          const tx = x + 2 + Math.floor(R() * (run - 4));
          if (up[y * W + tx] >= 6 && fits(tx - 1, y - 3.5, tx + 2, y + 1)) add({ k: 'tower', x: tx + 0.5, y: gy, w: 2.6, h: 3.6, s: R() });
        }
      }
      x = x1 + 1;
    }
  }
  /* cables between lamps on one floor, birds on some */
  for (const ls of lampsOn) for (let i = 0; i + 1 < ls.length; i++) {
    const a = ls[i], b = ls[i + 1];
    if (b.x - a.x > 15 || !chance(0.7)) continue;
    const cy = a.y - 2.75;
    let ok = true;
    for (let cx = Math.ceil(a.x); cx < b.x; cx++) if (!plain(cx, Math.floor(cy)) || !plain(cx, Math.floor(cy) + 1)) ok = false;
    if (!ok) continue;
    props.push({ k: 'cable', x: a.x, y: cy, x2: b.x, y2: cy, w: b.x - a.x, h: 1, s: R() });
    if ((T === 'city' || T === 'garden') && chance(0.5)) {
      const n = 1 + Math.floor(R() * 3), t0 = 0.25 + R() * 0.3;
      for (let j = 0; j < n; j++) {
        const t = Math.min(0.85, t0 + j * 0.09), bx = a.x + (b.x - a.x) * t;
        props.push({ k: 'bird', x: bx, y: cy + Math.sin(Math.PI * t) * 0.35, w: 0.5, h: 0.5, s: R(), live: 2 });
      }
    }
  }
  /* ---- ceilings: open cells under a wall ---- */
  for (let y = 1; y < H; y++) {
    let x = 0;
    while (x < W) {
      if (!(plain(x, y) && solid(x, y - 1))) { x++; continue; }
      let x1 = x;
      while (x1 + 1 < W && plain(x1 + 1, y) && solid(x1 + 1, y - 1)) x1++;
      const run = x1 - x + 1;
      for (let px = x; px <= x1; px++) {
        if (!free(px, y)) continue;
        const room = across[y * W + px];
        const fall = (() => { let n = 0; while (n < 6 && plain(px, y + n)) n++; return n; })();
        if (room < 4 || fall < 2) continue;
        if (T === 'garden' && chance(0.4)) {
          const len = Math.min(fall - 1, 1.2 + R() * 2.6);
          if (len >= 1 && fits(px, y, px + 1, y + len)) add({ k: R() < 0.7 ? 'vine' : 'ivy', x: px + 0.5, y, w: 1.2, h: len, s: R(), live: 2 }, true);
        } else if (T === 'cave' && chance(0.26)) {
          const len = Math.min(fall - 1, 0.5 + R() * 1.1);
          if (fits(px, y, px + 1, y + len)) add({ k: R() < 0.8 ? 'stalactite' : 'vine', x: px + 0.5, y, w: 1, h: len, s: R() }, true);
        } else if (T === 'works' && chance(0.08) && fall >= 3) add({ k: 'vent', x: px + 0.5, y: y + 0.5, w: 1, h: 0.8, s: R() });
        else if ((T === 'hall' || T === 'city') && chance(0.06) && fall >= 4 && fits(px, y, px + 1, y + 1.6)) add({ k: T === 'hall' ? 'banner' : 'lantern', x: px + 0.5, y, w: 1, h: 1.6, s: R(), live: T === 'city' ? 2 : undefined });
      }
      /* pipes along a works ceiling, bunting across a garden or hall one */
      if (run >= 8 && (T === 'works' || T === 'garden' || T === 'hall') && chance(0.5)) {
        const a = x + 1 + Math.floor(R() * 2), b = Math.min(x1, a + 6 + Math.floor(R() * 8));
        let ok = b - a >= 5;
        for (let px = a; px <= b && ok; px++) if (!free(px, y) || !plain(px, y + 1)) ok = false;
        if (ok) props.push(T === 'works'
          ? { k: 'pipe', x: a, y: y + 0.3, x2: b + 1, y2: y + 0.3, w: b + 1 - a, h: 0.5, s: R() }
          : { k: 'bunting', x: a + 0.5, y: y + 0.15, x2: b + 0.5, y2: y + 0.15, w: b - a, h: 1, s: R() });
      }
      x = x1 + 1;
    }
  }
  /* ---- wall faces: ivy (garden), pipes (works, city), crystals (cave), frames (hall) ---- */
  for (let x = 0; x < W; x++) for (const side of [-1, 1] as const) {
    let y = 0;
    while (y < H) {
      if (!(plain(x, y) && solid(x + side, y))) { y++; continue; }
      let y1 = y;
      while (y1 + 1 < H && plain(x, y1 + 1) && solid(x + side, y1 + 1)) y1++;
      const run = y1 - y + 1;
      const ax = side < 0 ? x + 0.18 : x + 0.82;
      if (run >= 4 && across[y * W + x] >= 4) {
        if ((T === 'works' || T === 'city') && chance(0.3) && fits(x, y + 1, x + 1, y1)) props.push({ k: 'pipe', x: ax, y: y + 0.5, x2: ax, y2: y1 + 0.6, w: 0.5, h: run, s: R() });
        else if (T === 'garden' && chance(0.35)) { const len = Math.min(run - 1, 2 + R() * 3); if (fits(x, y, x + 1, y + len)) add({ k: 'ivy', x: ax, y, w: 1.2, h: len, s: R() }, true); }
        else if (T === 'cave' && chance(0.25)) { const cy = y + 1 + Math.floor(R() * (run - 2)); if (free(x, cy)) add({ k: 'crystal', x: ax, y: cy + 0.8, w: 0.8, h: 0.8, s: R() }, true); }
        else if (T === 'works' && run >= 6 && chance(0.2) && fits(x, y + 1, x + 1, y1)) add({ k: 'scaffold', x: x + 0.5, y: y1 + 1, w: 1.4, h: Math.min(run - 1, 6), s: R() });
      }
      y = y1 + 1;
    }
  }
  /* ---- back walls: big open areas under a roof get windows (city, hall, works) and frames or shelves (hall) ---- */
  if (T !== 'garden' && T !== 'cave') for (let y = 2; y < H - 3; y += 4) for (let x = 2; x < W - 3; x += 5) {
    const cx = x + Math.floor(R() * 2), cy = y + Math.floor(R() * 2);
    if (sky[cy * W + cx] || !fits(cx - 1, cy - 1, cx + 3, cy + 3) || across[cy * W + cx] < 7 || up[cy * W + cx] < 2) continue;
    if (!chance(T === 'hall' ? 0.6 : 0.4)) continue;
    const k: DecorKind = T === 'hall' && R() < 0.4 ? 'frame' : T === 'works' && R() < 0.4 ? 'vent' : 'window';
    add({ k, x: cx + 1, y: cy + 1, w: k === 'window' ? 1.4 : 1.2, h: k === 'window' ? 1.7 : 1, s: R() });
  }
  /* ---- the sky: a skyline or hills in two bands where the map is open to the sky, clouds, stars and a moon ---- */
  let horizon = H, cols = 0;
  const skyCols: number[] = [];
  for (let x = 0; x < W; x++) {
    let g = -1;
    for (let y = 0; y < H; y++) if (sky[y * W + x] && solid(x, y + 1)) { g = y + 1; break; }
    if (g > 0) skyCols.push(g);
  }
  if (skyCols.length >= W * 0.25) {
    skyCols.sort((a, b) => a - b);
    horizon = skyCols[Math.floor(skyCols.length * 0.6)];
    cols = skyCols.length;
    /* the bands: in each span of columns open sky all the way from the band's top down to the horizon */
    const bh = Math.min(10, horizon - 1);
    if (T !== 'hall' && T !== 'cave' && bh >= 4) {
      let x0 = -1;
      for (let x = 0; x <= W; x++) {
        let ok = x < W;
        for (let y = horizon - bh; ok && y < horizon; y++) if (!sky[y * W + x]) ok = false;
        if (ok && x0 < 0) x0 = x;
        if (!ok && x0 >= 0) {
          if (x - x0 >= 4) props.unshift({ k: T === 'garden' ? 'hills' : 'skyline', x: x0, y: horizon, x2: x, y2: horizon, w: x - x0, h: bh, s: R() });
          x0 = -1;
        }
      }
    }
  }
  if (cols && T !== 'cave' && T !== 'hall') {
    let moon = false;
    for (let i = 0; i < Math.round(W * H / 60 * dens); i++) {
      const x = Math.floor(R() * W), y = Math.floor(R() * Math.max(1, horizon - 4));
      if (!sky[y * W + x] || busy[y * W + x] || up[y * W + x] < 10) continue;
      const r = R();
      if (!moon && r < 0.06 && fits(x - 1, y - 1, x + 2, y + 2)) { moon = true; props.unshift({ k: 'moon', x: x + 0.5, y: y + 0.5, w: 2, h: 2, s: R() }); }
      else if (r < 0.3) { if (fits(x - 1, y, x + 3, y + 1)) props.unshift({ k: 'cloud', x: x + 1, y: y + 0.5, w: 3 + R() * 3, h: 1.2, s: R() }); }
      else props.unshift({ k: 'star', x: x + R(), y: y + R(), w: 0.3, h: 0.3, s: R() });
    }
  }
  /* hero props from the hint, where they still fit */
  for (const [k, hx, hy] of (DECOR_HINTS[m.def.id] ?? {}).hero ?? []) if (fits(hx - 0.5, hy - 1, hx + 0.5, hy)) props.push({ k, x: hx, y: hy, w: 1.5, h: 3, s: R() });
  /* last, every near prop's whole box (in whole cells) clear of the margins; the far ones (bands, sky) are background */
  const boxFree = (p: DecorProp) => {
    if (FAR_KINDS.has(p.k)) return true;
    const [x0, y0, x1, y1] = propBox(p);
    for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(H - 1, Math.ceil(y1) - 1); y++)
      for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(W - 1, Math.ceil(x1) - 1); x++) if (busy[y * W + x]) return false;
    return true;
  };
  const kept = props.filter(boxFree);
  if (!opts.full) return { theme, props: kept, live: [], sky, horizon };
  /* Full: the cozy layer (decor/cozy.ts), its far layers first, behind everything */
  const cz = cozySide({ m, W, H, T: theme, dens, id, plain, solid, free, up, across, sky, horizon, props: kept, box: propBox, far: FAR_KINDS }, opts.season ?? '');
  return { theme, props: [...cz.props.filter((p) => p.op !== undefined), ...kept, ...cz.props.filter((p) => p.op === undefined)], live: [], sky, horizon, amb: cz.amb, rays: cz.rays };
}

/* a prop's box in tiles, for the region a picture covers and for the keep-clear test */
export function propBox(p: DecorProp): [number, number, number, number] {
  if (p.it) return p.it.box;
  if (p.k === 'skyline' || p.k === 'hills') return [p.x, p.y - p.h, p.x2!, p.y];
  if (p.x2 !== undefined) return [Math.min(p.x, p.x2) - 0.5, Math.min(p.y, p.y2!) - 0.5, Math.max(p.x, p.x2) + 0.5, Math.max(p.y, p.y2!) + 1];
  const hang = p.k === 'vine' || p.k === 'ivy' || p.k === 'stalactite' || p.k === 'lantern' || p.k === 'banner';
  const mid = p.k === 'star' || p.k === 'cloud' || p.k === 'moon' || p.k === 'window' || p.k === 'frame' || p.k === 'vent' || p.k === 'bird' || p.k === 'crystal';
  if (hang) return [p.x - p.w / 2, p.y, p.x + p.w / 2, p.y + p.h];
  if (mid) return [p.x - p.w / 2, p.y - p.h / 2, p.x + p.w / 2, p.y + p.h / 2];
  return [p.x - p.w / 2, p.y - p.h, p.x + p.w / 2, p.y];
}
