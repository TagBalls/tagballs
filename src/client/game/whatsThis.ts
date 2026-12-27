import { SIGN_DWELL_MS } from './signDwell';
import './whatsThis.css';
import { TICK_RATE, TIMING, teamName, type PowerupKind, type Team } from '../../shared/constants';
import { LEGEND, WALL_MATS, type Feature, type ParsedMap } from '../../shared/map';
import { OBJ, objBox, objIndexOf, objLocal, railPoints, type ObjKind, type RObj } from '../../shared/objects';
import { CT, bodyOf, contraptionsOf, ctMapPoses, nearBody, partsOf } from '../../shared/simData/contraptions';
import { CRUSHER_CHAR, SAW_CHAR, local as boxLocal, moverAt, sawAt, trapsOf } from '../../shared/traps';
import { isMovableObj } from '../../shared/movable';
import { ITEM_INFO, padSettings } from '../../shared/simData/items';
import { MARKS, type MarkKind } from '../../shared/minis/marks';
import { goalBoxes, goalOn } from '../../shared/goal';
import { PU_HIDDEN } from '../../shared/puMystery';
import { powerupTicks, type Timing } from '../../shared/rules';
import { FAMILY_OF } from '../editor/palette';
import { EXTRA_PU_COLOR } from './powerArt';
import { puInfo, puKindAt } from '../../shared/puInfo';
import { COLORS, teamColor, type DrawInput, type Renderer } from './render';
import { portalName } from '../../shared/teamPortalsLive';

/* a few words on what each powerup does (POWERUP_INFO has the full line) */
const PU_SHORT: Record<PowerupKind, string> = {
  grip: 'Much quicker acceleration',
  blast: 'Blasts all balls near away, saves from a tag',
  hunter: 'Pops any enemy it touches',
  freeze: 'Freezes enemies near it, saves from a tag',
  invis: 'Hidden from enemies unless close',
  shrink: 'Smaller, harder to catch',
  grow: 'Bigger and heavier, shoves harder',
  light: 'Lighter, quicker, easier to knock around',
  dash: 'Quick bursts the way it rolls',
  magnet: 'Pulls nearby enemies in',
  repel: 'Pushes nearby enemies away',
  bouncy: 'Bounces off walls and balls harder',
  brake: 'Can stop dead',
  oil: 'Drops slicks that make enemies slide',
  mine: 'Drops a mine that pops enemies',
  blink: 'Short jumps, even through walls',
  swap: 'Trades places with the nearest enemy',
  grapple: 'Hooks a wall and swings on a rope',
  shock: 'Space zaps enemies near it',
  sitter: 'Drops a block behind it',
  triple: 'Two more jumps in the air',
  walljump: 'Kicks off walls in the air',
  glide: 'Floats down slowly',
  pound: 'Slams down, knocks balls away',
  jet: 'Bursts upward',
  slowmo: 'Space slows enemies near it',
  heavy: 'Space held: heavy, shoves hard',
  rocket: 'Space held: fly the way you aim',
  spin: 'Space held: spin up, let go to zoom',
};
const puColor = (k: PowerupKind) => (k === 'grip' ? COLORS.grip : k === 'blast' ? COLORS.blast : k === 'hunter' ? COLORS.hunter : EXTRA_PU_COLOR[k] ?? '#ffffff');

/* tips that read badly cut (by tile char, object kind, contraption kind) */
const BRIEF_TILE: Record<string, string> = {
  '¦': 'Its beam pops you. The beam stops at walls',
  '5': 'Launches you the way it faces',
  q: 'A booster at the bottom sends you all the way round',
  s: 'Come in fast to get all the way round',
  U: 'A gate cut on the diagonal', I: 'A gate cut on the diagonal', J: 'A gate cut on the diagonal', K: 'A gate cut on the diagonal',
  '%': 'Gives you a random powerup',
  '-': 'Roll on while someone is on its pair and you trade places',
};
const BRIEF_OBJ: Partial<Record<ObjKind, string>> = {
  block: 'Solid, like a wall',
  anvil: 'Very heavy: balls shove it slowly. It presses buttons',
  kicker: 'A ramp that launches you',
  powerup: 'Gives you a powerup',
};
const MOVABLE = 'Balls push it around';
const METAL = 'Hard and dead: hardly any bounce';
/* a wall material's tile (its words); metal has none */
const MAT_TILE: Record<string, string> = { rubber: '=', cushion: '~', sticky: '&', slick: '$' };
/* the dot's color by palette group (a team piece takes its team's) */
const GROUP_COLOR: Record<string, string> = { Basics: '#aab4c6', Floors: '#5fd4ff', Hazards: '#ff5d5d', Movement: '#ffbf3f', Flags: '#ffffff', Teams: '#ffffff', Switches: '#ffd25a', Gravity: '#b98cff', Layers: '#9fe0a8' };
const CT_COLOR = '#d9a066', DOT = '#aab4c6';
/* tiles that need no card: plain floor and empty space, and the rally ball's and egg's start spots (balls) */
const NO_CARD = new Set(['.', ' ', 'Q', 'e']);
const PLAIN_WALL = new Set(['#', '7', '9', '1', '3']);
/* moving hazards' objects come from the hazards' own list (where they are now); map balls are balls */
const SKIP_OBJ = new Set<ObjKind>(['saw', 'crusher', 'platform', 'mfloor', 'ball']);

/* A tip cut to a few words: no editor how-to ("Click it again..."), no parentheses, no "Gravity maps:" style lead-in,
   as many sentences as fit in about 80 characters (at least one), no final period. */
const HOWTO = /^(click|pair|drag|place|paint|this tile|set its|pick|any length|any map|its angle)\b/i;
export function brief(tip: string): string {
  const s = tip.replace(/\s*\([^)]*\)/g, '').replace(/^(gravity|top-down) maps[.:]\s*/i, '').replace(/^[^.:]{1,24}:\s+/, '');
  const out: string[] = [];
  for (const raw of s.match(/[^.!?]+[.!?]*/g) ?? []) {
    const p = raw.trim();
    if (!p || HOWTO.test(p)) continue;
    if (out.length && out.join(' ').length + p.length > 80) break;
    out.push(p);
  }
  const t = (out.join(' ') || s.trim()).replace(/\.$/, '');
  return t.charAt(0).toUpperCase() + t.slice(1);
}
/* only does anything on one kind of map: the note for the other kind */
function mapNote(tip: string, gravityOnly: boolean | undefined, m: ParsedMap): string | undefined {
  if ((gravityOnly || /^gravity maps/i.test(tip)) && !m.gravity) return 'Gravity maps only';
  if (/^top-down maps/i.test(tip) && m.gravity) return 'Top-down maps only';
  return undefined;
}
/* a tile's name: its LEGEND name up to any comma, colon or semicolon, no arrow or corner mark; cut off, its family
   choice as a tag (Gate: Off, Timed door: Open) */
function tileName(ch: string): { name: string; tag?: string } {
  const raw = LEGEND[ch].name, cut = raw.split(/[,:;]/)[0];
  const name = cut.replace(/[\s→←↑↓↗↖↘↙◤◥◣◢]+$/u, '').trim();
  if (cut === raw) return { name };
  const lab = FAMILY_OF[ch]?.members.find(([c]) => c === ch)?.[1];
  return lab && /[a-z]/i.test(lab) && !name.toLowerCase().includes(lab.toLowerCase()) ? { name, tag: lab } : { name };
}

interface Card { name: string; desc: string; color: string; tag?: string; note?: string }
interface Hit extends Card {
  key: string;
  /* where it is on screen now (client px, r its size there), null when it isn't */
  screen(rect: DOMRect): { x: number; y: number; r: number } | null;
  /* it moves or changes by itself: look again on the timer */
  live?: boolean;
  /* a sign: its words wait SIGN_DWELL_MS like standing on it (game/signDwell.ts) */
  sign?: boolean;
}
type Pt = { x: number; y: number };

interface WhatsThisSource {
  /* your ball (the card keeps off it) */
  you(): number;
  /* the game's timings, for how long an orb's powerup lasts (default: the usual) */
  timing?(): Timing | undefined;
}

const RETEST = 150, REST_MS = 500, MIN_PX = 10, GAP = 10, EDGE = 8;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export class WhatsThis {
  private el: HTMLDivElement | null = null;
  private ptr: Pt | null = null;
  private hit: Hit | null = null;
  /* on (the last frame's switch), the piece the mouse is resting on (key) and the one timer: the rest, then the watch */
  private on = false;
  private pend: string | null = null;
  private since = 0;
  private timer = 0;
  private html = '';
  private size = { w: 0, h: 0 };
  private side = 0;
  private d: DrawInput | null = null;
  private m: ParsedMap | null = null;

  constructor(private canvas: HTMLCanvasElement, private renderer: Renderer, private src: WhatsThisSource, private enabled: () => boolean) {
    window.addEventListener('pointermove', this.onMove);
    document.documentElement.addEventListener('pointerleave', this.onLeave);
  }

  private onMove = (e: PointerEvent) => {
    const t = e.target;
    const onField = e.pointerType === 'mouse' && t instanceof HTMLCanvasElement && (t === this.canvas || t.classList.contains('v3d-gl') || t.classList.contains('v3d-over'));
    this.ptr = onField && !document.pointerLockElement ? { x: e.clientX, y: e.clientY } : null;
    if (this.on) this.look();
  };
  private onLeave = () => {
    this.ptr = null;
    this.reset();
  };

  /* each frame, after the view drew it (d: what it drew, m: the map): only notes them (the work is on mouse moves and
     the timer) */
  frame(_now: number, d: DrawInput, m: ParsedMap | null) {
    const on = this.enabled();
    this.renderer.hoverBalls = on;
    this.d = d;
    this.m = m;
    if (on === this.on && !(on && document.pointerLockElement && (this.hit || this.timer))) return;
    this.on = on;
    if (!on) {
      if (this.renderer.drawnBalls.size) this.renderer.drawnBalls.clear();
      if (this.renderer.drawnOrbs.size) this.renderer.drawnOrbs.clear();
    }
    this.reset();
    /* (just switched on with the mouse already on the field: its rest starts now) */
    if (on && this.ptr) this.look();
  }

  /* what's under the mouse now (null: nothing, a ball, the mouse off the field or locked) */
  private now(): Hit | null {
    return this.on && this.ptr && this.m && this.d && !document.pointerLockElement ? this.test(this.ptr, this.m, this.d) : null;
  }
  /* the mouse moved: off the shown piece, the card goes at once; onto a new piece, its rest starts over */
  private look() {
    this.check(performance.now());
    if (!this.timer && this.ptr) this.timer = window.setTimeout(this.tick, RETEST);
  }
  /* the one timer, every RETEST ms while the mouse is on the field: the map may move under a still mouse (the camera, a
     moving piece), and a piece rested on long enough gets its card */
  private tick = () => {
    this.timer = 0;
    if (!this.on || !this.ptr) return;
    this.check(performance.now());
    this.timer = window.setTimeout(this.tick, RETEST);
  };
  private check(now: number) {
    const h = this.now(), key = h?.key ?? null;
    if (this.hit && key !== this.hit.key) {
      this.hit = null;
      this.hide();
    }
    if (key !== this.pend) {
      this.pend = key;
      this.since = now;
    }
    if (!h) return;
    if (this.hit) {
      /* (shown: it stays anchored where it opened, following its piece, not the mouse; its words may change) */
      this.hit = { ...h, screen: this.hit.screen };
      if (!this.show(this.hit)) this.hit = null;
    } else if (now - this.since >= (h.sign ? SIGN_DWELL_MS : REST_MS)) {
      this.hit = h;
      if (!this.show(h)) this.hit = null;
    }
  }
  private reset() {
    clearTimeout(this.timer);
    this.timer = 0;
    this.pend = null;
    this.hit = null;
    this.hide();
  }
  /* the card for h beside its piece (fading in when it was hidden); false when the piece isn't on screen */
  private show(h: Hit) {
    const rect = this.canvas.getBoundingClientRect();
    const at = h.screen(rect);
    if (!at) {
      this.hide();
      return false;
    }
    const el = this.ensure();
    const html = `<div class="wth-head"><i style="--c:${h.color}"></i><b>${esc(h.name)}</b>${h.tag ? `<span class="wth-tag">${esc(h.tag)}</span>` : ''}</div>${h.desc ? `<div class="wth-desc">${esc(h.desc)}</div>` : ''}${h.note ? `<div class="wth-note">${esc(h.note)}</div>` : ''}`;
    const fresh = el.hidden;
    if (html !== this.html) {
      this.html = html;
      el.innerHTML = html;
      el.dataset.key = h.key;
      /* (shown first: a hidden card measures 0; still see-through, so the fade starts from nothing) */
      el.hidden = false;
      this.size = { w: el.offsetWidth, h: el.offsetHeight };
    }
    el.hidden = false;
    this.place(el, rect, at);
    /* (the measure above put it on screen see-through: the class now fades it in) */
    if (fresh) {
      void el.offsetWidth;
      el.classList.add('on');
    }
    return true;
  }

  /* ---------- what's under the mouse ---------- */

  private test(p: Pt, m: ParsedMap, d: DrawInput): Hit | null {
    const r = this.renderer, rect = this.canvas.getBoundingClientRect();
    /* a ball: nothing (and nothing under it) */
    for (const b of r.drawnBalls.values()) if (Math.hypot(rect.left + b.x - p.x, rect.top + b.y - p.y) < Math.max(MIN_PX, b.r * 1.15)) return null;
    /* a powerup orb that's up, where it was drawn (the one shown wins a near tie) */
    let best = 1, orb = -1;
    for (const [i, o] of r.drawnOrbs) {
      if (o.s === 'boost') continue;
      const k = (Math.hypot(rect.left + o.x - p.x, rect.top + o.y - p.y) / Math.max(MIN_PX, o.r * 1.4)) * (this.hit?.key.startsWith(`orb:${i}:`) ? 0.85 : 1);
      if (k < best) {
        best = k;
        orb = i;
      }
    }
    if (orb >= 0) return this.orbHit(orb, r.drawnOrbs.get(orb)!.s as number);
    const w = r.toWorld(p.x, p.y);
    const L = r.viewFl;
    return this.ctHit(w, L, m, d) ?? this.hazardHit(w, L, m, d) ?? this.objHit(w, L, m) ?? this.markHit(w, m, d) ?? this.tileHit(w, L, m, d);
  }

  /* a card at a fixed world point (rt: its size in tiles) */
  private at(x: number, y: number, rt: number) {
    return () => {
      const s = this.renderer.toScreen(x, y);
      return s ? { x: s.x, y: s.y, r: rt * s.k } : null;
    };
  }

  private orbHit(i: number, s: number): Hit {
    const screen = (rect: DOMRect) => {
      const o = this.renderer.drawnOrbs.get(i);
      return o ? { x: rect.left + o.x, y: rect.top + o.y, r: o.r } : null;
    };
    const key = `orb:${i}:${s}`;
    if (s === PU_HIDDEN) return { key, screen, live: true, name: 'Mystery', tag: 'Powerup', color: '#ffffff', desc: 'Could be any of them' };
    const k = puKindAt(s);
    if (!k) return { key, screen, live: true, name: 'Powerup', color: '#ffffff', desc: BRIEF_TILE['%'] };
    const secs = Math.round(powerupTicks(k, this.src.timing?.() ?? TIMING) / TICK_RATE);
    return { key, screen, live: true, name: puInfo(k).name, tag: 'Powerup', color: puColor(k), desc: PU_SHORT[k] ?? '', note: `Lasts ${secs} s` };
  }

  /* contraptions where they are now (the game's poses; else the map's clock) */
  private ctHit(w: Pt, L: number, m: ParsedMap, d: DrawInput): Hit | null {
    const list = contraptionsOf(m);
    if (!list.length) return null;
    const poses = d.ct && d.ct.length === list.length ? d.ct : ctMapPoses(list, d.renderTick);
    for (let i = list.length - 1; i >= 0; i--) {
      const c = list[i], q = poses[i];
      if (!q || q.broken || (q.l ?? c.layer ?? 0) !== L) continue;
      const on = c.kind === 'bridge' && q.planks
        ? q.planks.some(([x, y, a, len]) => segDist(w.x, w.y, x, y, x + Math.cos((a * Math.PI) / 180) * len, y + Math.sin((a * Math.PI) / 180) * len) < 0.3)
        : nearBody(partsOf(bodyOf(c)), q.x, q.y, q.a, w.x, w.y, 0.1);
      if (!on) continue;
      const base = { key: `ct:${c.id}`, screen: this.at(w.x, w.y, 0.3), live: true };
      /* movable props (shared/movable.ts): an anvil, a wall block or a drawn wall balls push */
      if (c.id.startsWith('~o')) {
        const o = m.def.objects?.find((x) => `~o${x.id}` === c.id);
        if (o?.kind === 'anvil') return { ...base, name: OBJ.anvil.name, color: DOT, desc: BRIEF_OBJ.anvil! };
        return { ...base, name: 'Movable block', color: DOT, desc: MOVABLE };
      }
      if (c.id.startsWith('~')) return { ...base, name: 'Movable wall', color: DOT, desc: MOVABLE };
      const sp = CT[c.kind];
      if (!sp) continue;
      return { ...base, name: sp.name, color: CT_COLOR, desc: brief(sp.tip), note: mapNote(sp.tip, sp.gravity, m) };
    }
    return null;
  }

  /* saws, crushers, moving walls and floors where they are now (shared/traps.ts) */
  private hazardHit(w: Pt, L: number, m: ParsedMap, d: DrawInput): Hit | null {
    const ix = trapsOf(m);
    if (!ix) return null;
    const tick = () => this.d?.hazardTick ?? this.d?.renderTick ?? d.renderTick;
    const st = (i: number) => (this.d ?? d).trapSt?.(i);
    for (const S of ix.saws) {
      if (S.l !== L) continue;
      const [x, y] = sawAt(S, tick(), st);
      if (Math.hypot(w.x - x, w.y - y) > S.r + 0.15) continue;
      const tip = S.obj !== undefined ? OBJ.saw : LEGEND[SAW_CHAR];
      return {
        key: `saw:${S.n}`, live: true, name: tip.name, color: GROUP_COLOR.Hazards, desc: brief(tip.tip),
        screen: () => {
          const [sx, sy] = sawAt(S, tick(), st);
          const s = this.renderer.toScreen(sx, sy);
          return s ? { x: s.x, y: s.y, r: S.r * s.k } : null;
        },
      };
    }
    for (const M of ix.movers) {
      if (M.l !== L) continue;
      const [x, y] = moverAt(M, tick(), st);
      const [a, b] = boxLocal(x, y, M.ux, M.uy, w.x, w.y);
      if (Math.abs(a) > M.hw + 0.1 || Math.abs(b) > M.hh + 0.1) continue;
      const tip = M.kind === 'crusher' ? (M.obj !== undefined ? OBJ.crusher : LEGEND[CRUSHER_CHAR]) : OBJ[M.kind];
      return { key: `mover:${M.n}`, live: true, screen: this.at(w.x, w.y, 0.3), name: tip.name, color: M.kind === 'crusher' ? GROUP_COLOR.Hazards : DOT, desc: brief(tip.tip), note: mapNote(tip.tip, undefined, m) };
    }
    return null;
  }

  /* free objects: the nearest point piece within reach, else the smallest area under the mouse */
  private objHit(w: Pt, L: number, m: ParsedMap): Hit | null {
    const ix = objIndexOf(m);
    if (!ix) return null;
    let pick: RObj | null = null, score = Infinity, point = false;
    for (const r of ix.list) {
      if (r.l !== L || SKIP_OBJ.has(r.kind) || !OBJ[r.kind]) continue;
      if ((r.kind === 'block' || r.kind === 'anvil') && isMovableObj(m.def, r.o.id)) continue;
      const sp = OBJ[r.kind];
      let s = Infinity, pt = false;
      if (r.kind === 'rail' || r.kind === 'band') {
        const pts = railPoints(r);
        for (let k = 0; k + 1 < pts.length; k++) if (segDist(w.x, w.y, pts[k][0], pts[k][1], pts[k + 1][0], pts[k + 1][1]) < 0.3) s = 50;
      } else if (sp.size || ['fan', 'spring', 'kicker', 'gate'].includes(r.kind)) {
        const [a, b] = objLocal(r, w.x, w.y);
        const box = objBox(r);
        /* (kinds with a size objBox leaves as a point: their w by h box) */
        const [a0, a1, b0, b1] = box[1] - box[0] < 0.61 && sp.size && !sp.size.line && r.kind !== 'gate' ? [-r.w / 2, r.w / 2, -r.h / 2, r.h / 2] : box;
        const pad = r.kind === 'gate' ? 0.2 : 0.1;
        if (a >= a0 - pad && a <= a1 + pad && b >= b0 - pad && b <= b1 + pad) s = 100 + (a1 - a0) * (b1 - b0);
      } else {
        const dd = Math.hypot(w.x - r.x, w.y - r.y);
        if (dd < Math.max(sp.r, 0.3) + 0.15) {
          s = dd;
          pt = true;
        }
      }
      if (s < score) {
        score = s;
        pick = r;
        point = pt;
      }
    }
    if (!pick) return null;
    const r = pick, sp = OBJ[r.kind], p = r.o.params ?? {};
    const screen = point ? this.at(r.x, r.y, Math.max(sp.r, 0.3)) : this.at(w.x, w.y, 0.3);
    const key = `obj:${r.o.id}`;
    if (r.kind === 'item') {
      const it = padSettings(p).it;
      if (!it) return { key, screen, name: sp.name, color: DOT, desc: brief(sp.tip) };
      return { key, screen, name: ITEM_INFO[it].name, tag: 'Item pad', color: ITEM_INFO[it].color, desc: brief(ITEM_INFO[it].tip), note: 'Press H to use it' };
    }
    if (r.kind === 'sign') return { key, screen, name: sp.name, color: DOT, desc: String(p.text ?? '') || brief(sp.tip), sign: true };
    const team = (r.kind === 'boost' || r.kind === 'conveyor') && (p.team === 1 || p.team === 2 || p.team === 3 || p.team === 4) ? (p.team as Team) : 0;
    const group = LEGEND[sp.tile]?.group;
    return {
      key, screen, name: sp.name, color: team ? teamColor(team) : GROUP_COLOR[group ?? ''] ?? DOT, desc: BRIEF_OBJ[r.kind] ?? brief(sp.tip),
      note: team ? `${teamName(team)} team only` : mapNote(sp.tip, sp.gravity, m),
    };
  }

  /* mode pieces that show in play: extra lives, boost pads, goals */
  private markHit(w: Pt, m: ParsedMap, d: DrawInput): Hit | null {
    const card = (k: MarkKind, x: number, y: number, rt: number, note?: string): Hit => ({ key: `mark:${k}:${x},${y}`, screen: this.at(x, y, rt), name: MARKS[k].name, color: MARKS[k].color, desc: brief(MARKS[k].tip), note });
    for (const o of d.lifeOrbs ?? []) if (Math.hypot(w.x - o.x, w.y - o.y) < 0.55) return card('life', o.x, o.y, 0.45);
    for (const b of d.boostPads ?? []) {
      const R = b.big ? 0.92 : 0.5;
      if (Math.hypot(w.x - b.x, w.y - b.y) < R + 0.05) return card(b.big ? 'boostbig' : 'boost', b.x, b.y, R, b.up ? undefined : 'Coming back');
    }
    if (goalOn(m.def)) for (const g of goalBoxes(m.def)) if (w.x >= g.x0 && w.x <= g.x1 && w.y >= g.y0 && w.y <= g.y1) return { ...card('goal', (g.x0 + g.x1) / 2, (g.y0 + g.y1) / 2, 0.5), screen: this.at(w.x, w.y, 0.3) };
    return null;
  }

  /* the tile under the mouse on the layer in view: its name and tip; a wall made of a material; a sign */
  private tileHit(w: Pt, L: number, m: ParsedMap, d: DrawInput): Hit | null {
    const v = m.layers?.[L] ?? m;
    const x = Math.floor(w.x), y = Math.floor(w.y);
    if (x < 0 || y < 0 || x >= v.w || y >= v.h) return null;
    const ch = v.grid[y][x];
    const key = `tile:${L}:${x},${y}`, screen = this.at(x + 0.5, y + 0.5, 0.5);
    if (NO_CARD.has(ch)) {
      const sign = L === 0 ? m.def.signs?.[`${x},${y}`] : undefined;
      return sign ? { key, screen, name: 'Sign', color: DOT, desc: sign, sign: true } : null;
    }
    if (PLAIN_WALL.has(ch)) {
      const mat = WALL_MATS[(v.mat[y * v.w + x] ?? 0) - 1];
      if (!mat) return null;
      const t = MAT_TILE[mat] ? LEGEND[MAT_TILE[mat]] : undefined;
      return { key, screen, name: t?.name ?? `${mat.charAt(0).toUpperCase()}${mat.slice(1)} wall`, color: GROUP_COLOR.Basics, desc: t ? brief(t.tip) : METAL };
    }
    const lg = LEGEND[ch];
    if (!lg) return null;
    const { name, tag } = tileName(ch);
    /* its feature, for its team and whether it's up (boosts, bombs, powerups) */
    let f: Feature | undefined;
    for (const i of v.byCell[y * v.w + x] ?? []) {
      const g = m.features[i];
      if (g && g.x === x && g.y === y && g.cx === x + 0.5 && (g.layer ?? 0) === L) {
        f = g;
        break;
      }
    }
    const used = !!f && (f.type === 'boost' || f.type === 'bomb' || f.type === 'powerup') && (d.feats[f.i]?.s ?? 1) === 0;
    const color = f?.team ? teamColor(f.team) : lg.group === 'Flags' || lg.group === 'Teams' ? teamColor(0) : GROUP_COLOR[lg.group] ?? DOT;
    /* a team portal by its team: "Red portal", Red team only (shared/teamPortalsLive.ts) */
    if (f?.type === 'portal' && f.team) return { key, screen, name: portalName(f.team), color, desc: brief(lg.tip.split('. ')[0]), note: `${teamName(f.team)} team only` };
    return { key, screen, live: used, name, tag, color, desc: BRIEF_TILE[ch] ?? brief(lg.tip), note: used ? 'Coming back' : mapNote(lg.tip, undefined, m) };
  }

  /* ---------- the card ---------- */

  private ensure() {
    if (!this.el) {
      const el = document.createElement('div');
      el.className = 'wth-card';
      el.setAttribute('role', 'tooltip');
      el.dataset.testid = 'whats-this';
      el.hidden = true;
      document.body.appendChild(el);
      this.el = el;
    }
    return this.el;
  }

  private hide() {
    if (this.el && !this.el.hidden) {
      this.el.hidden = true;
      this.el.classList.remove('on');
      this.html = '';
    }
  }

  /* beside the piece: right, else left, below or above; on screen, never over your own ball and over as few other balls
     as it can (the side it's on stays while it's as good, so it doesn't hop about). at: client px. */
  private place(el: HTMLDivElement, rect: DOMRect, at: { x: number; y: number; r: number }) {
    const { w, h } = this.size, cx = at.x, cy = at.y, r = Math.max(4, at.r);
    const vw = window.innerWidth, vh = window.innerHeight, you = this.src.you();
    const clampY = (y: number) => Math.max(EDGE, Math.min(vh - h - EDGE, y));
    const clampX = (x: number) => Math.max(EDGE, Math.min(vw - w - EDGE, x));
    const tries = [
      { x: cx + r + GAP, y: clampY(cy - h / 2) },
      { x: cx - r - GAP - w, y: clampY(cy - h / 2) },
      { x: clampX(cx - w / 2), y: cy + r + GAP },
      { x: clampX(cx - w / 2), y: cy - r - GAP - h },
    ];
    const fits = (s: Pt) => s.x >= EDGE && s.x + w <= vw - EDGE && s.y >= EDGE && s.y + h <= vh - EDGE;
    const score = (s: Pt) => {
      if (!fits(s)) return 1e6;
      let n = 0;
      for (const [id, o] of this.renderer.drawnBalls) {
        const mx = rect.left + o.x, my = rect.top + o.y;
        const nx = Math.max(s.x, Math.min(mx, s.x + w)), ny = Math.max(s.y, Math.min(my, s.y + h));
        if (Math.hypot(nx - mx, ny - my) < o.r + 4) n += id === you ? 1000 : 1;
      }
      return n;
    };
    const sc = tries.map(score);
    const best = sc.indexOf(Math.min(...sc));
    if (sc[this.side] > sc[best]) this.side = best;
    const pick = sc[this.side] < 1e6 ? tries[this.side] : { x: clampX(tries[0].x), y: clampY(tries[0].y) };
    el.style.transform = `translate(${Math.round(pick.x)}px, ${Math.round(pick.y)}px)`;
  }

  dispose() {
    clearTimeout(this.timer);
    window.removeEventListener('pointermove', this.onMove);
    document.documentElement.removeEventListener('pointerleave', this.onLeave);
    this.renderer.hoverBalls = false;
    this.renderer.drawnBalls.clear();
    this.renderer.drawnOrbs.clear();
    this.el?.remove();
    this.el = null;
  }
}

/* (x, y)'s distance from the segment a to b */
function segDist(x: number, y: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
  return Math.hypot(ax + dx * t - x, ay + dy * t - y);
}
