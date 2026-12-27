import { decorKeepClear, isDiagChar, isSolidChar, isVoidChar, type ParsedMap } from '../../../shared/map';
import { KIT_BY_ID, itemBox, newItem } from '../../../shared/decorKit';
import type { DecorProp, DecorKind, DecorThemeId } from './gen';

/* one moving speck (High only): drift (f 0 snow, 1 leaf, 2 petal, 3 dust), a firefly, a swaying tuft */
export interface Amb { f: 'drift' | 'fly' | 'sway'; c: 0 | 1 | 2 | 3; x: number; y: number; s: number }
/* a soft light shaft from a ceiling (gravity), a worn path (top-down: cell centres) */
export interface Ray { x: number; y: number; len: number; s: number }
interface Cozy { props: DecorProp[]; amb: Amb[]; rays: Ray[]; worn: number[][]; vignette: boolean; ground?: string }
const AMB_MAX = 28;
/* the props Auto may put on floor a ball can reach (top-down): small and flat */
/* (no round blobs: a round patch on the floor could pass for a ball or a pickup) */
const GROUND_OK = new Set(['tufttop', 'pebbletop', 'mosstop', 'petals', 'crack', 'leaves']);

const hashStr = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
const rng = (seed: number) => { let s = seed % 2147483647 || 1; return () => (s = (s * 16807) % 2147483647) / 2147483647; };
type R = () => number;
const pick = <T,>(R: R, a: readonly T[]) => a[Math.floor(R() * a.length)];

/* ---------- the sets ---------- */
interface SideSet { tiny: string[]; small: string[]; set: string[]; hang: string[]; wall: string[]; far: string[]; mid: string[] }
const SIDE: Record<DecorThemeId, SideSet> = {
  city: { tiny: ['tuft', 'pebble', 'grassclump', 'daisies', 'puddle'], small: ['hydrant', 'bin', 'mailbox', 'cat', 'planter', 'potplant', 'flowerbucket', 'bike', 'dog', 'fruitcrate'], set: ['cottage', 'bakery', 'kiosk', 'cafetable', 'parkbench', 'oldlamp', 'fountain2', 'stall', 'parasol'], hang: ['lightstring', 'hanglantern', 'awning2'], wall: ['painting', 'clock'], far: ['townhouse', 'cottage', 'clocktower', 'bakery', 'building'], mid: ['oak', 'pine', 'potplant'] },
  garden: { tiny: ['tuft', 'pebble', 'grassclump', 'daisies', 'moss', 'leafpile', 'flower'], small: ['roundbush', 'rosebush', 'fern', 'gnome', 'watercan', 'snail', 'birdbath', 'stump', 'log', 'picketfence', 'flowerbed', 'owl', 'jar'], set: ['oak', 'birch', 'willow', 'blossom', 'gazebo', 'swing', 'well', 'campfire', 'woodpile', 'hammock', 'cottage', 'dometent', 'picnic'], hang: ['lightstring', 'hanglantern', 'vine'], wall: ['painting'], far: ['cottage', 'windmill', 'barn', 'oak', 'pine', 'birch'], mid: ['oak', 'pine', 'birch', 'roundbush', 'willow'] },
  cave: { tiny: ['pebble', 'rubble', 'cavemoss', 'mushroom'], small: ['glowshroom', 'crystalcluster', 'rock', 'pickaxe', 'torch', 'pool', 'geode'], set: ['supports', 'boulder', 'campfire', 'minecart', 'woodpile'], hang: ['bats', 'minelamp', 'roots'], wall: ['oreveins', 'geode'], far: [], mid: [] },
  works: { tiny: ['pebble', 'bolt', 'pallet'], small: ['toolbox', 'pallet', 'boxes', 'crate', 'cone', 'barrel', 'kitbag'], set: ['workbench', 'forklift', 'container', 'lockers', 'tank', 'crates3'], hang: ['hanglantern', 'hook', 'lightstring'], wall: ['clock', 'painting'], far: ['tank', 'stack', 'container', 'crane'], mid: ['container', 'tank'] },
  hall: { tiny: ['vase', 'trophy'], small: ['tallplant', 'candles', 'floorlamp', 'sleepcat', 'teatable', 'armchair', 'potplant'], set: ['fireplace', 'bookcase', 'sofa', 'grandclock', 'piano', 'armchair'], hang: ['chandelier', 'hanglantern'], wall: ['painting', 'clock'], far: [], mid: [] },
};
/* the season's swaps: side tiny, side small or set, hanging, wall, top-down out cells; its drift (0 snow, 1 leaf, 2 petal) */
interface SeasonSet { tiny: string[]; small: string[]; hang: string[]; wall: string[]; top: string[]; far: string[]; drift: -1 | 0 | 1 | 2 }
const SEASON: Record<string, SeasonSet> = {
};
interface TopSet { big: string[]; med: string[]; small: string[]; ground: string[] }
const TOP: Record<string, TopSet> = {
  garden: { big: ['treetop', 'blossomtop', 'pinetop', 'pond', 'hedgetop', 'vegbed'], med: ['bushtop', 'flowerstop', 'stumptop', 'rocktop', 'mushtop', 'bed'], small: ['tufttop', 'petals', 'pebbletop', 'mosstop', 'leaves', 'flowerstop', 'mushtop', 'bushtop'], ground: ['tufttop', 'pebbletop', 'mosstop', 'petals', 'leaves'] },
  camp: { big: ['tenttop', 'pinetop', 'treetop', 'pond'], med: ['campfiretop', 'logseat', 'firewoodtop', 'stumptop', 'blanket', 'bushtop'], small: ['tufttop', 'pebbletop', 'leaves', 'mosstop', 'flowerstop', 'mushtop', 'firewoodtop'], ground: ['tufttop', 'pebbletop', 'mosstop', 'leaves'] },
  market: { big: ['stalltop', 'roof', 'cafetop', 'fountain'], med: ['producetop', 'sacktop', 'benchtop', 'plantertop', 'umbrellatop'], small: ['crack', 'pebbletop', 'petals', 'sacktop', 'flowerstop', 'plantertop'], ground: ['crack', 'pebbletop', 'mosstop'] },
  harbor: { big: ['docktop', 'boattop', 'pond', 'boardwalk'], med: ['lilypads', 'reedstop', 'cratetop', 'rocktop'], small: ['ripples', 'pebbletop', 'reedstop', 'lilypads', 'shellstop'], ground: ['pebbletop', 'mosstop', 'tufttop'] },
  farm: { big: ['fieldrows', 'treetop', 'vegbed', 'pond'], med: ['balestop', 'pumpkintop', 'sheeptop', 'bushtop', 'stumptop'], small: ['tufttop', 'leaves', 'pebbletop', 'pumpkintop', 'flowerstop', 'balestop'], ground: ['tufttop', 'leaves', 'pebbletop', 'mosstop'] },
  city: { big: ['roof', 'roofgreen', 'fountain', 'tiles'], med: ['chimneytop', 'skylight', 'plantertop', 'benchtop', 'lightpool'], small: ['crack', 'puddletop', 'pebbletop', 'plantertop', 'chimneytop'], ground: ['crack', 'mosstop', 'pebbletop'] },
  snow: { big: ['snowpinetop', 'drifttop', 'pond'], med: ['snowtop', 'rocktop', 'stumptop'], small: ['footprints', 'pebbletop', 'snowtop', 'stumptop'], ground: ['pebbletop', 'crack'] },
};
export const TOP_THEMES = Object.keys(TOP);
const SWAP = 0.3;

/* a kit prop as a DecorProp drawn like a placed one (decor/index.ts): x, y its anchor in tiles, k% its size */
function prop(id: string, x: number, y: number, k: number, R: R, o: { flip?: boolean; front?: boolean; sh?: boolean; op?: number; r?: number } = {}): DecorProp | null {
  const kind = KIT_BY_ID[id];
  if (!kind) return null;
  const it = newItem(id, x, y, { s: k, flip: o.flip, front: o.front, free: true, r: o.r });
  const box = itemBox(it)!;
  const p: DecorProp = { k: id as DecorKind, x: it[1] / 8, y: it[2] / 8, w: box[2] - box[0], h: box[3] - box[1], s: R(), it: { item: it, box, front: !!o.front } };
  if (kind.live) p.live = kind.live;
  if (o.sh && kind.a === 'b') p.sh = Math.min(1.6, (kind.w * k) / 200);
  if (o.op !== undefined) p.op = o.op;
  return p;
}

/* ---------- gravity maps ---------- */
interface SideCtx {
  m: ParsedMap; W: number; H: number; T: DecorThemeId; dens: number; id: string;
  plain: (x: number, y: number) => boolean; solid: (x: number, y: number) => boolean; free: (x: number, y: number) => boolean;
  up: Int16Array; across: Int16Array; sky: boolean[]; horizon: number; props: readonly DecorProp[]; box: (p: DecorProp) => [number, number, number, number]; far: Set<string>;
}
export function cozySide(c: SideCtx, season: string): Cozy {
  const { W, H, T, dens, plain, solid, free, up, across, sky } = c;
  const R = rng(hashStr(`${c.id}:${T}:cozy`));
  const S = SEASON[season], set = SIDE[T];
  const out: Cozy = { props: [], amb: [], rays: [], worn: [], vignette: false };
  const occ = new Uint8Array(W * H);
  const cells = (b: readonly number[], f: (x: number, y: number) => boolean) => {
    for (let y = Math.max(0, Math.floor(b[1])); y < Math.min(H, Math.ceil(b[3])); y++) for (let x = Math.max(0, Math.floor(b[0])); x < Math.min(W, Math.ceil(b[2])); x++) if (!f(x, y)) return false;
    return b[0] >= 0 && b[1] >= 0 && b[2] <= W && b[3] <= H;
  };
  const mark = (b: readonly number[]) => { for (let y = Math.max(0, Math.floor(b[1])); y < Math.min(H, Math.ceil(b[3])); y++) for (let x = Math.max(0, Math.floor(b[0])); x < Math.min(W, Math.ceil(b[2])); x++) occ[y * W + x] = 1; };
  for (const p of c.props) if (!c.far.has(p.k)) mark(c.box(p));
  const ok = (x: number, y: number) => free(x, y) && !occ[y * W + x];
  /* put one if its whole box is clear (and open sky, for the far layers); near ones take their cells */
  const put = (p: DecorProp | null, o: { sky?: boolean; far?: boolean; front?: boolean } = {}) => {
    if (!p) return false;
    const b = p.it!.box;
    if (!cells(b, o.sky ? (x, y) => sky[y * W + x] && free(x, y) : ok)) return false;
    if (!o.far) mark(b);
    (o.far ? out.props.unshift(p) : out.props.push(p));
    return true;
  };
  const sw = (a: string[], s?: string[]) => (s && s.length && R() < SWAP ? pick(R, s) : pick(R, a));
  const chance = (p: number) => R() < p * dens;
  const fly = !S || S.drift !== 0;
  const flies: [number, number][] = [];

  /* ground runs */
  for (let y = 0; y < H; y++) {
    let x = 0;
    while (x < W) {
      if (!(plain(x, y) && solid(x, y + 1))) { x++; continue; }
      let x1 = x;
      while (x1 + 1 < W && plain(x1 + 1, y) && solid(x1 + 1, y + 1)) x1++;
      const run = x1 - x + 1, gy = y + 1, outdoor = up[y * W + ((x + x1) >> 1)] >= 7;
      /* a set piece on a wide floor */
      for (let piece = 0; piece < Math.max(1, Math.floor(run / 11)); piece++) if (run >= 7 && chance(0.75)) {
        for (let tries = 0; tries < 3; tries++) {
          const id = sw(set.set, S?.small), k = KIT_BY_ID[id];
          if (!k) continue;
          const sc = 80 + Math.floor(R() * 40), w = (k.w * sc) / 100;
          if (w > run - 2) continue;
          const px = x + 1 + w / 2 + R() * Math.max(0, run - 2 - w);
          if (up[y * W + Math.floor(px)] < (k.h * sc) / 100 + 1.5) continue;
          if (put(prop(id, px, gy, sc, R, { flip: R() < 0.5, sh: true }))) { if (outdoor && fly) flies.push([px, gy - 1.5]); break; }
        }
      }
      /* small props, then ground detail between them */
      for (let px = x + 1; px <= x1 - 1; px++) {
        if (!chance(0.26) || across[y * W + px] < 4) continue;
        const id = sw(set.small, S?.small), k = KIT_BY_ID[id];
        if (!k || up[y * W + px] < k.h + 1) continue;
        if (put(prop(id, px + 0.5, gy, 85 + Math.floor(R() * 30), R, { flip: R() < 0.5, sh: true }))) px += Math.ceil(k.w) + 1;
      }
      for (let px = x; px <= x1; px++) {
        if (!chance(outdoor ? 0.55 : 0.25)) continue;
        const id = sw(outdoor ? set.tiny : set.tiny.filter((t) => t !== 'grassclump' && t !== 'daisies' && t !== 'flower').concat('pebble'), S?.tiny);
        const p = prop(id, px + 0.2 + R() * 0.6, gy, 70 + Math.floor(R() * 50), R, { flip: R() < 0.5 });
        if (put(p) && outdoor && (id === 'grassclump' || id === 'tuft') && out.amb.length < AMB_MAX && free(px, y - 1)) out.amb.push({ f: 'sway', c: 1, x: p!.x, y: gy, s: R() });
      }
      x = x1 + 1;
    }
  }
  /* ceilings: string lights across a long one, lanterns and the like hanging */
  for (let y = 1; y < H; y++) {
    let x = 0;
    while (x < W) {
      if (!(plain(x, y) && solid(x, y - 1))) { x++; continue; }
      let x1 = x;
      while (x1 + 1 < W && plain(x1 + 1, y) && solid(x1 + 1, y - 1)) x1++;
      const run = x1 - x + 1;
      if (run >= 6 && set.hang.length && chance(0.4)) {
        const id = S?.hang.length && R() < 0.5 ? pick(R, S.hang) : set.hang[0], k = KIT_BY_ID[id];
        if (k && k.w >= 3) { const w = Math.min(run - 2, 4 + R() * 4); put(prop(id, x + 1 + w / 2 + R() * (run - 2 - w), y, Math.round((w / k.w) * 100), R)); }
      }
      for (let px = x + 1; px < x1; px++) {
        if (!chance(0.1)) continue;
        const hs = (S?.hang ?? []).concat(set.hang).filter((h) => (KIT_BY_ID[h]?.w ?? 9) < 2);
        if (hs.length) put(prop(pick(R, hs), px + 0.5, y, 80 + Math.floor(R() * 30), R));
      }
      x = x1 + 1;
    }
  }
  /* back walls of big rooms (not open sky): a picture, a clock, a vein of ore; soft light shafts from the ceiling */
  const walls = (S?.wall ?? []).concat(set.wall);
  if (walls.length) for (let y = 2; y < H - 3; y += 4) for (let x = 3; x < W - 3; x += 6) {
    const cx = x + Math.floor(R() * 3), cy = y + Math.floor(R() * 2);
    if (sky[cy * W + cx] || across[cy * W + cx] < 6 || !chance(0.35)) continue;
    put(prop(pick(R, walls), cx + 0.5, cy + 0.5, 80 + Math.floor(R() * 40), R));
  }
  if (T === 'cave' || T === 'hall' || T === 'works') for (let x = 2 + Math.floor(R() * 5); x < W - 2; x += 7 + Math.floor(R() * 6)) {
    for (let y = 1; y < H - 6; y++) {
      if (!(plain(x, y) && solid(x, y - 1)) || sky[y * W + x]) continue;
      let len = 0;
      while (len < 9 && y + len < H && free(x, y + len) && free(x - 1, y + len) && free(x + 1, y + len) && free(Math.min(W - 1, x + 2), y + len)) len++;
      if (len >= 5 && chance(0.6)) out.rays.push({ x: x + 0.5, y, len, s: R() });
      break;
    }
  }
  /* the horizon: far houses or trees, then nearer trees, see-through, standing on it where the sky is open */
  const fars = (S?.far ?? []).concat(set.far);
  if (fars.length && c.horizon < H) {
    const hz = c.horizon;
    for (let x = 1 + R() * 3; x < W - 2; x += 2.5 + R() * 3.5) put(prop(R() < 0.25 && S?.far.length ? pick(R, S.far) : pick(R, set.far), x, hz, 45 + Math.floor(R() * 25), R, { op: 0.4, flip: R() < 0.5 }), { sky: true, far: true });
    for (let x = 2 + R() * 4; x < W - 2; x += 4 + R() * 5) put(prop(pick(R, set.mid), x, hz, 65 + Math.floor(R() * 25), R, { op: 0.6, flip: R() < 0.5 }), { sky: true, far: true });
  }
  /* ambient: drifting specks in open air, fireflies by the set pieces (dark packs; drawn there only) */
  const drift = S ? S.drift : T === 'garden' ? 1 : T === 'cave' || T === 'hall' ? 3 : -1;
  const clear3 = (x: number, y: number) => { for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (!free(x + dx, y + dy)) return false; return true; };
  if (drift >= 0) for (let i = 0, n = Math.min(18, Math.round((W * H) / 70)); i < n * 3 && out.amb.length < AMB_MAX; i++) {
    const x = 1 + Math.floor(R() * (W - 2)), y = 1 + Math.floor(R() * (H - 2));
    if (!clear3(x, y) || up[y * W + x] < 3) continue;
    out.amb.push({ f: 'drift', c: drift as Amb['c'], x: x + 0.5, y: y + 0.5, s: R() });
  }
  for (const [fx, fy] of flies) if (out.amb.length < AMB_MAX && clear3(Math.floor(fx), Math.floor(fy))) out.amb.push({ f: 'fly', c: 0, x: fx, y: fy, s: R() });
  return out;
}

/* ---------- top-down maps ---------- */
function topTheme(m: ParsedMap, season: string): string {
  const id = String(m.def.id ?? '');
  if (season === 'winter' || season === 'christmas' || season === 'newyear') return hashStr(id) % 3 ? 'snow' : 'camp';
  if (m.def.floor === 'field') return 'farm';
  return (['garden', 'camp', 'market', 'harbor', 'farm', 'city', 'garden', 'camp'] as const)[hashStr(id) % 8];
}
export function cozyTop(m: ParsedMap, dens: number, season: string, theme?: string): Cozy | null {
  const W = m.w, H = m.h, G = m.grid;
  if (W < 6 || H < 6) return null;
  const id = String(m.def.id ?? '') || `${W}x${H}`;
  const T = theme && TOP[theme] ? theme : topTheme(m, season), set = TOP[T], S = SEASON[season];
  const R = rng(hashStr(`${id}:${T}:top`));
  const out: Cozy = { props: [], amb: [], rays: [], worn: [], vignette: true, ground: T };
  const solidAt = (x: number, y: number) => { const c = G[y][x]; return isSolidChar(c) || isDiagChar(c) || !!m.cover?.[y * W + x]; };
  /* reach: from every feature over cells a ball can be on */
  const pass = new Uint8Array(W * H), reach = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) pass[y * W + x] = +(!solidAt(x, y) && !isVoidChar(G[y][x]));
  const q: number[] = [];
  for (const f of m.features) { const i = Math.floor(f.y) * W + Math.floor(f.x); if (f.x >= 0 && f.y >= 0 && f.x < W && f.y < H && pass[i] && !reach[i]) { reach[i] = 1; q.push(i); } }
  if (!q.length) for (let i = 0; i < W * H; i++) if (pass[i]) { reach[i] = 1; q.push(i); }
  for (let h = 0; h < q.length; h++) { const i = q[h], x = i % W, y = (i / W) | 0; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, ny = y + dy, j = ny * W + nx; if (nx >= 0 && ny >= 0 && nx < W && ny < H && pass[j] && !reach[j]) { reach[j] = 1; q.push(j); } } }
  /* distance from reachable floor (8 ways, up to 9) */
  const dR = new Uint8Array(W * H).fill(9), dq: number[] = [];
  for (let i = 0; i < W * H; i++) if (reach[i]) { dR[i] = 0; dq.push(i); }
  for (let h = 0; h < dq.length; h++) { const i = dq[h], x = i % W, y = (i / W) | 0; if (dR[i] >= 8) continue; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const nx = x + dx, ny = y + dy, j = ny * W + nx; if (nx >= 0 && ny >= 0 && nx < W && ny < H && dR[j] > dR[i] + 1) { dR[j] = dR[i] + 1; dq.push(j); } } }
  const busy = decorKeepClear(m), occ = new Uint8Array(W * H);
  const cellsOk = (b: readonly number[], f: (i: number) => boolean) => {
    if (b[0] < 0 || b[1] < 0 || b[2] > W || b[3] > H) return false;
    for (let y = Math.floor(b[1]); y < Math.ceil(b[3]); y++) for (let x = Math.floor(b[0]); x < Math.ceil(b[2]); x++) if (!f(y * W + x)) return false;
    return true;
  };
  const mark = (b: readonly number[]) => { for (let y = Math.floor(b[1]); y < Math.ceil(b[3]); y++) for (let x = Math.floor(b[0]); x < Math.ceil(b[2]); x++) occ[y * W + x] = 1; };
  const wallIn = (b: readonly number[]) => { for (let y = Math.floor(b[1]); y < Math.ceil(b[3]); y++) for (let x = Math.floor(b[0]); x < Math.ceil(b[2]); x++) if (solidAt(x, y)) return true; return false; };
  const sw = (a: string[]) => (S?.top.length && R() < SWAP ? pick(R, S.top) : pick(R, a));
  const chance = (p: number) => R() < p * dens;
  const clear3 = (x: number, y: number) => { for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const cx = Math.floor(x) + dx, cy = Math.floor(y) + dy, j = cy * W + cx; if (cx < 0 || cy < 0 || cx >= W || cy >= H || reach[j] || busy[j]) return false; } return true; };
  /* the parts nobody can reach: big pieces where it is at least 3 from the play, smaller nearer (2) */
  let n = 0;
  const cap = Math.min(600, Math.round((W * H) / 3));
  for (const [list, need, step, p0, k0] of [[set.big, 3, 3, 0.7, 75], [set.med, 2, 2, 0.55, 70], [set.small, 2, 1, 0.45, 60]] as const) {
    for (let y = 0; y < H && n < cap; y += step) for (let x = 0; x < W && n < cap; x += step) {
      const cx = x + R() * step, cy = y + R() * step, i = Math.floor(cy) * W + Math.floor(cx);
      if (cx >= W || cy >= H || dR[i] < need || occ[i] || !chance(p0)) continue;
      const id = sw(list as unknown as string[]);
      const p = prop(id, cx, cy, k0 + Math.floor(R() * 45), R, { r: Math.floor(R() * 4) * 90, flip: R() < 0.5 });
      if (!p) continue;
      const b = p.it!.box;
      if (!cellsOk(b, (j) => dR[j] >= need && !occ[j] && !busy[j])) continue;
      if (wallIn(b)) p.it!.front = true;
      mark(b);
      out.props.push(p);
      n++;
      if (out.amb.length < AMB_MAX && list === set.big && R() < 0.35 && clear3(p.x, p.y)) out.amb.push({ f: R() < 0.5 ? 'fly' : 'drift', c: S ? Math.max(0, S.drift) as Amb['c'] : 1, x: p.x, y: p.y, s: R() });
    }
  }
  /* worn paths: flag to flag, and each team's spawns to its nearest flag (cell centres on the shortest way) */
  const route = (a: number, goal: Set<number>) => {
    const prev = new Int32Array(W * H).fill(-1), qq = [a];
    prev[a] = a;
    for (let h = 0; h < qq.length; h++) { const i = qq[h]; if (goal.has(i)) { const pts: number[] = []; for (let j = i; ; j = prev[j]) { pts.push((j % W) + 0.5, ((j / W) | 0) + 0.5); if (j === a) break; } return pts; } const x = i % W, y = (i / W) | 0; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, ny = y + dy, j = ny * W + nx; if (nx >= 0 && ny >= 0 && nx < W && ny < H && reach[j] && prev[j] < 0) { prev[j] = i; qq.push(j); } } }
    return null;
  };
  const fl = m.flags.map((f) => Math.floor(f.y) * W + Math.floor(f.x)).filter((i) => reach[i]);
  const onPath = new Uint8Array(W * H);
  if (fl.length >= 2) { const p = route(fl[0], new Set(fl.slice(1))); if (p) out.worn.push(p); }
  for (const list of Object.values(m.spawns)) { const s = list[0]; if (!s || !fl.length) continue; const p = route(Math.floor(s.y) * W + Math.floor(s.x), new Set(fl)); if (p && p.length > 4) out.worn.push(p); }
  for (const p of out.worn) for (let k = 0; k < p.length; k += 2) onPath[Math.floor(p[k + 1]) * W + Math.floor(p[k])] = 1;
  /* reachable floor: small flat ground detail only, mostly in corners and dead ends and along walls */
  const nearFlag = (x: number, y: number) => m.flags.some((f) => Math.abs(f.x - x) <= 3.5 && Math.abs(f.y - y) <= 3.5);
  const wallSide = (x: number, y: number) => { const o: [number, number][] = []; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= W || ny >= H || solidAt(nx, ny) || isVoidChar(G[ny][nx])) o.push([dx, dy]); } return o; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (!reach[i] || G[y][x] !== '.' || busy[i] || onPath[i] || occ[i] || nearFlag(x + 0.5, y + 0.5)) continue;
    const ws = wallSide(x, y), p0 = ws.length >= 3 ? 0.65 : ws.length === 2 ? 0.4 : ws.length === 1 ? 0.15 : 0.015;
    if (!chance(p0)) continue;
    const [dx, dy] = ws.length ? ws[Math.floor(R() * ws.length)] : [0, 0];
    const id = pick(R, set.ground);
    const p = prop(id, x + 0.5 + dx * 0.25, y + 0.5 + dy * 0.25, 55 + Math.floor(R() * 35), R, { r: Math.floor(R() * 4) * 90, op: 0.75 });
    if (!p || !GROUND_OK.has(id)) continue;
    const b = p.it!.box;
    if (!cellsOk(b, (j) => !busy[j] && !occ[j] && (reach[j] ? G[(j / W) | 0][j % W] === '.' && !onPath[j] : true))) continue;
    occ[i] = 1;
    out.props.push(p);
  }
  return out.props.length || out.worn.length ? out : null;
}
