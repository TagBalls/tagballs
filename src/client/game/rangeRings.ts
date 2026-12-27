import { GRAV_PU, ITEM_BOMB_RADIUS, PHYS, POWER } from '../../shared/constants';
import { BF_ALIVE, BF_BLAST, BF_FREEZE, BF_INVIS, BF_MINE, actionOf } from '../../shared/protocol';
import { ACT_SHOCK } from '../../shared/simData/physics';
import { gpRead } from '../../shared/simData/powers';
import { itemOfCode } from '../../shared/simData/items';
import { EXTRA_PU_COLOR } from './powerArt';
import type { Settings } from '../lib/settings';

type RangeKind = 'blast' | 'bomb' | 'freeze' | 'shock' | 'slowmo' | 'mine' | 'pound';
/* (its choices and their labels: lib/visualToggles.ts PU_RINGS_ORDER) */
type RangePref = NonNullable<Settings['puRings']>;

/* each area powerup's reach in tiles: Rolling Bomb the room's phys.blastRadius (setRollingBombReach: 5 tiles, or 4.25
   on a server before bomb-reach-5), the Bomb item its own ITEM_BOMB_RADIUS, Freeze, Shock and Slow-mo their own, a Mine
   the map bomb's push it goes off with, a Ground Pound's landing GRAV_PU.poundRadius */
const RANGE_R: Record<RangeKind, number> = {
  blast: PHYS.blastRadius, bomb: ITEM_BOMB_RADIUS, freeze: POWER.freezeRadius, shock: POWER.shockRadius, slowmo: POWER.slowRadius, mine: PHYS.bombRadius, pound: GRAV_PU.poundRadius,
};
/* the Rolling Bomb's reach the room plays (client.ts applyRules, from roomReach) */
export const setRollingBombReach = (r: number) => void (RANGE_R.blast = r);
export const rangeOf = (kind: RangeKind) => RANGE_R[kind];
const colorOf = (kind: RangeKind, blast: string) =>
  kind === 'blast' || kind === 'bomb' ? blast : kind === 'mine' ? '#ff6b5a' : EXTRA_PU_COLOR[kind] ?? '#ffffff';

interface RangeBall { id: number; x: number; y: number; flags: number; fl?: number; gp?: number; slh?: number }

/* The area powerups a ball holds now, from what the snapshot says about it. A ball holds one bomb at a time (Rolling
   Bomb, Freeze, Shock, Slow-mo or Mine); a Shock waiting behind a Space move reads as a Rolling Bomb (the same reach).
   item: its held item's code (shared/items.ts): a Bomb item its own reach (ITEM_BOMB_RADIUS), a Mine item as far as the
   powerup. A Ground Pound
   shows its reach only while it slams down (that's where it lands). */
function heldRanges(b: RangeBall, item?: number): RangeKind[] {
  const out: RangeKind[] = [];
  const f = b.flags;
  if (f & BF_FREEZE) out.push('freeze');
  else if (f & BF_BLAST) out.push(actionOf(f) === ACT_SHOCK ? 'shock' : 'blast');
  if (b.slh) out.push('slowmo');
  if (f & BF_MINE) out.push('mine');
  const ik = item ? itemOfCode(item) : null;
  if (ik === 'bomb') out.push('bomb');
  if (ik === 'mine' && !out.includes('mine')) out.push('mine');
  if (b.gp && gpRead(b.gp).pounding) out.push('pound');
  return out;
}

/* ---------- the flash where one went off ---------- */

interface Flash { kind: RangeKind; x: number; y: number; fl?: number; at: number }
let flashes: Flash[] = [];
const FLASH_MS = 750;
/* An area powerup went off at (x, y) (fl: its layer, when known). Prediction and the server's word can both report
   the same one: a second within 0.6 s and half a tile is the same flash. */
export function rangeFlash(kind: RangeKind, x: number, y: number, fl?: number) {
  if (typeof document !== 'undefined' && document.hidden) return;
  const now = performance.now();
  if (flashes.some((f) => f.kind === kind && now - f.at < 600 && Math.abs(f.x - x) < 0.5 && Math.abs(f.y - y) < 0.5)) return;
  flashes.push({ kind, x, y, at: now, ...(fl !== undefined ? { fl } : {}) });
  if (flashes.length > 24) flashes.shift();
}
export const clearRangeFlashes = () => void (flashes = []);

/* ---------- drawing ---------- */

interface RangeDraw {
  balls: RangeBall[];
  you: number;
  players: Map<number, { team: number }>;
  itemsHeld?: Map<number, { k: number }>;
  puRings?: RangePref;
}
/* ctx in tile units. floor: a 3D view's floor picture (lines a touch wider, it's seen at a slant). rel: how a layer
   shows from the one drawn (render.ts relOf: 0 is yours); hide: a ball the view leaves out; blast: the pack's Rolling
   Bomb color. */
export function drawRangeRings(ctx: CanvasRenderingContext2D, d: RangeDraw, o: { floor: boolean; rel: (l: number) => number; hide: (id: number) => boolean; blast: string }) {
  const pref = d.puRings ?? 'mine';
  const now = performance.now();
  if (flashes.length) flashes = flashes.filter((f) => now - f.at < FLASH_MS);
  if (pref === 'off') return;
  const myTeam = d.players.get(d.you)?.team ?? 0;
  const w = o.floor ? 0.07 : 0.05;
  ctx.save();
  ctx.lineCap = 'round';
  /* held: dashed, crawling slowly round so it reads as a reach, not a wall */
  ctx.setLineDash([0.34, 0.22]);
  ctx.lineDashOffset = -((now / 1000) * 0.35) % 0.56;
  ctx.lineWidth = w;
  for (const b of d.balls) {
    if (!(b.flags & BF_ALIVE) || o.hide(b.id) || o.rel(b.fl ?? 0) !== 0) continue;
    const mine = b.id === d.you;
    if (!mine) {
      if (pref !== 'all') continue;
      const team = d.players.get(b.id)?.team ?? 0;
      /* (an enemy's Cloak: no ring, even while it's close enough to see) */
      if (b.flags & BF_INVIS && team !== myTeam) continue;
    }
    const kinds = heldRanges(b, d.itemsHeld?.get(b.id)?.k);
    for (const k of kinds) {
      ctx.globalAlpha = mine ? 0.5 : 0.3;
      ctx.strokeStyle = colorOf(k, o.blast);
      ctx.beginPath();
      ctx.arc(b.x, b.y, rangeOf(k), 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  /* went off: a solid ring at the reach and a faint wash inside it, fading out */
  ctx.setLineDash([]);
  for (const f of flashes) {
    if (f.fl !== undefined && o.rel(f.fl) !== 0) continue;
    const k = Math.max(0, (now - f.at) / FLASH_MS), a = (1 - k) ** 1.5;
    const c = colorOf(f.kind, o.blast), r = rangeOf(f.kind);
    ctx.beginPath();
    ctx.arc(f.x, f.y, r, 0, Math.PI * 2);
    ctx.globalAlpha = 0.12 * a;
    ctx.fillStyle = c;
    ctx.fill();
    ctx.globalAlpha = 0.85 * a;
    ctx.strokeStyle = c;
    ctx.lineWidth = w * 1.5;
    ctx.stroke();
  }
  ctx.restore();
}
