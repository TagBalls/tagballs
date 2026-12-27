/* The floor pieces standing up in the 3D views (view3d.ts), over the 2D floor picture that stays as their base:
   bombs (a round bomb with a fuse whose spark pulses, gone while it respawns), boost pads (raised, a glowing top in
   their team's color, dim while recharging), gates, doors and button walls (walls when shut, sunk when open), buttons
   (raised, pressed down while held), portals (a glowing ring standing up), bumpers (a post with a pink ring and cap,
   lighting up as a ball touches it), Lives' extra lives (a heart floating over its spot), Mines and Sitter blocks, and 3D blasts for
   the big rings (bombs, Rolling Bombs, Freeze and Shock). Everything of one kind is one instanced mesh, set each frame.
   `ground(x, y, layer)` is the floor's height there (its layer, and terrain where a map has it). */
import * as THREE from 'three';
import { COLORS, currentPack, teamColor, type DrawInput, type FxAnchor } from '../render';
import { tpSheets } from '../tpPack';
import { PHYS, SITTER, TIMING, isBigBall } from '../../../shared/constants';
import { BF_ALIVE } from '../../../shared/protocol';
import { doorOpenAt, type ParsedMap } from '../../../shared/map';
import { WALL_H } from './world3d';
import { Items3D } from './items3d';
import { Cannons3D } from './cannons3d';
import { PORTAL_EXIT, PORTAL_OPEN, portalState } from '../portalShown';

type Ground = (x: number, y: number, layer: number) => number;
type F = ParsedMap['features'][number];

const M4 = new THREE.Matrix4();
const Q = new THREE.Quaternion();
const V3 = new THREE.Vector3();
const S3 = new THREE.Vector3();
const C = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);
const X_AXIS = new THREE.Vector3(1, 0, 0);
const C2 = new THREE.Color();
/* the bomb's cap and fuse lean a little */
const CAP_Q = new THREE.Quaternion().setFromAxisAngle(X_AXIS, -0.3).premultiply(new THREE.Quaternion().setFromAxisAngle(UP, 0.6));
const FUSE_Q = new THREE.Quaternion().setFromAxisAngle(X_AXIS, -0.45);

/* a bumper post's height */
const BUMPER_H = 0.3;

/* one instanced mesh, refilled each frame */
class Inst {
  mesh: THREE.InstancedMesh;
  n = 0;
  constructor(geo: THREE.BufferGeometry, mat: THREE.Material, cap: number, parent: THREE.Object3D, order = 0, colors = false) {
    this.mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, cap));
    this.mesh.count = 0;
    this.mesh.renderOrder = order;
    this.mesh.frustumCulled = false;
    if (colors) this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, cap) * 3), 3);
    parent.add(this.mesh);
  }
  begin() {
    this.n = 0;
  }
  add(x: number, y: number, z: number, sx: number, sy: number, sz: number, q: THREE.Quaternion | null = null, color?: THREE.Color) {
    if (this.n >= this.mesh.instanceMatrix.count) return;
    M4.compose(V3.set(x, y, z), q ?? Q.identity(), S3.set(sx, sy, sz));
    this.mesh.setMatrixAt(this.n, M4);
    if (color && this.mesh.instanceColor) this.mesh.setColorAt(this.n, color);
    this.n++;
  }
  end() {
    this.mesh.count = this.n;
    /* (none this frame: no draw call, nor one in the shadow pass) */
    this.mesh.visible = this.n > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
  dispose(parent: THREE.Object3D) {
    parent.remove(this.mesh);
    this.mesh.dispose();
  }
}

/* an: the ball a spawn or celebration's blast rides on, ox/oy its offset from it */
interface Blast { born: number; x: number; y: number; z: number; r: number; color: THREE.Color; ring: THREE.Mesh; ball: THREE.Mesh | null; an: FxAnchor | null; ox: number; oy: number }

export class Pieces3D {
  private group = new THREE.Group();
  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];
  private parts: Inst[] = [];
  private bombs: F[] = [];
  private boosts: F[] = [];
  private gates: F[] = [];
  private doors: F[] = [];
  private bwalls: F[] = [];
  private buttons: F[] = [];
  private portals: F[] = [];
  private bumpers: F[] = [];
  /* each bumper's last touch (performance.now), for its light (as 2D: render.ts bumped) */
  private bumped = new Map<number, number>();
  private I: Record<string, Inst> = {};
  private blasts: Blast[] = [];
  private blastGeo = { ring: new THREE.RingGeometry(0.86, 1, 64).rotateX(-Math.PI / 2), ball: new THREE.SphereGeometry(1, 24, 16) };
  private ground: Ground = () => 0;
  /* item pads (items3d.ts) */
  private items3d: Items3D;
  /* cannons, launchers and cannonballs (cannons3d.ts) */
  private cannons3d: Cannons3D;

  constructor(private parent: THREE.Object3D) {
    parent.add(this.group);
    this.items3d = new Items3D(this.group);
    this.cannons3d = new Cannons3D(this.group);
  }

  private mat<T extends THREE.Material>(m: T) {
    this.mats.push(m);
    return m;
  }
  private geo<T extends THREE.BufferGeometry>(g: T) {
    this.geos.push(g);
    return g;
  }
  private inst(name: string, geo: THREE.BufferGeometry, mat: THREE.Material, cap: number, order = 0, colors = false, shadow = false) {
    const i = new Inst(geo, mat, cap, this.group, order, colors);
    i.mesh.castShadow = shadow;
    this.parts.push(i);
    this.I[name] = i;
    return i;
  }

  clear() {
    for (const p of this.parts) p.dispose(this.group);
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    this.parts = [];
    this.geos = [];
    this.mats = [];
    this.I = {};
  }

  /* the map's pieces, once per map (and pack) */
  build(m: ParsedMap, ground: Ground) {
    this.clear();
    this.ground = ground;
    const of = (t: string) => m.features.filter((f) => f.type === t);
    this.bombs = of('bomb');
    this.boosts = of('boost');
    this.gates = of('gate');
    this.doors = of('door');
    this.bwalls = of('bwall');
    this.buttons = of('button');
    this.portals = of('portal');
    this.bumpers = of('bumper');
    this.bumped.clear();
    const phong = (o: THREE.MeshPhongMaterialParameters) => this.mat(new THREE.MeshPhongMaterial(o));
    const glow = (o: THREE.MeshBasicMaterialParameters = {}) => this.mat(new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, ...o }));
    const nb = this.bombs.length, nbo = this.boosts.length;
    if (nb) {
      this.inst('bomb', this.geo(new THREE.SphereGeometry(0.3, 20, 14)), phong({ color: '#26262e', shininess: 80, specular: 0x666666 }), nb, 0, false, true);
      this.inst('bombCap', this.geo(new THREE.CylinderGeometry(0.09, 0.11, 0.08, 12)), phong({ color: '#565866', shininess: 40 }), nb);
      this.inst('fuse', this.geo(new THREE.CylinderGeometry(0.018, 0.018, 0.16, 6)), phong({ color: '#c9b48a' }), nb);
      this.inst('spark', this.geo(new THREE.SphereGeometry(1, 10, 8)), glow({ color: '#ffb347' }), nb, 6);
      /* a used bomb: the same bomb, see-through, growing back to full size as it comes back (bomb-respawn) */
      this.inst('bombGhost', this.geo(new THREE.SphereGeometry(0.3, 16, 10)), this.mat(new THREE.MeshPhongMaterial({ color: '#ff7a59', transparent: true, opacity: 0.3, depthWrite: false, shininess: 30 })), nb, 2);
    }
    if (nbo) {
      this.inst('boostPad', this.geo(new THREE.CylinderGeometry(0.42, 0.47, 0.08, 28)), phong({ color: '#ffffff', shininess: 30 }), nbo, 0, true);
      this.inst('boostTop', this.geo(new THREE.CircleGeometry(0.33, 28).rotateX(-Math.PI / 2)), this.mat(new THREE.MeshBasicMaterial({ color: '#ffffff' })), nbo, 1, true);
      /* the chevron: two arrowheads glowing on the pad */
      const chev = new THREE.Shape();
      chev.moveTo(-0.16, -0.05);
      chev.lineTo(0, 0.11);
      chev.lineTo(0.16, -0.05);
      chev.lineTo(0.16, -0.12);
      chev.lineTo(0, 0.04);
      chev.lineTo(-0.16, -0.12);
      chev.closePath();
      const cg = new THREE.ShapeGeometry(chev).rotateX(-Math.PI / 2);
      this.inst('boostChev', this.geo(cg), glow({ color: '#ffffff', side: THREE.DoubleSide }), nbo * 2, 7, true);
      this.inst('boostGlow', this.geo(new THREE.RingGeometry(0.34, 0.5, 32).rotateX(-Math.PI / 2)), glow({ color: '#ffffff', opacity: 0.6 }), nbo, 5, true);
    }
    const walls = this.gates.length + this.doors.length + this.bwalls.length;
    if (walls) {
      this.inst('gate', this.geo(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0)), this.mat(new THREE.MeshPhongMaterial({ color: '#ffffff', transparent: true, opacity: 0.62, depthWrite: false, shininess: 90, specular: 0x888888, emissive: '#000000' })), this.gates.length, 4, true);
      this.inst('solid', this.geo(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0)), phong({ color: '#ffffff', shininess: 20 }), this.doors.length + this.bwalls.length, 0, true, true);
    }
    if (this.buttons.length) {
      this.inst('buttonBase', this.geo(new THREE.CylinderGeometry(0.3, 0.33, 0.05, 20)), phong({ color: '#4b5160' }), this.buttons.length);
      this.inst('buttonTop', this.geo(new THREE.CylinderGeometry(0.21, 0.23, 0.1, 20)), phong({ color: '#ffffff', shininess: 70 }), this.buttons.length, 0, true);
    }
    if (this.portals.length) {
      this.inst('portal', this.geo(new THREE.TorusGeometry(0.36, 0.06, 10, 36)), this.mat(new THREE.MeshPhongMaterial({ color: COLORS.portal, emissive: COLORS.portal, emissiveIntensity: 0.6, shininess: 60 })), this.portals.length, 0, true);
      this.inst('portalCore', this.geo(new THREE.CircleGeometry(0.33, 32)), glow({ color: COLORS.portal, opacity: 0.35, side: THREE.DoubleSide }), this.portals.length, 5, true);
      /* a shut portal's ring (resting, its exit resting, or an exit only): no glow of its own, its color from the instance */
      this.inst('portalOff', this.geo(new THREE.TorusGeometry(0.36, 0.06, 10, 36)), this.mat(new THREE.MeshPhongMaterial({ color: '#ffffff', shininess: 20 })), this.portals.length, 0, true);
      /* team portals (shared/teamPortalsLive.ts): the same ring and glow in each team's color */
      for (const tm of new Set(this.portals.map((f) => f.team).filter((tm) => tm))) {
        const n = this.portals.filter((f) => f.team === tm).length, col = teamColor(tm);
        this.inst(`portal${tm}`, this.geo(new THREE.TorusGeometry(0.36, 0.06, 10, 36)), this.mat(new THREE.MeshPhongMaterial({ color: col, emissive: col, emissiveIntensity: 0.6, shininess: 60 })), n, 0, true);
        this.inst(`portalCore${tm}`, this.geo(new THREE.CircleGeometry(0.33, 32)), glow({ color: col, opacity: 0.35, side: THREE.DoubleSide }), n, 5, true);
      }
    }
    if (this.bumpers.length) {
      const r = PHYS.bumperRadius, nbu = this.bumpers.length;
      this.inst('bumperPost', this.geo(new THREE.CylinderGeometry(r, r * 1.04, BUMPER_H, 24).translate(0, BUMPER_H / 2, 0)), phong({ color: '#2a1030', shininess: 50, specular: 0x444444 }), nbu, 0, false, true);
      this.inst('bumperRing', this.geo(new THREE.TorusGeometry(r - 0.05, 0.035, 8, 28).rotateX(-Math.PI / 2)), phong({ color: '#ffffff', shininess: 80 }), nbu, 0, true);
      this.inst('bumperCap', this.geo(new THREE.SphereGeometry(r * 0.5, 18, 8, 0, Math.PI * 2, 0, Math.PI / 2)), phong({ color: '#ffffff', shininess: 90, specular: 0x666666 }), nbu, 0, true);
    }
    /* Lives' extra lives: a heart, its outline as 2D draws it (render.ts drawLifeOrb) */
    const heart = new THREE.Shape();
    heart.moveTo(0, -0.85);
    heart.bezierCurveTo(-1.1, -0.05, -1.05, 0.95, -0.5, 0.95);
    heart.bezierCurveTo(-0.2, 0.95, 0, 0.7, 0, 0.5);
    heart.bezierCurveTo(0, 0.7, 0.2, 0.95, 0.5, 0.95);
    heart.bezierCurveTo(1.05, 0.95, 1.1, -0.05, 0, -0.85);
    const hg = new THREE.ExtrudeGeometry(heart, { depth: 0.34, bevelEnabled: true, bevelThickness: 0.12, bevelSize: 0.1, bevelSegments: 2, curveSegments: 10 }).translate(0, 0, -0.17).scale(0.3, 0.3, 0.3);
    this.inst('heart', this.geo(hg), phong({ color: '#ff5d8a', emissive: '#ff5d8a', emissiveIntensity: 0.25, shininess: 80, specular: 0x666666 }), 16, 0, false, true);
    /* placed in play: Mines and Sitter blocks (up to a few dozen at once) */
    this.inst('mine', this.geo(new THREE.SphereGeometry(0.22, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2)), phong({ color: '#ffffff', shininess: 60 }), 48, 0, true);
    this.inst('mineLight', this.geo(new THREE.SphereGeometry(0.06, 8, 6)), glow({ color: '#ffffff' }), 48, 6, true);
    this.inst('sitter', this.geo(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0)), this.mat(new THREE.MeshPhongMaterial({ color: '#ffffff', transparent: true, opacity: 0.85, shininess: 40 })), 48, 3, true);
    this.cannons3d.build(m, ground);
  }

  /* each frame; `shown` the layers drawn, quiet = Fewer effects (nothing pulses or spins) */
  update(d: DrawInput, m: ParsedMap, shown: readonly number[], quiet: boolean, t: number, fx: number, fy: number, overhead = false) {
    const I = this.I, g = this.ground;
    /* (on a huge map only the pieces within NEAR tiles of the camera's focus) */
    const NEAR = 48;
    const vis = (f: { layer?: number; cx: number; cy: number }) => shown.includes(f.layer ?? 0) && Math.abs(f.cx - fx) < NEAR && Math.abs(f.cy - fy) < NEAR;
    const st = (f: F) => d.feats[f.i] ?? { s: 1, u: 0 };
    for (const p of this.parts) p.begin();
    /* With a classic texture pack's sheets on, its bombs, boost pads and portals are the pack's own art on the floor
       picture, as the classic game draws them (render.ts, tpPack.ts): no raised piece over it */
    const tp = !!tpSheets(currentPack());
    const bombBack = (d.timing ?? TIMING).bombCooldown;
    for (const f of this.bombs) {
      if (tp || !vis(f)) continue;
      const s = st(f), y = g(f.cx, f.cy, f.layer ?? 0);
      if (!s.s) {
        /* (no ready tick: it doesn't come back, nothing to show) */
        if (!s.u) continue;
        const k = Math.max(0, Math.min(1, 1 - (s.u - d.renderTick) / bombBack)), sc = 0.45 + 0.55 * k;
        I.bombGhost.add(f.cx, y + 0.3 * sc, f.cy, sc, sc, sc);
        continue;
      }
      I.bomb.add(f.cx, y + 0.3, f.cy, 1, 1, 1);
      I.bombCap.add(f.cx + 0.08, y + 0.57, f.cy - 0.06, 1, 1, 1, CAP_Q);
      I.fuse.add(f.cx + 0.11, y + 0.66, f.cy - 0.09, 1, 1, 1, FUSE_Q);
      const p = quiet ? 0.7 : 0.6 + 0.4 * Math.abs(Math.sin(t * 7 + f.cx));
      I.spark.add(f.cx + 0.13, y + 0.75, f.cy - 0.12, 0.06 * p + 0.03, 0.06 * p + 0.03, 0.06 * p + 0.03);
    }
    /* boosts: team color (yellow when anyone's), dim while recharging, the chevrons and glow ring pulsing */
    for (const f of this.boosts) {
      if (tp || !vis(f)) continue;
      const on = !!st(f).s, y = g(f.cx, f.cy, f.layer ?? 0);
      const base = f.team ? teamColor(f.team) : COLORS.boost;
      C2.set(base);
      I.boostPad.add(f.cx, y + 0.04, f.cy, 1, 1, 1, null, C.set(COLORS.wall).lerp(C2, 0.35));
      I.boostTop.add(f.cx, y + 0.081, f.cy, 1, 1, 1, null, C.set(base).multiplyScalar(on ? 0.85 : 0.3));
      if (!on) continue;
      const k = quiet ? 0.8 : 0.6 + 0.4 * Math.sin(t * 5 + f.cx * 1.7);
      const lift = quiet ? 0 : ((t * 1.4 + f.cx * 0.3) % 1) * 0.12;
      C.set('#ffffff').lerp(C2, 0.25).multiplyScalar(k);
      I.boostChev.add(f.cx, y + 0.09 + lift, f.cy - 0.05, 1, 1, 1, null, C);
      I.boostChev.add(f.cx, y + 0.09 + lift * 0.5, f.cy + 0.11, 1, 1, 1, null, C);
      I.boostGlow.add(f.cx, y + 0.02, f.cy, 1 + 0.1 * k, 1, 1 + 0.1 * k, null, C.set(base).multiplyScalar(0.5 * k));
    }
    /* gates: an energy wall in the gate's color while it blocks anyone, sunk into the floor when open */
    for (const f of this.gates) {
      if (!vis(f)) continue;
      const s = st(f).s, y = g(f.cx, f.cy, f.layer ?? 0);
      const h = s ? WALL_H * 0.92 : 0.04;
      const col = s === 1 ? COLORS.gate : s === 2 ? COLORS.red : s === 3 ? COLORS.blue : '#9aa3b5';
      I.gate.add(f.x + 0.5, y, f.y + 0.5, 0.98, h, 0.98, null, C.set(col).multiplyScalar(s ? 1 : 0.5));
    }
    /* doors (timed) and button walls: solid walls when shut, down in the floor when open */
    const tick = Math.floor(d.renderTick);
    for (const f of this.doors) {
      if (!vis(f)) continue;
      const shut = !doorOpenAt(tick, f.phase ?? 0), y = g(f.cx, f.cy, f.layer ?? 0);
      I.solid.add(f.x + 0.5, y, f.y + 0.5, 0.98, shut ? WALL_H * 0.95 : 0.03, 0.98, null, C.set(COLORS.wallTop || COLORS.wall).lerp(C2.set('#e0a340'), 0.25));
    }
    for (const f of this.bwalls) {
      if (!vis(f)) continue;
      const shut = (d.feats[f.i]?.s ?? (f.shutFirst ? 1 : 0)) !== 0, y = g(f.cx, f.cy, f.layer ?? 0);
      I.solid.add(f.x + 0.5, y, f.y + 0.5, 0.98, shut ? WALL_H * 0.95 : 0.03, 0.98, null, C.set(COLORS.wall).lerp(C2.set(COLORS.gate), 0.3));
    }
    /* buttons: raised, pressed down while held */
    for (const f of this.buttons) {
      if (!vis(f)) continue;
      const down = !!st(f).s, y = g(f.cx, f.cy, f.layer ?? 0);
      I.buttonBase.add(f.cx, y + 0.025, f.cy, 1, 1, 1);
      I.buttonTop.add(f.cx, y + (down ? 0.04 : 0.1), f.cy, 1, down ? 0.4 : 1, 1, null, C.set(down ? COLORS.gate : '#e8ecf3'));
    }
    for (const f of this.portals) {
      if (tp || !vis(f)) continue;
      const ps = portalState(f, d.feats), on = ps === PORTAL_OPEN, y = g(f.cx, f.cy, f.layer ?? 0);
      if (overhead) Q.setFromAxisAngle(X_AXIS, -Math.PI / 2);
      else Q.setFromAxisAngle(UP, quiet ? 0 : on ? t * 0.8 + f.cx : f.cx);
      const h = overhead ? 0.18 : 0.44;
      const col = f.team ? teamColor(f.team) : COLORS.portal, sfx = f.team ? f.team : '';
      if (on) I[`portal${sfx}`].add(f.cx, y + h, f.cy, 1, 1, 1, Q, C.set(col));
      else I.portalOff.add(f.cx, y + h, f.cy, 1, 1, 1, Q, C.set(col).lerp(C2.set('#70747e'), 0.65).multiplyScalar(ps === PORTAL_EXIT ? 0.5 : 0.35));
      const ck = on ? 1 : 0.35;
      I[`portalCore${sfx}`].add(f.cx, y + h, f.cy, ck, ck, 1, Q, on ? C.set(col).multiplyScalar(0.6) : C.set(col).multiplyScalar(0.06));
    }
    /* bumpers: the ring and cap light up for a moment when a ball touches it (brighter ring for a stronger kick) */
    const now = performance.now();
    for (const f of this.bumpers) {
      if (!vis(f)) continue;
      for (const b of d.balls) {
        if (!(b.flags & BF_ALIVE) || b.z > 0 || isBigBall(b.id)) continue;
        if ((b.x - f.cx) ** 2 + (b.y - f.cy) ** 2 < (PHYS.ballRadius + PHYS.bumperRadius + 0.08) ** 2) this.bumped.set(f.i, now);
      }
      const hit = this.bumped.get(f.i), flash = hit === undefined ? 0 : Math.max(0, 1 - (now - hit) / 320), k = f.kick ?? 1;
      const y = g(f.cx, f.cy, f.layer ?? 0);
      I.bumperPost.add(f.cx, y, f.cy, 1, 1, 1);
      C.set(k > 1 ? '#ff2f8a' : k < 1 ? '#d9659c' : '#ff4fa3').lerp(C2.set('#ffe1f0'), flash);
      I.bumperRing.add(f.cx, y + BUMPER_H, f.cy, 1, 1, 1, null, C);
      I.bumperCap.add(f.cx, y + BUMPER_H, f.cy, 1, 0.8, 1, null, C.set('#c23a7d').lerp(C2.set('#ff9ccc'), flash));
    }
    /* extra lives: a heart over its spot, turning slowly (lying face up, seen from straight above) */
    if (overhead) Q.setFromAxisAngle(X_AXIS, -Math.PI / 2);
    else Q.setFromAxisAngle(UP, quiet ? 0 : t * 1.2);
    for (const h of d.lifeOrbs ?? []) {
      if (Math.abs(h.x - fx) > NEAR || Math.abs(h.y - fy) > NEAR) continue;
      I.heart.add(h.x, g(h.x, h.y, 0) + (overhead ? 0.3 : 0.55), h.y, 1, 1, 1, Q);
    }
    /* Mines: a low dome in the layer's team color, its light blinking once armed */
    for (const mn of d.mines ?? []) {
      if (!shown.includes(mn.l ?? 0)) continue;
      const y = g(mn.x, mn.y, mn.l ?? 0), armed = d.renderTick >= mn.arm;
      I.mine.add(mn.x, y, mn.y, 1, 0.7, 1, null, C.set(teamColor(mn.team)).lerp(C2.set('#202028'), 0.35));
      const blink = armed ? (quiet || Math.sin(t * 9) > 0 ? 1 : 0.25) : 0.3;
      I.mineLight.add(mn.x, y + 0.16, mn.y, 1, 1, 1, null, C.set(armed ? '#ff4d4d' : '#9aa3b5').multiplyScalar(blink));
    }
    /* Sitter blocks: a team-colored block, sinking as its time runs out */
    for (const sb of d.sitters ?? []) {
      if (sb.die <= d.renderTick || !shown.includes(sb.l ?? 0)) continue;
      const left = Math.max(0, Math.min(1, (sb.die - d.renderTick) / SITTER.life)), y = g(sb.x, sb.y, sb.l ?? 0);
      I.sitter.add(sb.x, y, sb.y, SITTER.half * 2, WALL_H * (0.35 + 0.65 * left), SITTER.half * 2, null, C.set(teamColor(sb.team)));
    }
    for (const p of this.parts) p.end();
    /* item pads (items3d.ts) */
    this.items3d.update(d, g, shown, quiet, t);
    this.cannons3d.update(d, m, shown, quiet, t, (x, y) => Math.abs(x - fx) < NEAR && Math.abs(y - fy) < NEAR);
    this.stepBlasts(quiet);
  }

  /* A 3D blast for a big ring (Renderer.ring): a fireball and a shockwave over the floor; `fire` false: the shockwave
     only, as 2D draws a ring without an explosion (Boostball's goal blast: its ring and burst) */
  blast(x: number, y: number, r: number, color: string, layer: number, quiet: boolean, an: FxAnchor | null = null, fire = true) {
    if (quiet || r < 2.5) return;
    const z = this.ground(x, y, layer);
    const c = new THREE.Color(color);
    const ring = new THREE.Mesh(this.blastGeo.ring, new THREE.MeshBasicMaterial({ color: c, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    const ball = fire ? new THREE.Mesh(this.blastGeo.ball, new THREE.MeshBasicMaterial({ color: c.clone().lerp(new THREE.Color('#ffffff'), 0.35), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })) : null;
    ring.renderOrder = 8;
    this.group.add(ring);
    if (ball) {
      ball.renderOrder = 8;
      this.group.add(ball);
    }
    /* (the shockwave out to the ring's real reach, as 2D draws it: a Freeze's, a Shock's, Boostball's goal blast) */
    this.blasts.push({ born: performance.now(), x, y, z, r, color: c, ring, ball, an, ox: an ? x - an.x : 0, oy: an ? y - an.y : 0 });
    /* (a crowded moment: the oldest go first) */
    while (this.blasts.length > 12) this.dropBlast(this.blasts.shift()!);
  }
  private dropBlast(b: Blast) {
    this.group.remove(b.ring);
    if (b.ball) this.group.remove(b.ball);
    (b.ring.material as THREE.Material).dispose();
    if (b.ball) (b.ball.material as THREE.Material).dispose();
  }
  private stepBlasts(quiet: boolean) {
    const now = performance.now();
    this.blasts = this.blasts.filter((b) => {
      const k = (now - b.born) / 520;
      if (k >= 1 || quiet) {
        this.dropBlast(b);
        return false;
      }
      /* (riding on a ball: where it was last drawn, Renderer.followFx) */
      if (b.an) { b.x = b.an.x + b.ox; b.y = b.an.y + b.oy; }
      const e = 1 - (1 - k) ** 3;
      const rr = Math.max(0.3, b.r * e);
      b.ring.position.set(b.x, b.z + 0.05, b.y);
      b.ring.scale.set(rr, 1, rr);
      (b.ring.material as THREE.MeshBasicMaterial).opacity = 0.85 * (1 - k);
      const fb = 0.5 + 1.1 * Math.min(1, k * 3);
      if (b.ball) {
        b.ball.position.set(b.x, b.z + 0.4 + k * 0.6, b.y);
        b.ball.scale.setScalar(fb);
        (b.ball.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.75 * (1 - k * 1.6));
      }
      return true;
    });
  }

  dispose() {
    for (const b of this.blasts) this.dropBlast(b);
    this.blasts = [];
    this.clear();
    this.blastGeo.ring.dispose();
    this.blastGeo.ball.dispose();
    this.items3d.dispose();
    this.cannons3d.dispose();
    this.parent.remove(this.group);
  }
}
