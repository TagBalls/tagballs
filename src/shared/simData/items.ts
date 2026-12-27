/* The data in items.ts that the page draws with, the editor checks with and map publish cleans with
, moved here unchanged. It imports no sim code (no Box2D, no physics step, no room);
   items.ts re-exports all of it, so its imports keep working. scripts/sim-data-leaf-test.mjs checks it stays a leaf. */
import type { MapDef } from '../map';
import { readObjects } from '../objects';
import { ruleOn, type Rules } from '../rules';

export const ITEM_KINDS = ['dash', 'blink', 'hover', 'bomb', 'mine', 'tilt'] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];
const isItemKind = (v: unknown): v is ItemKind => typeof v === 'string' && (ITEM_KINDS as readonly string[]).includes(v);
/* a kind's wire code: 1 + its index (0: no item) */
export const itemCode = (k: ItemKind) => ITEM_KINDS.indexOf(k) + 1;
export const itemOfCode = (c: number): ItemKind | null => ITEM_KINDS[c - 1] ?? null;

export const ITEM_INFO: Record<ItemKind, { name: string; color: string; tip: string }> = {
  dash: { name: 'Dash', color: '#5fd4ff', tip: 'A burst of speed the way you steer.' },
  blink: { name: 'Blink', color: '#c58bff', tip: 'Warp a few tiles ahead, through walls.' },
  hover: { name: 'Hover', color: '#6ff0a8', tip: 'Lift off and float over spikes and holes. Press again in the air to stay up.' },
  bomb: { name: 'Bomb', color: '#ff8a3d', tip: 'Knocks every ball near you away, teammates too.' },
  mine: { name: 'Mine', color: '#ff5470', tip: 'Drops a mine that goes off when an enemy rolls near.' },
  tilt: { name: 'Tilt', color: '#ffd25a', tip: 'Tilts the whole floor the way you face for a few seconds.' },
};

export const ITEM = {
  /* a pad's uses and time back when the inspector leaves them alone */
  uses: 3,
  maxUses: 9,
  /* seconds */
  back: 10,
  maxBack: 30,
  /* how close a ball's centre comes to take it (tiles) */
  reach: 0.75,
  /* ticks between two uses (a held key never repeats: each use is a fresh press) */
  rest: 12,
  /* Hover: the climb it gives (tiles/s; a hop is 6), 0.6 s up and down, about 1.2 tiles high at the top */
  hoverLift: 8,
  /* ...pressed again in the air only below this height (tiles), so a stack of presses can't climb for ever */
  hoverMax: 1.2,
  /* Hover on a gravity map: up at least this fast (tiles/s; Jet Burst's is 11) */
  hoverUp: 10,
} as const;
/* uses that never run out (a pad's params.n 0) */
export const ITEM_UNLIMITED = 255;

/* ---------- pads ---------- */
/* a pad as the game reads it: where, its layer, the item's code, the uses it gives (ITEM_UNLIMITED: never run out),
   ticks to come back (0: always there) */
export interface ItemPad { x: number; y: number; l: number; k: number; n: number; re: number }
/* a pad object's settings as saved (defaults filled in); kind null when it has none */
export function padSettings(params: Record<string, unknown> | undefined): { it: ItemKind | null; n: number; re: number } {
  const p = params ?? {};
  const n = typeof p.n === 'number' && Number.isInteger(p.n) && p.n >= 0 && p.n <= ITEM.maxUses ? p.n : ITEM.uses;
  const re = typeof p.re === 'number' && Number.isInteger(p.re) && p.re >= 0 && p.re <= ITEM.maxBack ? p.re : ITEM.back;
  return { it: isItemKind(p.it) ? p.it : null, n, re };
}
/* The map's item pads, in object order (their index is the wire's). Pads with no item are left out. */
const padCache = new WeakMap<object, ItemPad[]>();
export function itemPadsOf(def: Pick<MapDef, 'objects' | 'tiles' | 'layers'> | null | undefined): ItemPad[] {
  if (!def?.objects?.length) return [];
  const hit = padCache.get(def.objects);
  if (hit) return hit;
  const out: ItemPad[] = [];
  padCache.set(def.objects, out);
  for (const o of readObjects(def)) {
    if (o.kind !== 'item') continue;
    const s = padSettings(o.params);
    if (!s.it) continue;
    out.push({ x: o.x, y: o.y, l: o.layer ?? 0, k: itemCode(s.it), n: s.n === 0 ? ITEM_UNLIMITED : s.n, re: Math.round(s.re * 60) });
  }
  return out;
}
export function readHeld(w: readonly number[] | undefined): Map<number, { k: number; n: number }> {
  const m = new Map<number, { k: number; n: number }>();
  for (let i = 0; w && i + 2 < w.length; i += 3) m.set(w[i], { k: w[i + 1], n: w[i + 2] });
  return m;
}

/* pads to draw from a list of back ticks (prediction's, or a replay's state) */
export function padView(pads: readonly ItemPad[], back: readonly number[] | undefined, tick: number) {
  return pads.map((p, i) => {
    const bk = back?.[i] ?? 0, up = bk <= tick;
    return { x: p.x, y: p.y, l: p.l, k: p.k, n: p.n, up, fill: up || !p.re ? 1 : Math.max(0, Math.min(1, 1 - (bk - tick) / p.re)), station: !p.re };
  });
}
export type ItemPadDraw = ReturnType<typeof padView>[number];

/* the items rule, what each ball holds and the snapshot's item block reader (pure: moved from items.ts, delete-patch-a2) */
/* Is the game's item pads rule on: the host's pick (custom games), else on */
export const itemsOn = (rules: Rules | undefined) => ruleOn(rules, 'items');
/* k: the item's code (0 none), n: uses left (ITEM_UNLIMITED: never run out), m: uses it came with (for the HUD's
   pips), key: the Item key held last tick (a use needs a fresh press), cd: ticks before the next use */
export interface ItemState { k: number; n: number; m: number; key: boolean; cd: number }
export const SNAP_ITEM_MARK = 0xbc;
export function readItemBlock(bytes: Uint8Array | undefined): Map<number, ItemState> {
  const m = new Map<number, ItemState>();
  if (!bytes) return m;
  for (let i = 0; i + 4 < bytes.length; i += 5) m.set(bytes[i], { k: bytes[i + 1], n: bytes[i + 2], m: bytes[i + 3], key: (bytes[i + 4] & 128) !== 0, cd: bytes[i + 4] & 127 });
  return m;
}
