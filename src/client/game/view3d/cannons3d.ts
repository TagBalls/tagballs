/* Cannons standing up in the 3D views (pieces3d.ts calls this each frame), in the same design as the 2D art
   (cannonArt.ts): the cannon piece (`V` and free cannons) is a domed turret on a base plate with a cast barrel turning
   on it; the ball inside sits under the dome, its team's color on the barrel's bands and lip, the bore glowing as it
   charges and the ball in the mouth. The cannonball launcher is a field gun on a wooden carriage with two wheels, a
   cannonball in its mouth while loaded and a fuse that fizzes before a timed shot. A shot kicks the barrel back, the
   muzzle flashes and smoke puffs out (none with Fewer effects). Cannonballs in flight are iron spheres. The 2D floor
   picture under them keeps only their shadows, the aim guide and the charge gauge (render.ts floor pass).
   A handful of meshes per cannon (maps have a few), all geometry and materials shared and built once per map. */
import * as THREE from 'three';
import { teamColor, type DrawInput } from '../render';
import { PIECE, aimVec, piecesOf } from '../../../shared/simData/pieces';
import { keptAim } from '../pieceArt';
import { CT, contraptionsOf, type Contraption } from '../../../shared/simData/contraptions';
import type { ParsedMap } from '../../../shared/map';
import { launcherScale, launcherState } from '../contraptionArt';

type Ground = (x: number, y: number, layer: number) => number;

const STEEL = '#7d89a6', IRON = '#2b303b', WOOD = '#9a6a3c', WOOD_LO = '#6e4626';
const RECOIL = 0.32, FLASH = 0.09, SMOKE = 0.7, KICK = 0.36, RELOAD = 0.45;
/* a lathe profile [radius, x] along the barrel, turned to lie along +x */
function barrelGeo(pts: [number, number][]) {
  const g = new THREE.LatheGeometry(pts.map(([r, x]) => new THREE.Vector2(r, x)), 22);
  g.rotateZ(-Math.PI / 2);
  return g;
}
/* the cannon piece's barrel (cannonArt PIECE_BARREL) and the launcher's (LAUNCH_BARREL), knob to bore */
const PIECE_PROFILE: [number, number][] = [[0, -0.27], [0.08, -0.26], [0.11, -0.2], [0.06, -0.13], [0.25, -0.08], [0.28, -0.02], [0.28, 0.12], [0.25, 0.14], [0.235, 0.74], [0.205, 0.8], [0.2, 1.07], [0.29, 1.15], [0.29, 1.27], [0.17, 1.27], [0.15, 1.05], [0, 1.05]];
const LAUNCH_PROFILE: [number, number][] = [[0, -0.72], [0.09, -0.71], [0.13, -0.64], [0.08, -0.56], [0.46, -0.52], [0.51, -0.44], [0.51, -0.36], [0.48, -0.34], [0.44, 0.78], [0.42, 0.8], [0.53, 0.86], [0.53, 1.0], [0.38, 1.0], [0.34, 0.7], [0, 0.7]];

interface PieceGun { n: number; x: number; y: number; l: number; aim0: number; root: THREE.Group; turn: THREE.Group; slide: THREE.Group; tint: THREE.MeshPhongMaterial; glow: THREE.MeshBasicMaterial; ball: THREE.Mesh; ballMat: THREE.MeshPhongMaterial }
interface LaunchGun { c: Contraption; i: number; l: number; S: number; root: THREE.Group; carriage: THREE.Group; turn: THREE.Group; slide: THREE.Group; ball: THREE.Mesh; spark: THREE.Sprite; glow: THREE.MeshBasicMaterial }
/* (h: the muzzle's height, absolute) */
interface Shot { x: number; y: number; h: number; ang: number; at: number; k: number; S: number }
const M4 = new THREE.Matrix4(), Q0 = new THREE.Quaternion(), V0 = new THREE.Vector3(), V1 = new THREE.Vector3();

/* soft round textures for the flash, the fuse spark and the smoke (made once) */
function puffTexture(inner: string, mid: string) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, inner);
  gr.addColorStop(0.5, mid);
  gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class Cannons3D {
  private group = new THREE.Group();
  private geos: THREE.BufferGeometry[] = [];
  private mats: THREE.Material[] = [];
  private texs: THREE.Texture[] = [];
  private pieces: PieceGun[] = [];
  private guns: LaunchGun[] = [];
  private balls: THREE.InstancedMesh | null = null;
  private flashes: THREE.Sprite[] = [];
  private smoke: THREE.Sprite[] = [];
  /* each piece cannon's occupant last frame, and each cannon's last shot (3D's own: the floor pass keeps 2D's) */
  private seen = new Map<number, { aim: number; chg: number }>();
  private shots = new Map<string, Shot>();
  private ground: Ground = () => 0;

  constructor(private parent: THREE.Object3D) {
    parent.add(this.group);
  }
  private mat<T extends THREE.Material>(m: T) {
    this.mats.push(m);
    return m;
  }
  private geo<T extends THREE.BufferGeometry>(g: T) {
    this.geos.push(g);
    return g;
  }
  private mesh(geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D, x = 0, y = 0, z = 0, shadow = true) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = shadow;
    parent.add(m);
    return m;
  }

  clear() {
    this.group.clear();
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    for (const t of this.texs) t.dispose();
    this.geos = [];
    this.mats = [];
    this.texs = [];
    this.pieces = [];
    this.guns = [];
    this.balls = null;
    this.flashes = [];
    this.smoke = [];
    this.seen.clear();
    this.shots.clear();
  }

  /* the map's cannons, once per map */
  build(m: ParsedMap, ground: Ground) {
    this.clear();
    this.ground = ground;
    const root = m.layers?.[0] ?? m;
    const cannons = piecesOf(root)?.cannons ?? [];
    const launchers = contraptionsOf(m).map((c, i) => ({ c, i })).filter((q) => CT[q.c.kind].fam === 'launch');
    if (!cannons.length && !launchers.length) return;
    const phong = (o: THREE.MeshPhongMaterialParameters) => this.mat(new THREE.MeshPhongMaterial(o));
    const steel = phong({ color: STEEL, shininess: 90, specular: 0x9aa4bb });
    const turretMat = phong({ color: '#59647f', shininess: 60, specular: 0x6a7388, side: THREE.DoubleSide });
    const wellMat = phong({ color: '#141824', shininess: 10, side: THREE.DoubleSide });
    const rimMat = phong({ color: '#9aa6c0', shininess: 80, specular: 0x8890a0, side: THREE.DoubleSide });
    const dark = phong({ color: '#1f2433', shininess: 40, specular: 0x333844 });
    const iron = phong({ color: IRON, shininess: 70, specular: 0x777c88 });
    const wood = phong({ color: WOOD, shininess: 12 });
    const woodLo = phong({ color: WOOD_LO, shininess: 8 });
    const bore = this.mat(new THREE.MeshBasicMaterial({ color: '#05070b' }));
    const glowTex = puffTexture('rgba(255,255,255,1)', 'rgba(255,255,255,0.45)');
    const flashTex = puffTexture('rgba(255,252,230,1)', 'rgba(255,170,60,0.75)');
    const smokeTex = puffTexture('rgba(245,246,250,0.95)', 'rgba(190,195,205,0.6)');
    this.texs.push(glowTex, flashTex, smokeTex);
    /* a disc across the barrel's axis, facing out of the muzzle */
    const discGeo = this.geo(new THREE.CircleGeometry(1, 20).rotateY(Math.PI / 2));
    const ringGeo = (r: number, t: number) => this.geo(new THREE.TorusGeometry(r, t, 8, 24).rotateY(Math.PI / 2));
    const sphere = this.geo(new THREE.SphereGeometry(1, 18, 12));
    if (cannons.length) {
      const pBarrel = this.geo(barrelGeo(PIECE_PROFILE));
      const plate = this.geo(new THREE.CylinderGeometry(0.62, 0.66, 0.1, 28).translate(0, 0.05, 0));
      /* the turret: a thick steel ring the ball sits down in (its top shows, in its color), a dark well when empty */
      const housing = this.geo(new THREE.CylinderGeometry(0.56, 0.6, 0.5, 28, 1, true).translate(0, 0.1 + 0.25, 0));
      const lip = this.geo(new THREE.RingGeometry(0.4, 0.56, 28).rotateX(-Math.PI / 2).translate(0, 0.6, 0));
      const well = this.geo(new THREE.CylinderGeometry(0.4, 0.4, 0.5, 24, 1, true).translate(0, 0.35, 0));
      const floorDisc = this.geo(new THREE.CircleGeometry(0.4, 24).rotateX(-Math.PI / 2).translate(0, 0.2, 0));
      const rivet = this.geo(new THREE.SphereGeometry(0.035, 6, 4));
      const bandGeo = ringGeo(0.245, 0.032), lipGeo = ringGeo(0.27, 0.035);
      for (const c of cannons) {
        const r = new THREE.Group();
        this.mesh(plate, dark, r, 0, 0, 0, false);
        this.mesh(housing, turretMat, r);
        this.mesh(lip, rimMat, r, 0, 0, 0, false);
        this.mesh(well, wellMat, r, 0, 0, 0, false);
        this.mesh(floorDisc, wellMat, r, 0, 0, 0, false);
        for (let k = 0; k < 8; k++) {
          const a = (k / 8) * Math.PI * 2 + Math.PI / 8;
          this.mesh(rivet, rimMat, r, Math.cos(a) * 0.585, 0.48, Math.sin(a) * 0.585, false);
        }
        const turn = new THREE.Group();
        turn.position.y = 0.4;
        r.add(turn);
        const slide = new THREE.Group();
        turn.add(slide);
        this.mesh(pBarrel, steel, slide);
        const tint = phong({ color: '#5d6884', shininess: 60 });
        for (const x of [0.12, 0.39, 0.77]) this.mesh(bandGeo, tint, slide, x, 0, 0, false);
        this.mesh(lipGeo, tint, slide, 1.23, 0, 0, false);
        const bd = this.mesh(discGeo, bore, slide, 1.272, 0, 0, false);
        bd.scale.setScalar(0.17);
        const glow = this.mat(new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 }));
        const gd = this.mesh(discGeo, glow, slide, 1.3, 0, 0, false);
        gd.scale.setScalar(0.42);
        const ballMat = phong({ color: '#ffffff', shininess: 80 });
        const ball = this.mesh(sphere, ballMat, slide, 1.16, 0, 0, false);
        ball.scale.setScalar(0.16);
        this.group.add(r);
        this.pieces.push({ n: c.n, x: c.cx, y: c.cy, l: c.fl ?? 0, aim0: c.aim0, root: r, turn, slide, tint, glow, ball, ballMat });
      }
    }
    if (launchers.length) {
      const lBarrel = this.geo(barrelGeo(LAUNCH_PROFILE));
      const lBand = ringGeo(0.475, 0.04);
      const cheek = this.geo(new THREE.BoxGeometry(0.92, 0.42, 0.14));
      const wheel = this.geo(new THREE.CylinderGeometry(0.34, 0.34, 0.1, 22).rotateX(Math.PI / 2));
      const tire = this.geo(new THREE.TorusGeometry(0.34, 0.045, 8, 26));
      const hub = this.geo(new THREE.CylinderGeometry(0.08, 0.08, 0.16, 12).rotateX(Math.PI / 2));
      const axle = this.geo(new THREE.CylinderGeometry(0.06, 0.06, 1.5, 10).rotateX(Math.PI / 2));
      const trail = this.geo(new THREE.BoxGeometry(0.85, 0.12, 0.38));
      const spoke = this.geo(new THREE.BoxGeometry(0.56, 0.04, 0.04));
      const trunnion = this.geo(new THREE.CylinderGeometry(0.09, 0.09, 1.16, 12).rotateX(Math.PI / 2));
      for (const { c, i } of launchers) {
        const S = launcherScale(c);
        const r = new THREE.Group();
        r.scale.setScalar(S);
        r.rotation.y = -(c.angle * Math.PI) / 180;
        const carriage = new THREE.Group();
        r.add(carriage);
        for (const s of [-1, 1]) {
          const ch = this.mesh(cheek, wood, carriage, -0.02, 0.5, s * 0.5);
          ch.rotation.z = 0.12;
          this.mesh(wheel, woodLo, carriage, 0.02, 0.34, s * 0.72);
          this.mesh(tire, iron, carriage, 0.02, 0.34, s * 0.72);
          this.mesh(hub, iron, carriage, 0.02, 0.34, s * 0.78, false);
          for (let k = 0; k < 3; k++) {
            const sp = this.mesh(spoke, wood, carriage, 0.02, 0.34, s * 0.72, false);
            sp.rotation.z = (k * Math.PI) / 3;
          }
        }
        this.mesh(axle, iron, carriage, 0.02, 0.34, 0, false);
        const tr = this.mesh(trail, wood, carriage, -0.62, 0.2, 0);
        tr.rotation.z = 0.32;
        const turn = new THREE.Group();
        turn.position.set(0, 0.72, 0);
        r.add(turn);
        const slide = new THREE.Group();
        turn.add(slide);
        this.mesh(lBarrel, iron, slide);
        for (const x of [-0.4, -0.18, 0.34]) this.mesh(lBand, dark, slide, x, 0, 0, false);
        this.mesh(trunnion, dark, slide, 0, 0, 0, false);
        const bd = this.mesh(discGeo, bore, slide, 1.003, 0, 0, false);
        bd.scale.setScalar(0.37);
        const glow = this.mat(new THREE.MeshBasicMaterial({ map: glowTex, color: '#ffb347', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 }));
        const gd = this.mesh(discGeo, glow, slide, 1.03, 0, 0, false);
        gd.scale.setScalar(0.5);
        const ball = this.mesh(sphere, iron, slide, 0.86, 0, 0, false);
        ball.scale.setScalar(0.34);
        const spark = new THREE.Sprite(this.mat(new THREE.SpriteMaterial({ map: flashTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })));
        spark.position.set(-0.36, 0.5, 0);
        spark.visible = false;
        slide.add(spark);
        this.group.add(r);
        this.guns.push({ c, i, l: c.layer ?? 0, S, root: r, carriage, turn, slide, ball, spark, glow });
      }
      this.balls = new THREE.InstancedMesh(sphere, iron, Math.max(1, launchers.length * 3));
      this.balls.count = 0;
      this.balls.castShadow = true;
      this.balls.frustumCulled = false;
      this.group.add(this.balls);
    }
    /* flashes and smoke puffs, pooled */
    for (let k = 0; k < 6; k++) {
      const s = new THREE.Sprite(this.mat(new THREE.SpriteMaterial({ map: flashTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })));
      s.visible = false;
      s.renderOrder = 8;
      this.group.add(s);
      this.flashes.push(s);
    }
    for (let k = 0; k < 36; k++) {
      const s = new THREE.Sprite(this.mat(new THREE.SpriteMaterial({ map: smokeTex, transparent: true, depthWrite: false })));
      s.visible = false;
      s.renderOrder = 7;
      this.group.add(s);
      this.smoke.push(s);
    }
  }

  /* each frame: shown, the layers drawn; quiet, Fewer effects; t, d.now in s (the 2D art's clock) */
  update(d: DrawInput, m: ParsedMap, shown: readonly number[], quiet: boolean, t: number, near: (x: number, y: number) => boolean) {
    if (!this.pieces.length && !this.guns.length) return;
    const g = this.ground;
    const TAU = Math.PI * 2;
    /* the cannon pieces */
    const inside = new Map<number, (typeof d.balls)[number]>();
    for (const b of d.balls) if (b.cannon) inside.set(b.cannon.n, b);
    for (const p of this.pieces) {
      const b = inside.get(p.n), was = this.seen.get(p.n);
      if (was && !b) {
        const [ux, uy] = aimVec(was.aim);
        this.shots.set(`p${p.n}`, { x: p.x + ux * 1.3, y: p.y + uy * 1.3, h: g(p.x, p.y, p.l) + 0.4, ang: Math.atan2(uy, ux), at: t, k: Math.min(1, was.chg / PIECE.cannonCharge), S: 1 });
      }
      if (b?.cannon) this.seen.set(p.n, { aim: b.cannon.aim, chg: b.cannon.chg });
      else this.seen.delete(p.n);
      const on = shown.includes(p.l) && near(p.x, p.y);
      p.root.visible = on;
      if (!on) continue;
      p.root.position.set(p.x, g(p.x, p.y, p.l), p.y);
      const sh = this.shots.get(`p${p.n}`), age = sh ? t - sh.at : 9;
      const aim = b?.cannon ? b.cannon.aim : sh && age >= 0 && age < 0.8 ? Math.round((sh.ang / TAU) * PIECE.aimSteps) : keptAim(p.n, p.aim0);
      p.turn.rotation.y = -(aim / PIECE.aimSteps) * TAU;
      const k = b?.cannon ? Math.max(0, Math.min(1, b.cannon.chg / PIECE.cannonCharge)) : 0;
      const kick = !quiet && sh && age >= 0 && age < RECOIL ? 0.24 * (0.5 + 0.5 * sh.k) * (1 - age / RECOIL) ** 2 : 0;
      const strain = k >= 1 && !quiet ? Math.sin(t * 90) * 0.025 : 0;
      p.slide.position.x = strain - kick;
      if (b) {
        const col = teamColor(d.players.get(b.id)?.team ?? 0);
        p.tint.color.set(col);
        p.ballMat.color.set(col);
        p.ball.visible = true;
        p.glow.color.set(k >= 1 ? '#ffffff' : col);
        p.glow.opacity = k > 0 ? (quiet ? 0.5 * k : (0.3 + 0.7 * k) * (k >= 1 ? 0.85 + 0.15 * Math.sin(t * 30) : 1)) : 0;
      } else {
        p.tint.color.set('#5d6884');
        p.ball.visible = false;
        p.glow.opacity = 0;
      }
    }
    /* the launchers */
    const poses = d.ct;
    let nb = 0;
    const live = !!poses;
    const list = contraptionsOf(m);
    for (const q of this.guns) {
      const pose = poses?.[q.i] ?? { x: q.c.x, y: q.c.y, a: q.c.angle, shots: [] };
      const l = pose.l ?? q.l;
      const on = shown.includes(l) && near(q.c.x, q.c.y) && list[q.i] === q.c;
      q.root.visible = on;
      const r = q.c.body?.k === 'disc' ? q.c.body.r : 0.45;
      /* its cannonballs in flight */
      if (this.balls && shown.includes(l)) for (const [x, y] of pose.shots ?? []) {
        if (x !== x || !near(x, y)) continue;
        M4.compose(V0.set(x, g(x, y, l) + r, y), Q0, V1.set(r, r, r));
        this.balls.setMatrixAt(nb++, M4);
      }
      if (!on) continue;
      const { since, until } = launcherState(q.c, pose, d.renderTick, t, live);
      q.root.position.set(q.c.x, g(q.c.x, q.c.y, l), q.c.y);
      const kickK = !quiet && since >= 0 && since < KICK ? (1 - since / KICK) ** 2 : 0;
      q.carriage.position.x = -0.24 * kickK * 0.6;
      q.slide.position.x = -0.24 * kickK + (!quiet && until < 0.14 ? Math.sin(t * 95) * 0.018 : 0);
      const loaded = since < 0.12 ? 0 : since < RELOAD ? (since - 0.12) / (RELOAD - 0.12) : 1;
      q.ball.visible = loaded > 0;
      q.ball.position.x = 0.7 + 0.16 * loaded;
      const warm = until < 0.7 ? 1 - until / 0.7 : 0;
      q.glow.opacity = warm > 0.6 ? ((warm - 0.6) / 0.4) * 0.9 : 0;
      q.spark.visible = warm > 0;
      if (warm > 0) q.spark.scale.setScalar(0.4 * (0.5 + 0.5 * warm) * (quiet ? 0.8 : 0.6 + 0.4 * Math.abs(Math.sin(t * 41 + q.c.x))));
      const prev = this.shots.get(`l${q.i}`);
      if (since >= 0 && since < SMOKE && (!prev || Math.abs(prev.at - (t - since)) > 0.02)) {
        const ang = (q.c.angle * Math.PI) / 180;
        this.shots.set(`l${q.i}`, { x: q.c.x + Math.cos(ang) * 1.0 * q.S, y: q.c.y + Math.sin(ang) * 1.0 * q.S, h: g(q.c.x, q.c.y, l) + 0.72 * q.S, ang, at: t - since, k: 1, S: q.S });
      }
    }
    if (this.balls) {
      this.balls.count = nb;
      this.balls.instanceMatrix.needsUpdate = true;
    }
    /* flashes and smoke from every shot */
    let nf = 0, ns = 0;
    for (const [key, s] of this.shots) {
      const age = t - s.at;
      if (age < 0 || age > SMOKE) {
        this.shots.delete(key);
        continue;
      }
      if (quiet) continue;
      const ux = Math.cos(s.ang), uy = Math.sin(s.ang), base = s.h;
      if (age < FLASH && nf < this.flashes.length) {
        const f = this.flashes[nf++], k = 1 - age / FLASH;
        f.visible = true;
        f.position.set(s.x + ux * 0.15 * s.S, base, s.y + uy * 0.15 * s.S);
        f.scale.setScalar((0.9 + 0.5 * s.k) * s.S * (0.6 + 0.4 * k));
        (f.material as THREE.SpriteMaterial).opacity = k;
      }
      const f = age / SMOKE;
      for (let j = 0; j < 6 && ns < this.smoke.length; j++) {
        const spread = (j - 2.5) * 0.32, push = (0.25 + 0.9 * (1 - (1 - f) ** 2.5) * (0.7 + 0.5 * s.k)) * (0.8 + ((j * 37) % 5) * 0.08) * s.S;
        const cs = Math.cos(spread), sn = Math.sin(spread);
        const p = this.smoke[ns++];
        p.visible = true;
        p.position.set(s.x + (ux * cs - uy * sn) * push, base + f * 0.6 * s.S, s.y + (uy * cs + ux * sn) * push);
        p.scale.setScalar((0.3 + f * (0.7 + 0.25 * s.k)) * s.S * (0.85 + (j % 3) * 0.1));
        (p.material as THREE.SpriteMaterial).opacity = 0.75 * (1 - f) * (1 - f * 0.4);
      }
    }
    for (let k = nf; k < this.flashes.length; k++) this.flashes[k].visible = false;
    for (let k = ns; k < this.smoke.length; k++) this.smoke[k].visible = false;
  }

  dispose() {
    this.clear();
    this.parent.remove(this.group);
  }
}
