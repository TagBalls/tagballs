
export interface DecorTheme { floorA: string; floorB: string; wall: string; wallShade: string; void: string; light: boolean; fxInk?: string }
export interface DecorPal {
  light: boolean;
  /* the back of the room: the floor itself */
  base: string;
  /* silhouettes: near (posts, benches) and far (skyline, hills: two bands, drawn see-through: BAND_A) */
  ink: string; far: string; far2: string;
  /* a lit edge, and warm light (windows, lamp heads); the pool under a lamp is warm at a low alpha (glowA) */
  hi: string; warm: string; glowA: number;
  /* materials, each only a little off the floor */
  wood: string; leaf: string; leaf2: string; stone: string; metal: string; bloom: string; cloth: string;
}

type Rgb = [number, number, number];
const rgb = (hex: string): Rgb => {
  const h = hex.replace('#', '');
  const f = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6);
  const n = parseInt(f, 16);
  return Number.isFinite(n) ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : [128, 128, 128];
};
const hex = (c: Rgb) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
export const mixHex = (a: string, b: string, k: number) => { const x = rgb(a), y = rgb(b); return hex([x[0] + (y[0] - x[0]) * k, x[1] + (y[1] - x[1]) * k, x[2] + (y[2] - x[2]) * k]); };
/* half the saturation taken out (toward its own grey) */
const calm = (c: string, k = 0.5) => { const [r, g, b] = rgb(c); const l = 0.3 * r + 0.59 * g + 0.11 * b; return hex([r + (l - r) * k, g + (l - g) * k, b + (l - b) * k]); };

/* the far bands' opacity: the floor's own tiles show through, so a band never reads as a surface */
export const BAND_A = 0.45;

const lum = (c: string) => { const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; const [r, g, b] = rgb(c); return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
const contrastOf = (a: string, b: string) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const CAP_WALL = 0.85, CAP_MIN = 1.2;

export function decorPal(t: DecorTheme, rich = false): DecorPal {
  const base = t.floorA;
  const L = !!t.light;
  const cap = Math.max(CAP_MIN, CAP_WALL * contrastOf(t.wall, base));
  /* each color pulled toward its tint, then eased back toward the floor until it is under the cap */
  const capped = (c: string) => { let k = 1, out = c; while (contrastOf(out, base) > cap && k > 0.05) { k *= 0.8; out = mixHex(base, c, k); } return out; };
  /* the shade a silhouette leans to: the pack's wall shade on a light pack, its void on a dark one */
  const dark = L ? t.wallShade : t.void;
  const tint = (c: string, k: number, warmish = true) => capped(calm(mixHex(base, c, rich && warmish ? Math.min(0.62, k * 2) : k), rich && warmish ? 0.22 : 0.45));
  const calmC = (c: string) => capped(calm(c));
  return {
    light: L,
    base,
    /* (a dark pack's near props lean to its wall color, lit a little, as dark on dark doesn't read; capped under the walls) */
    ink: calmC(L ? mixHex(base, dark, 0.22) : mixHex(base, t.wall, 0.34)),
    far: calmC(mixHex(base, dark, L ? 0.1 : 0.16)),
    far2: calmC(mixHex(base, dark, L ? 0.16 : 0.26)),
    hi: capped(mixHex(base, L ? '#ffffff' : (t.fxInk ?? '#ffffff'), L ? 0.35 : 0.1)),
    warm: tint(L ? '#ffe7a8' : '#ffd890', L ? 0.32 : 0.3),
    glowA: L ? 0.06 : 0.13,
    wood: tint(L ? '#7a5a3a' : '#9a7350', L ? 0.2 : 0.26),
    leaf: tint('#5d8a55', L ? 0.22 : 0.28),
    leaf2: tint('#7fa36a', L ? 0.18 : 0.22),
    /* (cool ones stay plain in the rich set: a bluish grey could come near a blue team) */
    stone: tint('#8c8a84', L ? 0.18 : 0.22, false),
    metal: tint('#7f8a96', L ? 0.2 : 0.24, false),
    bloom: tint('#e8dca0', L ? 0.28 : 0.3),
    cloth: tint('#c9b48a', L ? 0.2 : 0.24),
  };
}
/* a placed prop's tint (shared/decorKit.ts KIT_TINTS): every material pulled toward it, then eased back under the walls
   like the rest; light, warm and the floor stay the pack's own. Pure: the test reads it too. */
export function tintPal(t: DecorTheme, P: DecorPal, tint: string): DecorPal {
  const base = t.floorA, cap = Math.max(CAP_MIN, CAP_WALL * contrastOf(t.wall, base));
  const capped = (c: string) => { let k = 1, out = c; while (contrastOf(out, base) > cap && k > 0.05) { k *= 0.8; out = mixHex(base, c, k); } return out; };
  const to = (c: string, k: number) => capped(calm(mixHex(c, mixHex(base, tint, P.light ? 0.4 : 0.5), k), 0.25));
  return { ...P, ink: to(P.ink, 0.25), far: to(P.far, 0.35), far2: to(P.far2, 0.35), wood: to(P.wood, 0.6), leaf: to(P.leaf, 0.6), leaf2: to(P.leaf2, 0.6), stone: to(P.stone, 0.6), metal: to(P.metal, 0.6), bloom: to(P.bloom, 0.5), cloth: to(P.cloth, 0.6) };
}
