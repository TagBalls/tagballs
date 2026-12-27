import { BUILD_KINDS, BUILD_PINS, BUILD_PINS_MAX, BUILD_PRESET, BUILD_TURN, buildAngle, buildCheck, type BuildAnswer, type BuildEvent, type BuilderData, type BuildWorld } from '../../../shared/minis/builder';
import { BUILDER_ID } from '../../../shared/minis/groupN';
import { marksOf } from '../../../shared/minis/marks';
import { PHYS } from '../../../shared/constants';

const BALL_RADIUS = PHYS.ballRadius;
import { fxOn } from '../fxTiers';
import { DECO } from '../wallDeco';
import { modeKeys } from '../modeKeys';
import type { GameClient } from '../client';
import type { ClientMode, ModeDraw } from '../modes';
import { typingKey } from '../../lib/gameKeys';

/* a piece as the page keeps it: the room's word (its make pose, its last record and when), its Bolts in its own frame */
interface Piece { slot: number; kind: number; st: boolean; x: number; y: number; a: number; vx: number; vy: number; w: number; at: number; pins: [number, number][] }
/* the look: pieces' fills (wood, not a pin's colour), the edge and grain on Medium and High */
const BUILD_LOOK = { plank: '#c48a4a', crate: '#a8733c', edge: '#5e3d1d', grain: 'rgba(60,35,15,0.35)', ok: '#ffffff', bad: '#ff4b4b', prize: '#f5c542', exit: '#5fe08a' } as const;
/* what a piece is drawn with at a setting (fx-tiers: build.pieces always, build.detail off on Low) */
function buildLook(low: boolean) {
  return { detail: fxOn('build.detail', low ? 'low' : 'high'), pinPx: low ? 6 : 8, dash: low ? [0.12, 0.12] : [0.25, 0.15] };
}

const ANGLE = (deg: number) => buildAngle(deg);
const local = (p: { x: number; y: number; a: number }, wx: number, wy: number): [number, number] => {
  const c = Math.cos(p.a), s = Math.sin(p.a), dx = wx - p.x, dy = wy - p.y;
  return [c * dx + s * dy, -s * dx + c * dy];
};
const world = (p: { x: number; y: number; a: number }, lx: number, ly: number): [number, number] => {
  const c = Math.cos(p.a), s = Math.sin(p.a);
  return [p.x + c * lx - s * ly, p.y + s * lx + c * ly];
};

export class BuilderClient implements ClientMode {
  /* the room's pieces by slot, its welds, the cast under way (everyone's outline), what the bar shows */
  readonly pieces = new Map<number, Piece>();
  readonly joints: { a: number; b: number; x: number; y: number }[] = [];
  cast: { slot: number; kind: number; x: number; y: number; a: number; pins: [number, number][]; end: number } | null = null;
  /* the bar (game/minis/builderHud.tsx reads these): the piece picked, its turn in degrees, the Bolts on the outline (its
     own frame), Bolt armed for the next click, the last refusal from the room and when */
  kind = 1;
  deg = 0;
  pins: [number, number][] = [];
  armed = false;
  /* the outline held still while Bolts go on it (from Q until the cast or a right click) */
  held: { x: number; y: number } | null = null;
  heardNo: { why: string; at: number } | null = null;
  /* the outline under the pointer and the check's answer, this frame */
  ghost: { x: number; y: number; ok: BuildAnswer } | null = null;
  /* who built each run (the next Builder: the top scorer not yet in here) */
  readonly built = new Set<number>();
  private ptr: { cx: number; cy: number } | null = null;
  private atTile: { x: number; y: number } | null = null;
  private unstickSent = '';
  private ver = 0;
  private off: (() => void)[] = [];

  constructor(private c: GameClient) {
    if (typeof window === 'undefined') return;
    const onMove = (e: PointerEvent) => { this.ptr = { cx: e.clientX, cy: e.clientY }; };
    const onKey = (e: KeyboardEvent) => this.key(e);
    const onWheel = (e: WheelEvent) => {
      if (!this.building()) return;
      this.turn((e.deltaY > 0 ? 1 : -1) * (e.shiftKey ? BUILD_TURN : 3 * BUILD_TURN));
      e.preventDefault();
    };
    const onMenu = (e: MouseEvent) => {
      if (!this.building()) return;
      e.preventDefault();
      this.cancel();
    };
    addEventListener('pointermove', onMove, { passive: true });
    addEventListener('keydown', onKey, true);
    addEventListener('wheel', onWheel, { passive: false, capture: true });
    addEventListener('contextmenu', onMenu, true);
    const codes = new Set(['Digit1', 'Digit2', 'Digit3', 'Digit4', 'KeyQ', 'KeyZ', 'KeyV']);
    const claims = (code: string) => codes.has(code) && this.building();
    modeKeys.claims = claims;
    this.off.push(() => { if (modeKeys.claims === claims) modeKeys.claims = null; });
    this.off.push(() => removeEventListener('pointermove', onMove), () => removeEventListener('keydown', onKey, true), () => removeEventListener('wheel', onWheel, true), () => removeEventListener('contextmenu', onMenu, true));
  }
  destroy() {
    for (const f of this.off) f();
    this.off = [];
  }

  get data(): BuilderData | undefined {
    const m = this.c.state.mode;
    return m?.k === 'mini' && m.id === BUILDER_ID ? (m.data as BuilderData | undefined) : undefined;
  }
  /* I am the Builder and may cast now (head start or the run, not handed to the bot) */
  building(): boolean {
    const d = this.data;
    return !!d && (d.ph === 1 || d.ph === 2) && d.b.includes(this.c.you) && !d.bot;
  }
  /* bumped on every change the bar shows */
  get version() {
    return this.ver;
  }

  /* ---------- what the room tells ---------- */

  roomEvent(ev: { k: string; [key: string]: unknown }) {
    const e = ev as BuildEvent;
    const tick = this.c.lastSnapTick;
    switch (e.e) {
      case 'run':
        this.pieces.clear();
        this.joints.length = 0;
        this.cast = null;
        this.pins = [];
        this.armed = false;
        this.heardNo = null;
        this.built.add(e.by);
        break;
      case 'cast':
        this.cast = { slot: e.s, kind: e.kind, x: e.x, y: e.y, a: e.a, pins: e.p, end: e.end };
        break;
      case 'cancel':
        if (this.cast?.slot === e.s) this.cast = null;
        break;
      case 'piece': {
        const pins = this.cast?.slot === e.s ? this.cast.pins.map(([px, py]) => local(e, px, py)) : [];
        this.pieces.set(e.s, { slot: e.s, kind: e.kind, st: !!e.st, x: e.x, y: e.y, a: e.a, vx: 0, vy: 0, w: 0, at: tick, pins });
        if (this.cast?.slot === e.s) this.cast = null;
        break;
      }
      case 'joint':
        this.joints.push({ a: e.a, b: e.b, x: e.x, y: e.y });
        break;
      case 'gone':
        this.pieces.delete(e.s);
        for (let i = this.joints.length - 1; i >= 0; i--) if (this.joints[i].a === e.s || this.joints[i].b === e.s) this.joints.splice(i, 1);
        break;
      case 'no':
        if (this.building()) this.heardNo = { why: e.why, at: performance.now() };
        break;
    }
    this.ver++;
  }

  /* a snapshot: the room's records on the page's copy (for drawing without a predictor), the unstuck balls to the
     predictor, and any piece the room has that the predictor lacks */
  onSnap(tick: number, _b: unknown, tags?: Map<number, Uint8Array>) {
    const d = this.data;
    if (d && d.p.length !== this.pieces.size) this.fromData(d, tick);
    if (!this.pieces.size) return;
    const blk = tags?.get(0xbb);
    if (blk) for (const [slot, q] of decodePieces(blk)) {
      const p = this.pieces.get(slot);
      if (p) Object.assign(p, q, { at: tick });
    }
    const u = d?.u.join(',') ?? '';
    if (u !== this.unstickSent) {
      this.unstickSent = u;
      this.c.buildUnstick(d?.u ?? []);
    }
    const pred = this.c.buildPieces();
    if (pred && pred.length / 6 < this.pieces.size) {
      const have = new Set<number>();
      for (let k = 0; k < pred.length; k += 6) have.add(pred[k]);
      for (const p of this.pieces.values()) if (!have.has(p.slot)) this.c.buildFeed({ k: 'build', e: 'piece', s: p.slot, kind: p.kind, x: p.x, y: p.y, a: p.a, st: p.st ? 1 : 0, by: d?.b[0] ?? 0 });
    }
  }
  /* the room's list (a page that joined mid-run, or a missed event): pieces it has that the page doesn't, at their rest
     pose; pieces gone */
  private fromData(d: BuilderData, tick: number) {
    const live = new Set(d.p.map((r) => r[0]));
    for (const s of [...this.pieces.keys()]) if (!live.has(s)) this.pieces.delete(s);
    for (const [slot, kind, st, x, y, a] of d.p) {
      if (this.pieces.has(slot)) continue;
      this.pieces.set(slot, { slot, kind, st: !!st, x, y, a, vx: 0, vy: 0, w: 0, at: tick, pins: [] });
      this.c.buildFeed({ k: 'build', e: 'piece', s: slot, kind, x, y, a, st, by: d.b[0] ?? 0 });
    }
    this.ver++;
  }

  /* the pieces as drawn this frame: the predictor's world, else the room's record moved on by its speed (at most 0.2 s) */
  private poses(renderTick: number): Piece[] {
    const list = [...this.pieces.values()];
    const pred = this.c.buildPieces();
    if (pred && pred.length) {
      for (let k = 0; k < pred.length; k += 6) {
        const p = this.pieces.get(pred[k]);
        if (p) { p.x = pred[k + 3]; p.y = pred[k + 4]; p.a = pred[k + 5]; p.at = renderTick; p.vx = p.vy = p.w = 0; }
      }
      return list;
    }
    return list.map((p) => {
      const dt = Math.max(0, Math.min(0.2, (renderTick - p.at) / 60));
      return dt && !p.st ? { ...p, x: p.x + p.vx * dt, y: p.y + p.vy * dt, a: p.a + p.w * dt } : p;
    });
  }

  /* ---------- casting ---------- */

  private key(e: KeyboardEvent) {
    if (!this.building() || e.ctrlKey || e.metaKey || e.altKey) return;
    if (typingKey(e)) return;
    const n = /^Digit([1-4])$/.exec(e.code);
    if (n) this.pick(Number(n[1]) - 1);
    else if (e.code === 'KeyQ') this.arm();
    else if (e.code === 'KeyZ') this.turn(-BUILD_TURN);
    else if (e.code === 'KeyV') this.turn(BUILD_TURN);
    else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }
  pick(kind: number) {
    this.kind = kind;
    this.pins = [];
    this.armed = false;
    this.held = null;
    this.ver++;
  }
  arm() {
    this.armed = !this.armed && this.pins.length < BUILD_PINS_MAX;
    if (this.armed && !this.held && this.ghost) this.held = { x: this.ghost.x, y: this.ghost.y };
    this.ver++;
  }
  turn(d: number) {
    this.deg = (((this.deg + d) % 360) + 360) % 360;
    this.ver++;
  }
  cancel() {
    if (this.pins.length || this.armed || this.held) {
      this.pins = [];
      this.armed = false;
      this.held = null;
    } else if (this.cast) this.c.send({ t: 'build', k: 'cancel' });
    this.ver++;
  }
  /* a click on the field: a Bolt on the outline when armed, else the cast */
  click(at: { x: number; y: number }): boolean {
    if (!this.building()) return false;
    this.atTile = at;
    /* (a held outline casts where it is held, wherever the click) */
    const c = this.held ?? at;
    const o = { x: c.x, y: c.y, a: ANGLE(this.deg) };
    if (this.armed) {
      const g = o;
      const [lx, ly] = local(g, at.x, at.y);
      const k = BUILD_KINDS[this.kind];
      this.pins.push([Math.max(-k.w / 2, Math.min(k.w / 2, lx)), Math.max(-k.h / 2, Math.min(k.h / 2, ly))]);
      this.armed = false;
      this.ver++;
      return true;
    }
    const pins = this.pins.map(([lx, ly]) => world(o, lx, ly).map((v) => Math.round(v * 1000) / 1000) as [number, number]);
    this.c.send({ t: 'build', k: BUILD_KINDS[this.kind].id, x: Math.round(c.x * 1000) / 1000, y: Math.round(c.y * 1000) / 1000, a: this.deg, p: pins.map(([x, y]) => ['bolt', x, y]) });
    this.pins = [];
    this.held = null;
    this.ver++;
    return true;
  }
  /* the world the check reads, from what the page has now */
  checkWorld(balls: { id: number; x: number; y: number; r?: number }[], pieces: Piece[]): BuildWorld | null {
    const d = this.data, m = this.c.map, def = this.c.mapDef;
    if (!d || !m || !def) return null;
    const me = balls.find((b) => b.id === this.c.you);
    const box = (k: { x: number; y: number; w?: number; h?: number }): [number, number, number, number] => [k.x - (k.w ?? 1) / 2, k.y - (k.h ?? 1) / 2, k.x + (k.w ?? 1) / 2, k.y + (k.h ?? 1) / 2];
    return {
      tiles: def.tiles, w: m.w, h: m.h, castsLeft: d.cl, paused: !!d.w,
      me: me ? { x: me.x, y: me.y } : null,
      balls: balls.map((b) => ({ x: b.x, y: b.y, r: b.r ?? BALL_RADIUS })),
      spawns: m.features.filter((f) => f.type === 'spawn').map((f) => ({ x: f.cx, y: f.cy })),
      prizes: marksOf(def, 'prize').map((k) => ({ x: k.x, y: k.y })),
      exits: marksOf(def, 'goal').map(box),
      nobuild: marksOf(def, 'nobuild').map(box),
      pieces, joints: this.joints,
    };
  }

  /* ---------- drawing ---------- */

  drawUnder(g: CanvasRenderingContext2D, dr: ModeDraw) {
    const def = this.c.mapDef;
    if (!def || dr.floor) return;
    const look = buildLook(DECO.low);
    /* the exit and the prizes */
    g.save();
    for (const e of marksOf(def, 'goal')) {
      const w = e.w ?? 1, h = e.h ?? 1;
      g.fillStyle = 'rgba(95,224,138,0.18)';
      g.fillRect(e.x - w / 2, e.y - h / 2, w, h);
      g.strokeStyle = BUILD_LOOK.exit;
      g.lineWidth = 0.08;
      g.strokeRect(e.x - w / 2, e.y - h / 2, w, h);
    }
    const mine = !!this.data?.h.includes(dr.you);
    for (const p of marksOf(def, 'prize')) if (dr.inView(p.x, p.y)) gem(g, p.x, p.y, 0.32, mine ? 0.35 : 1, look.detail);
    g.restore();
    if (!this.pieces.size) return;
    const list = this.poses(dr.renderTick);
    g.save();
    for (const p of list) if (dr.inView(p.x, p.y)) drawPiece(g, p.kind, p.x, p.y, p.a, look.detail);
    /* the Bolts: on a piece's own pins, and at each weld's point (on the newer piece) */
    for (const p of list) for (const [lx, ly] of p.pins) { const [x, y] = world(p, lx, ly); bolt(g, x, y, look.detail); }
    g.restore();
  }

  drawOver(g: CanvasRenderingContext2D, dr: ModeDraw) {
    const d = this.data;
    if (!d || dr.floor) return;
    const look = buildLook(DECO.low);
    /* a prize mark over each runner holding one */
    for (const id of d.h) {
      const b = dr.balls.find((x) => x.id === id);
      if (b) gem(g, b.x, b.y - (b.r ?? BALL_RADIUS) - 0.38, 0.2, 1, look.detail);
    }
    /* the cast under way: its outline, filling over the cast time */
    const c = this.cast;
    if (c) {
      const left = Math.max(0, c.end - dr.renderTick), f = 1 - Math.min(1, left / BUILD_PRESET.cast);
      outline(g, c.kind, c.x, c.y, c.a, BUILD_LOOK.ok, f, look.dash);
      for (const [px, py] of c.pins) bolt(g, px, py, look.detail);
    }
    if (!this.building()) {
      this.ghost = null;
      return;
    }
    /* mine: the reach round my ball, and the outline under the pointer, red where the room would refuse */
    const me = dr.balls.find((b) => b.id === dr.you);
    if (me) {
      g.save();
      g.strokeStyle = 'rgba(255,255,255,0.28)';
      g.lineWidth = 0.05;
      g.setLineDash(look.dash);
      g.beginPath();
      g.arc(me.x, me.y, BUILD_PRESET.range, 0, Math.PI * 2);
      g.stroke();
      g.restore();
    }
    const at = this.held ?? this.pointerTile(g) ?? this.atTile;
    if (!at) return;
    const a = ANGLE(this.deg);
    const w = this.checkWorld(dr.balls, this.pieces.size ? this.poses(dr.renderTick) : []);
    const pins = this.pins.map(([lx, ly]) => world({ x: at.x, y: at.y, a }, lx, ly));
    const ok = w ? buildCheck(w, this.kind, at.x, at.y, a, pins) : ({ ok: false, why: 'Wait a moment' } as const);
    const was = this.ghost?.ok;
    this.ghost = { x: at.x, y: at.y, ok };
    if (!was || was.ok !== ok.ok || (!was.ok && !ok.ok && was.why !== ok.why)) this.ver++;
    outline(g, this.kind, at.x, at.y, a, ok.ok ? BUILD_LOOK.ok : BUILD_LOOK.bad, 0.25, look.dash);
    for (const [px, py] of pins) bolt(g, px, py, look.detail);
    if (this.armed) { const pt = this.pointerTile(g); if (pt) bolt(g, pt.x, pt.y, look.detail, 0.6); }
  }
  /* the pointer in tiles: its place on the canvas through the drawing's own transform */
  private pointerTile(g: CanvasRenderingContext2D): { x: number; y: number } | null {
    if (!this.ptr || typeof g.getTransform !== 'function') return null;
    const r = g.canvas.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    const px = ((this.ptr.cx - r.left) * g.canvas.width) / r.width, py = ((this.ptr.cy - r.top) * g.canvas.height) / r.height;
    const t = g.getTransform().inverse();
    return { x: t.a * px + t.c * py + t.e, y: t.b * px + t.d * py + t.f };
  }
}

/* the pieces block (buildpieces.rs: u8 count, then 13-byte records: slot, u16 x and y in 64ths of a tile from
   (-16, -16), u16 angle in 65536ths of a turn, i16 vx and vy in 256ths of a tile/s, i16 spin in 1024ths of a rad/s) */
function decodePieces(b: Uint8Array): [number, { x: number; y: number; a: number; vx: number; vy: number; w: number }][] {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), out: [number, { x: number; y: number; a: number; vx: number; vy: number; w: number }][] = [];
  const n = b[0] ?? 0;
  for (let k = 0; k < n; k++) {
    const o = 1 + k * 13;
    if (o + 13 > b.length) break;
    let a = (v.getUint16(o + 5, true) / 65536) * Math.PI * 2;
    if (a >= Math.PI) a -= Math.PI * 2;
    out.push([b[o], { x: v.getUint16(o + 1, true) / 64 - 16, y: v.getUint16(o + 3, true) / 64 - 16, a, vx: v.getInt16(o + 7, true) / 256, vy: v.getInt16(o + 9, true) / 256, w: v.getInt16(o + 11, true) / 1024 }]);
  }
  return out;
}

function drawPiece(g: CanvasRenderingContext2D, kind: number, x: number, y: number, a: number, detail: boolean) {
  const k = BUILD_KINDS[kind] ?? BUILD_KINDS[0];
  const plank = kind < 2;
  g.save();
  g.translate(x, y);
  g.rotate(a);
  g.fillStyle = plank ? BUILD_LOOK.plank : BUILD_LOOK.crate;
  g.fillRect(-k.w / 2, -k.h / 2, k.w, k.h);
  if (detail) {
    g.strokeStyle = BUILD_LOOK.grain;
    g.lineWidth = 0.04;
    g.beginPath();
    if (plank) { g.moveTo(-k.w / 2 + 0.1, 0); g.lineTo(k.w / 2 - 0.1, 0); }
    else { g.moveTo(-k.w / 2, -k.h / 2); g.lineTo(k.w / 2, k.h / 2); g.moveTo(k.w / 2, -k.h / 2); g.lineTo(-k.w / 2, k.h / 2); }
    g.stroke();
    g.strokeStyle = BUILD_LOOK.edge;
    g.lineWidth = 0.06;
    g.strokeRect(-k.w / 2 + 0.03, -k.h / 2 + 0.03, k.w - 0.06, k.h - 0.06);
  }
  g.restore();
}
/* an outline: dashed, filled from the left by `f` (a cast's progress; the pointer's outline a light fill) */
function outline(g: CanvasRenderingContext2D, kind: number, x: number, y: number, a: number, color: string, f: number, dash: number[]) {
  const k = BUILD_KINDS[kind] ?? BUILD_KINDS[0];
  g.save();
  g.translate(x, y);
  g.rotate(a);
  g.globalAlpha = 0.3;
  g.fillStyle = color;
  g.fillRect(-k.w / 2, -k.h / 2, k.w * f, k.h);
  g.globalAlpha = 1;
  g.strokeStyle = color;
  g.lineWidth = 0.06;
  g.setLineDash(dash);
  g.strokeRect(-k.w / 2, -k.h / 2, k.w, k.h);
  g.restore();
}
/* the Bolt: a filled square in its colour with a light edge (the bar's icon is the same) */
function bolt(g: CanvasRenderingContext2D, x: number, y: number, detail: boolean, alpha = 1) {
  const s = 0.24;
  g.save();
  g.globalAlpha = alpha;
  g.fillStyle = BUILD_PINS.bolt.color;
  g.fillRect(x - s / 2, y - s / 2, s, s);
  g.strokeStyle = '#ffffff';
  g.lineWidth = detail ? 0.05 : 0.04;
  g.strokeRect(x - s / 2, y - s / 2, s, s);
  g.restore();
}
/* a prize: a gold diamond (a soft glow on Medium and High) */
function gem(g: CanvasRenderingContext2D, x: number, y: number, r: number, alpha: number, detail: boolean) {
  g.save();
  g.globalAlpha = alpha;
  if (detail) {
    g.fillStyle = 'rgba(245,197,66,0.22)';
    g.beginPath();
    g.arc(x, y, r * 1.7, 0, Math.PI * 2);
    g.fill();
  }
  g.fillStyle = BUILD_LOOK.prize;
  g.strokeStyle = '#6b4a00';
  g.lineWidth = 0.05;
  g.beginPath();
  g.moveTo(x, y - r);
  g.lineTo(x + r * 0.75, y);
  g.lineTo(x, y + r);
  g.lineTo(x - r * 0.75, y);
  g.closePath();
  g.fill();
  g.stroke();
  g.restore();
}

export const N_CLIENT: Record<string, (c: GameClient) => ClientMode> = {
  [BUILDER_ID]: (c) => new BuilderClient(c),
};
