/* The 3D views: Tilted 3D, a fixed camera angled over the field following your ball
   like the 2D camera, and Chase cam, behind your ball looking the way it rolls. Loaded with three.js only when a 3D view
   is on (view3d/host.ts imports this file dynamically), so the 2D game never downloads it.

   It reuses the 2D art rather than drawing everything again:
     - the floor is the 2D renderer's own frame (Renderer.paintFloor: tiles, pieces, gates, boosts, splats, trails,
       floor glow, effects; no balls, standing flags or names) painted each frame into a canvas around the camera,
       laid on the ground as a texture, over the whole map's still picture for the far field;
     - walls are real geometry (world3d.ts) with the still picture on their tops; ramps slope, spikes stand up;
     - balls are spheres wearing the ball art seen from above (paintBall3d), rolled by their motion, with a soft shadow
       on the floor that shrinks with height;
     - flags are real flags: pole, base and a waving cloth, at home or on their carrier, leaning away from the camera
       by how steeply it looks down (flag3d.ts);
     - names, titles, emotes and the rest are the 2D label code drawn on an overlay at each ball's projected spot.
   Nothing here touches physics, prediction or the network. */
import { placeBoxes } from './world3d';

import { drawCannonCount3d } from '../pieceArt';
import { FLOOR_ONLY } from '../../../shared/frameLive';
import { elSize } from '../elSize';

import * as THREE from 'three';
import { BACKDROP_SPACE } from '../../../shared/backdrops';
import { drawSlowed } from '../slowArt';
import { HEAVY_COLOR, drawHeavyBall } from '../heavyArt';

import { softwareCanvas } from '../backdropCull';
import { COLORS, currentPack, drawKeyArrows, wallColor3d, paintBall3d, puColor, shieldFlashOn, teamColor, type DrawInput, type Renderer } from '../render';
import type { BallView } from '../client';
import { charAt, isDiagChar, isSolidChar, type ParsedMap } from '../../../shared/map';
import { PHYS, TEAM_BLUE, TEAM_RED, isBigBall, isMarsId } from '../../../shared/constants';
import { EGG, EGG_ID } from '../../../shared/simData/eggball';
import { BF_ALIVE, BF_BLAST, BF_BLUE_FLAG, BF_FROZEN, BF_GRIP, BF_HUNTER, BF_INVIS, BF_NEUTRAL_FLAG, BF_RED_FLAG, BF_STUN } from '../../../shared/protocol';
import { sizeOf } from '../../../shared/simData/powers';
import { PU_HIDDEN } from '../../../shared/puMystery';
import { POLISH_LIVE } from '../../../shared/polishLive';
import { isLayered, isOpenAir, isPlaneLayer, layerView } from '../../../shared/mapLayers';
import { cloakAlpha } from '../powerArt';
import { decoKey } from '../wallDeco';
import { WALL_H, buildLayer, layerBase, layersShown, spikeGeometry } from './world3d';
import { rampHeightAt } from '../../../shared/ramps';
import { heightAt, newSample, sampleTerrain, terrainOf, type Terrain } from '../../../shared/terrain';
import { MINI_RANGE, Minimap } from './minimap';
import { Pieces3D } from './pieces3d';
import { Boost3D } from './boost3d';
import { Glow3D } from './glow3d';
import { Eggs3D } from './eggs3d';
import { Flags3D } from './flag3d';
import { soccerEquirect, soccerGame } from '../soccerArt';
import { buildShell, clampCam, rideForward, rideNormal } from './shell3d';
import { shapeGeometry, shapeHalfHeight, shapeReach } from './shapes3d';
import { shellOf, type Shell } from '../../../shared/simData/shell';
import { keepsPictures } from '../staticPics';
import { FloorUpload } from './floorUpload';
import { FLOOR_SUB, FLOOR_SUB_DATA } from '../../../shared/clientPerfLive';
import { ratio3d } from './ratio3d';

export type View3DMode = 'top' | 'tilted' | 'chase' | 'first' | 'manual';

export interface Frame3D {
  mode: View3DMode;
  map: ParsedMap;
  /* the ball the camera follows: yours, or the one you watch (none: free camera, the tilted view on d.camera) */
  follow?: BallView;
  /* the chase camera's heading (radians, map frame: 0 is +x, π/2 down the map) */
  heading: number;
  /* Tilted and Manual: the way the camera looks (map frame, -π/2 is north up), how far down (radians) and how far off
     (1 = as much field as 2D) */
  yaw: number;
  pitch: number;
  camZoom: number;
  /* Chase: distance back and height (tiles), and the look-around (held right mouse) added to its heading and tilt */
  chaseDist: number;
  chaseUp: number;
  lookYaw: number;
  lookPitch: number;
  spectating: boolean;
  /* spectator zoom (1 for players) */
  zoom: number;
  /* the whole map (M, the countdown) */
  overview: boolean;
  quality: 'high' | 'medium' | 'low';
  /* Auto quality's first step down (render.ts fxTrim): effects trimmed at full resolution, so no shadows */
  trim?: boolean;
  fast: boolean;
  /* replays' Show keys: each ball's held keys (by id), drawn under it on the overlay */
  keys?: Map<number, number>;
  /* the map editor's 3D view (editor/edit3d.tsx): every layer but the one being edited faded ('hide': not drawn), no
     minimap or off-screen marks; the camera looks at d.camera at height lookY (eased between floors by the editor) */
  edit?: { others: 'fade' | 'hide'; lookY: number };
}

const R = PHYS.ballRadius;
/* the fair view (Renderer.resize: 32 × 20 tiles at most): other balls beyond it aren't drawn in live play */
const FAIR_X = 17, FAIR_Y = 11, FAIR_R = 19;
const SKY = '#10141f';

interface Ball3 {
  mesh: THREE.Mesh;
  mat: THREE.MeshPhongMaterial;
  key: string;
  shadow: THREE.Mesh;
  halo: THREE.Sprite;
  ring: THREE.Mesh;
  shield: THREE.Mesh;
  q: THREE.Quaternion;
  x: number;
  y: number;
  base: number;
  lift: number;
  /* the ramp under it eased, for the chase camera (a jump off a ramp's lip shouldn't jolt it) */
  camLift?: number;
  seen: number;
  /* its middle's height last frame (rolling on an arena's walls) */
  h?: number;
}

/* the egg's shell round a sphere (equirectangular: across is round it, down is pole to pole), as eggArt.ts drawEgg
   paints it: cream shading to its ends, the orange zigzag band below the middle, teal dots above and below */
function paintEgg3d(g: CanvasRenderingContext2D, s: number) {
  const gr = g.createLinearGradient(0, 0, 0, s);
  gr.addColorStop(0, '#d9c49b');
  gr.addColorStop(0.3, '#fbf1da');
  gr.addColorStop(0.55, '#ffffff');
  gr.addColorStop(1, '#d9c49b');
  g.fillStyle = gr;
  g.fillRect(0, 0, s, s);
  const teeth = 8, by = s * 0.55, bh = s * 0.07;
  g.fillStyle = '#f08a3c';
  g.beginPath();
  g.moveTo(0, by - bh);
  for (let i = 0; i <= teeth * 2; i++) g.lineTo((i * s) / (teeth * 2), by - bh + (i % 2 ? bh * 0.7 : 0));
  for (let i = teeth * 2; i >= 0; i--) g.lineTo((i * s) / (teeth * 2), by + bh * 0.4 + (i % 2 ? bh * 0.7 : 0));
  g.closePath();
  g.fill();
  g.fillStyle = '#3fa596';
  for (let i = 0; i < 6; i++) {
    for (const [row, off] of [[0.3, 0], [0.78, 0.5]] as const) {
      g.beginPath();
      g.arc(((i + off) / 6) * s, row * s, s * 0.035, 0, Math.PI * 2);
      g.fill();
    }
  }
}

/* programs whose link status was read (checkPrograms) */
const CHECKED = new WeakSet<WebGLProgram>();

export class View3D {
  /* Makes the view over the 2D canvas (null when WebGL isn't there or fails). */
  static create(canvas2d: HTMLCanvasElement, renderer: Renderer, onLost: () => void): View3D | null {
    try {
      return new View3D(canvas2d, renderer, onLost);
    } catch {
      return null;
    }
  }

  private gl: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(38, 1, 0.3, 400);
  private sun = new THREE.DirectionalLight(0xffffff, 2.1);
  private hemi = new THREE.HemisphereLight(0xdfe8ff, 0x30384a, 2.2);
  private overlay: HTMLCanvasElement;
  private og: CanvasRenderingContext2D;
  private mini: Minimap;
  /* the floor around the camera, painted by the 2D renderer each frame */
  private floorCan = document.createElement('canvas');
  private floorG: CanvasRenderingContext2D;
  private floorTex: THREE.Texture;
  /* what of it goes to the graphics card each frame (floorUpload.ts) */
  private floorUp: FloorUpload;
  private floorTile = 0;
  private floorMesh: THREE.Mesh;
  private mapGroup = new THREE.Group();
  private map: ParsedMap | null = null;
  private mapKey = '';
  /* each layer's meshes; `mats` its own materials, faded while it's a floor above yours (a see-through roof, as in 2D) */
  private levels: { l: number; base: number; group: THREE.Group; tex: THREE.CanvasTexture; mats: THREE.Material[]; faded: boolean; cull?: SpikeCull }[] = [];
  private balls = new Map<number, Ball3>();
  private ballTex = new Map<string, THREE.CanvasTexture>();
  /* animated skins (skinAnimated): their textures, repainted from the skin's art at ANIM_FPS while a ball wearing one is
     drawn (a still frame with Fewer effects or Fast mode) */
  private ballAnim = new Map<string, { g: CanvasRenderingContext2D; tex: THREE.CanvasTexture; team: number; skin: string; at: number }>();
  private sphere: THREE.SphereGeometry;
  /* Boostball's soccer ball (soccerArt.ts): a sphere with the usual UVs for its panel texture */
  private soccerSphere = new THREE.SphereGeometry(1, 40, 28);
  private shieldGeo = new THREE.SphereGeometry(1, 24, 16);
  private ringGeo = new THREE.RingGeometry(1, 1.4, 48);
  private shadowGeo = new THREE.PlaneGeometry(1, 1);
  private shadowMat: THREE.MeshBasicMaterial;
  private glowTex: THREE.CanvasTexture;
  /* each flag's floor height (its layer, and terrain) */
  private flagBase: number[] = [];
  private orbs: { mesh: THREE.Mesh; halo: THREE.Sprite }[] = [];
  /* What's this on hover (game/whatsThis.ts, lib/polishLive.ts): each orb's spot this frame, by feature index */
  private orbSpots: { i: number; x: number; y: number; h: number; s: number }[] = [];
  private orbGeo = new THREE.SphereGeometry(0.24, 20, 14);
  private fxGroup = new THREE.Group();
  /* bombs, boosts, gates, doors, buttons, portals, Mines and Sitters standing up (pieces3d.ts) */
  private pieces: Pieces3D;
  /* boost pads, flames and Boostball's goals (boost3d.ts) */
  private boost3d: Boost3D;
  /* glowing orbs a mode floats over the floor (Wisp's spirit: glow3d.ts) */
  private glow3d: Glow3D;
  /* the egg toss in 3D (eggs3d.ts) */
  private eggs3d: Eggs3D;
  /* top-down's flags: pole, base and cloth (flag3d.ts) */
  private flags3d: Flags3D;
  private lastV = 0;
  private quietNow = false;
  private overviewK = 0;
  /* top-down: how many tiles the view spans across (for the live floor's size) */
  private topTiles = 0;
  /* (far off: the whole field reads in the distance, the fog only softens the horizon) */
  private fog = new THREE.Fog(SKY, 70, 150);
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private camInit = false;
  private size = { w: 0, h: 0, pr: 0 };
  private soft = false;
  /* (slow-frames) the frame's split for the bench and the perf checks: the floor picture painted, the scene's draw calls
     sent, and the floor's texture uploads (moving averages, ms) */
  private floorMs = 0;
  private renderMs = 0;
  private frames = 0;
  private workMs = 0;
  private lost = false;
  private disposed = false;
  private onLost: () => void;
  private canvas2d: HTMLCanvasElement;
  private renderer: Renderer;

  private constructor(canvas2d: HTMLCanvasElement, renderer: Renderer, onLost: () => void) {
    this.canvas2d = canvas2d;
    this.renderer = renderer;
    this.onLost = onLost;
    /* (slow-frames) WebGL drawn in software (SwiftShader, llvmpipe: no usable GPU) draws without antialiasing, whose 4
       samples a pixel it pays for on the CPU; the edges are softened by the canvas being scaled up anyway */
    this.soft = softwareCanvas();
    this.gl = new THREE.WebGLRenderer({ antialias: !this.soft, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: false });
    /* (perf-3d-floor) no compile and link logs read for every new program (getProgramInfoLog, getShaderInfoLog: about
       8 ms a second mid-game on a slow stand-in); checkPrograms reads them only for a program that failed */
    this.gl.debug.checkShaderErrors = false;
    this.pieces = new Pieces3D(this.scene);
    this.boost3d = new Boost3D(this.scene);
    this.glow3d = new Glow3D(this.scene);
    this.eggs3d = new Eggs3D(this.scene);
    this.flags3d = new Flags3D(this.scene);
    renderer.onRing = (x, y, r, color, a, fire) => this.pieces.blast(x, y, r, color, this.lastV, this.quietNow, a, fire);
    const el = this.gl.domElement;
    el.className = 'game-canvas v3d-gl';
    el.addEventListener('webglcontextlost', this.handleLost);
    const parent = canvas2d.parentElement!;
    const after = canvas2d.nextSibling;
    parent.insertBefore(el, after);
    this.overlay = document.createElement('canvas');
    this.overlay.className = 'game-canvas v3d-over';
    parent.insertBefore(this.overlay, after);
    this.og = this.overlay.getContext('2d')!;
    this.mini = new Minimap(parent, after);
    this.gl.outputColorSpace = THREE.SRGBColorSpace;
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFShadowMap;
    this.scene.background = new THREE.Color(SKY);
    this.scene.add(this.hemi, this.sun, this.sun.target, this.mapGroup, this.fxGroup);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0008;
    this.sun.shadow.normalBias = 0.02;
    this.sun.shadow.radius = 3;
    const sc = this.sun.shadow.camera;
    sc.left = -26;
    sc.right = 26;
    sc.top = 26;
    sc.bottom = -26;
    sc.near = 1;
    sc.far = 80;
    /* (software WebGL: the floor's changed parts are read back to send, floorUpload.ts; the canvas is drawn on the CPU there anyway) */
    this.floorG = this.floorCan.getContext('2d', { willReadFrequently: this.soft && FLOOR_SUB && FLOOR_SUB_DATA })!;
    this.floorUp = new FloorUpload(this.gl, this.floorCan, this.floorG, this.soft);
    this.floorTex = this.floorUp.tex;
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(12), 3));
    fg.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(8), 2));
    fg.setIndex([0, 2, 1, 0, 3, 2]);
    this.floorMesh = new THREE.Mesh(fg, new THREE.MeshBasicMaterial({ map: this.floorTex, alphaTest: 0.5 }));
    this.floorMesh.frustumCulled = false;
    this.floorMesh.renderOrder = 1;
    this.scene.add(this.floorMesh);
    /* the ball: a sphere whose texture is the ball seen from above, on both halves */
    this.sphere = new THREE.SphereGeometry(1, 36, 24);
    const pos = this.sphere.getAttribute('position'), uv = this.sphere.getAttribute('uv');
    for (let i = 0; i < pos.count; i++) uv.setXY(i, 0.5 + 0.5 * pos.getX(i), 0.5 - 0.5 * pos.getZ(i));
    uv.needsUpdate = true;
    this.glowTex = radialTexture([[0, 'rgba(255,255,255,1)'], [0.35, 'rgba(255,255,255,0.55)'], [1, 'rgba(255,255,255,0)']]);
    const sh = radialTexture([[0, 'rgba(0,0,0,0.62)'], [0.55, 'rgba(0,0,0,0.42)'], [1, 'rgba(0,0,0,0)']]);
    this.shadowMat = new THREE.MeshBasicMaterial({ map: sh, transparent: true, depthWrite: false });
    this.shadowGeo.rotateX(-Math.PI / 2);
    this.ringGeo.rotateX(-Math.PI / 2);
  }

  private handleLost = (e: Event) => {
    e.preventDefault();
    if (this.lost) return;
    this.lost = true;
    this.onLost();
  };

  /* draw calls and timing, for tests and the frame-time check */
  stats() {
    const el = this.gl.domElement;
    return { frames: this.frames, calls: this.gl.info.render.calls, triangles: this.gl.info.render.triangles, workMs: this.workMs, floorMs: this.floorMs, renderMs: this.renderMs, uploads: this.floorUp.uploads, upFull: this.floorUp.full, upBytes: this.floorUp.bytes, upWhy: this.floorUp.fullWhy, floorPx: this.floorCan.width, backing: [el.width, el.height], pr: this.size.pr, aa: !this.soft, soft: this.soft, flagArrows: this.flagArrows, miniFlagMarks: this.miniFlagMarks, sky: this.skyKey };
  }

  /* a program three made since the last look: its link status, and only when it failed, its logs */
  private progsSeen = 0;
  private checkPrograms() {
    const ps = this.gl.info.programs as unknown as { program: WebGLProgram; name?: string }[] | null;
    if (!ps || ps.length === this.progsSeen) return;
    this.progsSeen = ps.length;
    const g = this.gl.getContext();
    for (const p of ps) {
      if (CHECKED.has(p.program)) continue;
      CHECKED.add(p.program);
      if (g.isContextLost() || g.getProgramParameter(p.program, g.LINK_STATUS)) continue;
      const sh = g.getAttachedShaders(p.program) ?? [];
      console.error(`3D view: program ${p.name ?? ''} failed: ${g.getProgramInfoLog(p.program) ?? ''} ${sh.map((s) => g.getShaderInfoLog(s) ?? '').join(' ')}`);
    }
  }

  /* (tests: scripts/bench/floor-ab.mjs) this frame drawn twice, with the floor as sent (the ring) and with the whole
     canvas as one texture laid as before: how many of the view's pixels differ, and by how much */
  floorAB() {
    const fu = this.floorUp, px = this.floorTile;
    if (!fu.track || !px) return null;
    const g = this.gl.getContext();
    const read = () => {
      this.gl.render(this.scene, this.camera);
      const w = g.drawingBufferWidth, h = g.drawingBufferHeight, out = new Uint8Array(w * h * 4);
      g.readPixels(0, 0, w, h, g.RGBA, g.UNSIGNED_BYTE, out);
      return out;
    };
    const A = read();
    const mat = this.floorMesh.material as THREE.MeshBasicMaterial, keep = mat.map;
    const geo = this.floorMesh.geometry, uv = geo.getAttribute('uv') as THREE.BufferAttribute, pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const was = (uv.array as Float32Array).slice();
    const { sx, sy, S } = fu.origin();
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (pos.getX(i) * px + sx) / S, 1 - (pos.getZ(i) * px + sy) / S);
    uv.needsUpdate = true;
    const t = new THREE.CanvasTexture(this.floorCan);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = Math.min(8, this.gl.capabilities.getMaxAnisotropy());
    mat.map = t;
    const B = read();
    mat.map = keep;
    (uv.array as Float32Array).set(was);
    uv.needsUpdate = true;
    t.dispose();
    let n = 0, n8 = 0, n32 = 0, max = 0;
    for (let i = 0; i < A.length; i += 4) {
      const d = Math.max(Math.abs(A[i] - B[i]), Math.abs(A[i + 1] - B[i + 1]), Math.abs(A[i + 2] - B[i + 2]));
      if (d) n++;
      if (d > 8) n8++;
      if (d > 32) n32++;
      if (d > max) max = d;
    }
    return { px: A.length / 4, diff: n, over8: n8, over32: n32, max };
  }

  /* (tests) the floor's texture against its canvas (floorUpload.ts mirror) */
  floorMirror() {
    return this.floorUp.mirror();
  }

  private petPic: { can: HTMLCanvasElement; g: CanvasRenderingContext2D; tex: THREE.CanvasTexture; sprite: THREE.Sprite; at: number } | null = null;
    
  petAtScreen(clientX: number, clientY: number) {
    const r = this.overlay.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    return undefined;
  }

  
  
  /* the world point (on the floor of the layer in view) under a point on screen, for clicks */
  pick(clientX: number, clientY: number) {
    const r = this.gl.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const y = this.viewBase;
    const o = ray.ray.origin, d = ray.ray.direction;
    if (Math.abs(d.y) < 1e-6) return { x: o.x, y: o.z };
    const t = (y - o.y) / d.y;
    return { x: o.x + d.x * t, y: o.z + d.z * t };
  }
  /* a floor point's spot on screen (client px) and px per tile there, or null behind the camera (game/whatsThis.ts) */
  project(x: number, y: number) {
    const r = this.gl.domElement.getBoundingClientRect(), cam = this.camera;
    const v = TMP_V.set(x, this.viewBase + (this.terr ? heightAt(this.terr, x, y) : 0), y).applyMatrix4(cam.matrixWorldInverse);
    if (v.z > -0.2) return null;
    const k = r.height / 2 / Math.tan(((cam.fov / 2) * Math.PI) / 180) / -v.z;
    v.applyMatrix4(cam.projectionMatrix);
    return { x: r.left + (v.x * 0.5 + 0.5) * r.width, y: r.top + (-v.y * 0.5 + 0.5) * r.height, k };
  }
  private viewBase = 0;
  /* the map editor's 3D view (editor/edit3dView.ts) adds its floor overlay to the scene and picks with the camera */
  get scene3d() {
    return this.scene;
  }
  get camera3d() {
    return this.camera;
  }
  /* smooth terrain (shared/terrain.ts): the map's, or null; the ground under the live floor picture is a grid over it */
  private terr: Terrain | null = null;
  /* an arena with a ceiling (shared/shell.ts, shell3d.ts): the map's, or null */
  private shell: Shell | null = null;
  /* riding it: the followed ball's surface normal, eased (the camera leans with it) */
  private rideUp = new THREE.Vector3(0, 1, 0);

  /* Boostball's kickoff 3, 2, 1 (ClientMode.bigCount) as the start's countdown shows: the page's big number (game.css
     .banner.big, beside the canvases), upright in the upper middle of the screen, the same type, outline and pop (none
     with reduced motion, as the page's), rather than lying foreshortened on the floor where walls and balls hid it.
     A new element for each number, so it pops; nothing changes between numbers. */
  private count: HTMLDivElement | null = null;
  private countN = 0;
  private showCount(n: number) {
    if (n === this.countN) return;
    this.countN = n;
    this.count?.remove();
    this.count = null;
    if (!n) return;
    const el = document.createElement('div');
    el.className = 'banner big v3d-count';
    el.textContent = String(n);
    this.canvas2d.parentElement?.appendChild(el);
    this.count = el;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.showCount(0);
    this.gl.domElement.removeEventListener('webglcontextlost', this.handleLost);
    this.clearMap();
    for (const b of this.balls.values()) b.mat.dispose();
    for (const t of this.ballTex.values()) t.dispose();
    this.ballAnim.clear();
    this.floorUp.dispose();
    this.skyTex?.dispose();
    this.groundOff();
    this.glowTex.dispose();
    this.sphere.dispose();
    this.soccerSphere.dispose();
    this.gl.dispose();
    this.gl.forceContextLoss();
    this.gl.domElement.remove();
    this.overlay.remove();
    this.mini.dispose();
    this.pieces.dispose();
    this.boost3d.dispose();
    this.glow3d.dispose();
    this.eggs3d.dispose();
    if (this.petPic) {
      this.petPic.tex.dispose();
      (this.petPic.sprite.material as THREE.Material).dispose();
    }
    this.flags3d.dispose();
    this.renderer.onRing = null;
  }

  private clearMap() {
    this.mapGroup.traverse((o) => {
      if ((o as THREE.Sprite).isSprite) return;
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else mat?.dispose();
    });
    for (const lv of this.levels) lv.tex.dispose();
    this.mapGroup.clear();
    this.levels = [];
    this.flagBase = [];
  }

  /* the map's geometry and pictures, made again when the map, the pack or the wall styles change */
  private buildMap(m: ParsedMap) {
    this.clearMap();
    this.map = m;
    this.terr = terrainOf(m.def);
    this.shell = shellOf(m.def);
    const n = isLayered(m) ? m.layers!.length : 1;
    /* the still picture's sharpness: up to 32 px a tile, the whole map within 4096 px */
    const px = Math.max(8, Math.min(32, Math.floor(4096 / Math.max(m.w, m.h))));
    /* (wall sides carry a tone per face, world3d.ts sideTone: unlit, so the contrast with the lit tops holds) */
    /* (a classic texture pack's walls: their sides in the pack's own wall color, not Arcade's under its art) */
    const wc = wallColor3d();
    const wallSide = new THREE.MeshBasicMaterial({ color: shade(wc, 0.85), vertexColors: true, side: THREE.DoubleSide });
    const edgeMat = new THREE.MeshBasicMaterial({ color: shade(wc, 1.75) });
    const rimMat = new THREE.MeshLambertMaterial({ color: shade(wc, 0.9) });
    const rampSide = new THREE.MeshBasicMaterial({ color: shade(COLORS.floorA, 0.8), vertexColors: true, side: THREE.DoubleSide });
    const spikeMat = new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 60, specular: 0x555555, flatShading: true });
    const spikeGeo = spikeGeometry(COLORS.spike, COLORS.spikeDark);
    let spikeUsed = false;
    for (let l = 0; l < n; l++) {
      const base = layerBase(m, l);
      const stacked = l > 0 && !isPlaneLayer(m, l);
      const view = layerView(m, l);
      const can = this.renderer.staticCanvas(l, px);
      if (l === 0 && m.def.place) {
        const pg = can.getContext('2d');
        if (pg) {
          pg.setTransform(px, 0, 0, px, 0, 0);
          
          pg.setTransform(1, 0, 0, 1, 0, 0);
        }
      }
      this.mini.setThumb(l, can, m.w, m.h);
      const tex = new THREE.CanvasTexture(can);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = Math.min(8, this.gl.capabilities.getMaxAnisotropy());
      const group = new THREE.Group();
      group.name = `layer${l}`;
      /* the floor's still picture (see-through in void and open air) */
      /* (on terrain, a grid two cells a tile draped over the ground's heights) */
      const T = l === 0 ? this.terr : null;
      const gg = T ? new THREE.PlaneGeometry(m.w, m.h, m.w * 2, m.h * 2) : new THREE.PlaneGeometry(m.w, m.h);
      gg.rotateX(-Math.PI / 2);
      gg.translate(m.w / 2, base, m.h / 2);
      if (T) {
        drape(gg, T, 0);
        gg.computeVertexNormals();
      }
      const groundMat = new THREE.MeshBasicMaterial({ map: tex, alphaTest: 0.5 });
      const mats: THREE.Material[] = [groundMat];
      const ground = new THREE.Mesh(gg, groundMat);
      group.add(ground);
      if (l === 0) {
        /* the walls' soft shadows land on this see-through sheet over the ground */
        const sp = new THREE.Mesh(gg.clone(), new THREE.ShadowMaterial({ opacity: 0.3 }));
        sp.position.y = 0.006;
        sp.receiveShadow = true;
        sp.renderOrder = 2;
        group.add(sp);
      }
      const geo = buildLayer(m, view, l, base, stacked);
      /* on terrain: wall tops ride above the ground beside them, ramps sit on it */
      if (T) {
        for (const g of [geo.tops, geo.sides, geo.rim]) if (g) liftTops(g, T, base);
        for (const g of [geo.ramps, geo.rampSides]) if (g) drape(g, T, 0, true);
      }
      const topMat = new THREE.MeshBasicMaterial({ map: tex });
      const add = (g: THREE.BufferGeometry | null, mat: THREE.Material, cast = true) => {
        if (!g) return;
        const mesh = new THREE.Mesh(g, mat);
        mesh.castShadow = cast;
        group.add(mesh);
        mats.push(mat);
      };
      /* (an arena with a ceiling: its own walls, shell3d.ts, instead of the tile walls round it) */
      if (!this.shell) {
        add(geo.tops, topMat);
        add(geo.sides, wallSide.clone());
        add(geo.rim, rimMat.clone());
      }
      add(geo.ramps, topMat.clone());
      add(geo.rampSides, rampSide.clone());
      add(geo.edge, edgeMat.clone(), false);
      /* a player's place: its standing pieces as boxes */
      if (l === 0 && m.def.place) add(placeBoxes(m.def.place), new THREE.MeshLambertMaterial({ vertexColors: true }));
      let spikes: THREE.InstancedMesh | null = null;
      if (geo.spikes.length) {
        const sm = spikeMat.clone();
        mats.push(sm);
        spikes = new THREE.InstancedMesh(spikeGeo, sm, geo.spikes.length);
        spikeUsed = true;
        const mx = new THREE.Matrix4();
        geo.spikes.forEach((s, i) => {
          mx.makeRotationY((s.x * 7.3 + s.y * 3.1) % (Math.PI * 2));
          mx.setPosition(s.x, base + (T ? heightAt(T, s.x, s.y) : 0), s.y);
          spikes!.setMatrixAt(i, mx);
        });
        spikes.instanceMatrix.needsUpdate = true;
        spikes.castShadow = true;
        group.add(spikes);
      }
      this.mapGroup.add(group);
      /* (a huge map's thousands of spikes: only those near the camera are drawn, chosen again as it moves) */
      const cull = spikes && geo.spikes.length > SPIKE_CULL_OVER ? { mesh: spikes, all: Float32Array.from(spikes.instanceMatrix.array as Float32Array), xs: Float32Array.from(geo.spikes.map((q) => q.x)), ys: Float32Array.from(geo.spikes.map((q) => q.y)), at: [NaN, NaN] as [number, number] } : undefined;
      this.levels.push({ l, base, group, tex, mats, faded: false, cull });
    }
    for (const x of [wallSide, rimMat, rampSide, spikeMat, edgeMat]) x.dispose();
    if (this.shell) this.mapGroup.add(buildShell(this.shell));
    if (!spikeUsed) spikeGeo.dispose();
    this.flagBase = m.flags.map((f) => layerBase(m, f.layer ?? 0) + (this.terr ? heightAt(this.terr, f.cx, f.cy) : 0));
    this.pieces.build(m, (x, y, l) => layerBase(m, l) + (this.terr ? heightAt(this.terr, x, y) : 0));
    this.boost3d.build(m, m.def, (x, y) => (this.terr ? heightAt(this.terr, x, y) : 0));
    this.glow3d.build((x, y) => (this.terr ? heightAt(this.terr, x, y) : 0));
  }

  private packChanged = false;

  private ballTexture(key: string, team: number, skin: string | undefined, puck: boolean) {
    let t = this.ballTex.get(key);
    if (t) return t;
    const can = document.createElement('canvas');
    can.width = can.height = 256;
    if (key === 'soccer') can.width = 512;
    const g = can.getContext('2d')!;
    if (key === 'soccer') g.putImageData(new ImageData(soccerEquirect(512, 256), 512, 256), 0, 0);
    else if (key === 'mars') {
      /* a mars ball (constants.ts MARS_ID0): brushed steel with a dark band, as the 2D one */
      const gr = g.createLinearGradient(0, 0, 0, 256);
      gr.addColorStop(0, '#c9cfd8');
      gr.addColorStop(0.5, '#9aa2ae');
      gr.addColorStop(1, '#6b7380');
      g.fillStyle = gr;
      g.fillRect(0, 0, 256, 256);
      g.fillStyle = '#353b45';
      g.fillRect(0, 112, 256, 32);
      g.fillStyle = 'rgba(255,255,255,0.22)';
      g.fillRect(0, 110, 256, 4);
    } else if (puck) {
      g.fillStyle = '#f3efe4';
      g.fillRect(0, 0, 256, 256);
      g.strokeStyle = '#b9b2a2';
      g.lineWidth = 10;
      g.beginPath();
      g.arc(128, 128, 70, 0, Math.PI * 2);
      g.stroke();
    } else if (key === 'egg') paintEgg3d(g, 256);
    else if (key.startsWith('gold|')) {}
    else paintBall3d(g, 256, team, skin);
    t = new THREE.CanvasTexture(can);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    this.ballTex.set(key, t);
    if (!puck && skin && !key.startsWith('gold|') && skinAnimated(team, skin)) this.ballAnim.set(key, { g, tex: t, team, skin, at: -1e9 });
    return t;
  }
  /* the animated skins on balls drawn and on screen this frame, repainted from their art at the time (at most ANIM_FPS;
     none when `still`) */
  private animateBalls(now: number, still: boolean) {
    if (still || !this.ballAnim.size) return;
    const cam = this.camera;
    cam.updateMatrixWorld();
    FRUSTUM.setFromProjectionMatrix(TMP_M.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    const due = new Set<string>();
    for (const B of this.balls.values()) {
      const a = this.ballAnim.get(B.key);
      if (!a || due.has(B.key) || !B.mesh.visible || now - a.at < 1000 / ANIM_FPS) continue;
      TMP_S.center.copy(B.mesh.position);
      TMP_S.radius = B.mesh.scale.x;
      if (FRUSTUM.intersectsSphere(TMP_S)) due.add(B.key);
    }
    for (const k of due) {
      const a = this.ballAnim.get(k)!;
      a.at = now;
      paintBall3d(a.g, 256, a.team, a.skin, now / 1000);
      a.tex.needsUpdate = true;
    }
  }

  private ballOf(id: number): Ball3 {
    let b = this.balls.get(id);
    if (b) return b;
    const mat = new THREE.MeshPhongMaterial({ shininess: 70, specular: 0x3a3a3a, transparent: true });
    const mesh = new THREE.Mesh(this.sphere, mat);
    mesh.renderOrder = 4;
    const shadow = new THREE.Mesh(this.shadowGeo, this.shadowMat);
    shadow.renderOrder = 3;
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    halo.renderOrder = 5;
    const ring = new THREE.Mesh(this.ringGeo, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    ring.renderOrder = 3;
    const shield = new THREE.Mesh(this.shieldGeo, new THREE.MeshPhongMaterial({ color: 0xffffff, transparent: true, opacity: 0.22, shininess: 120, depthWrite: false }));
    shield.renderOrder = 6;
    this.fxGroup.add(mesh, shadow, halo, ring, shield);
    b = { mesh, mat, key: '', shadow, halo, ring, shield, q: new THREE.Quaternion(), x: NaN, y: NaN, base: NaN, lift: 0, seen: 0 };
    this.balls.set(id, b);
    return b;
  }

  private dropBall(id: number, b: Ball3) {
    this.fxGroup.remove(b.mesh, b.shadow, b.halo, b.ring, b.shield);
    b.mat.dispose();
    (b.halo.material as THREE.Material).dispose();
    (b.ring.material as THREE.Material).dispose();
    (b.shield.material as THREE.Material).dispose();
    this.balls.delete(id);
  }

  private resize(q: Frame3D['quality']) {
    /* (cached, not read each frame: game/elSize.ts) */
    const sz = elSize(this.canvas2d);
    const w = sz.w || 1, h = sz.h || 1;
    /* (slow-frames) Low draws at 0.6 of the CSS size, at most 1280 x 720 pixels, and the page scales it up: on a computer
       drawing WebGL in software the pixels are the frame's cost (Tilted 3D at 2560 x 1800: 3.5 fps); Auto's size steps
       (render.ts auto.scale) shrink it as they do the 2D canvas */
    /* (ratio3d.ts; V3D_PIXELS, render-3d-lag: Auto's 1x pixels step draws at 1x device pixels, as the 2D canvas) */
    const pr = ratio3d(q, window.devicePixelRatio || 1, w, h, this.renderer.auto.pixels, this.renderer.auto.scale);
    if (w !== this.size.w || h !== this.size.h || pr !== this.size.pr) {
      this.size = { w, h, pr };
      this.gl.setPixelRatio(pr);
      this.gl.setSize(w, h, false);
      this.camera.aspect = w / h;
    }
    const od = this.renderer.dpr;
    const ow = Math.round(w * od), oh = Math.round(h * od);
    if (this.overlay.width !== ow || this.overlay.height !== oh) {
      this.overlay.width = ow;
      this.overlay.height = oh;
    }
  }

  /* One frame. d is exactly what the 2D renderer would draw. */
  private skyKey = BACKDROP_SPACE;
  private skyTex: THREE.CanvasTexture | null = null;
  private updateSky() {
    this.scene.background ??= new THREE.Color(SKY);
  }
  /* the ground plane (updateSky): GROUND_SIZE units square, the tile GROUND_TILE units wide (about the 2D view's size
     for it at the usual zoom), its middle under the map's middle (frame) */
  private ground: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> | null = null;
    private groundSky: THREE.CanvasTexture | null = null;
  private groundOff() {
    if (!this.ground) return;
    this.scene.remove(this.ground);
    this.ground.geometry.dispose();
    this.ground.material.dispose();
    this.groundSky?.dispose();
    this.ground = this.groundSky = null;
  }

  frame(d: DrawInput, dt: number, o: Frame3D) {
    if (this.lost || this.disposed) return;
    const t0 = performance.now();
    this.frames++;
    this.resize(o.quality);
    this.updateSky();
    const m = o.map;
    this.ground?.position.set(m.w / 2, -0.03, m.h / 2);
    const key = `${m.def.id}:${currentPack()}:${decoKey()}:${wallColor3d()}`;
    this.packChanged = key !== this.mapKey;
    /* (the same map def started over, client.ts resync: a new parse of the same def object keeps what was built, as the
       2D still pictures do, staticPics.ts. Building it again took a frame over a second with software drawing, and a
       frame over a second starts the game over (wake, WAKE.gap), so a slow computer was held at under 1 fps) */
    if (m !== this.map && !this.packChanged && keepsPictures(this.map?.def, m.def, !!this.map)) this.map = m;
    if (m !== this.map || this.packChanged) {
      if (this.map && this.map !== m) {
        for (const [id, b] of this.balls) this.dropBall(id, b);
      }
      if (this.packChanged) {
        for (const t of this.ballTex.values()) t.dispose();
        this.ballTex.clear();
        this.ballAnim.clear();
      }
      this.mapKey = key;
      this.renderer.staticStats.map3d++;
      this.buildMap(m);
      /* every material in the scene compiled now, with the map, not on its first use mid-game */
      this.gl.compile(this.scene, this.camera);
    }
    const V = d.viewLayer !== undefined && m.layers?.[d.viewLayer] ? d.viewLayer : 0;
    /* each floor on its own (shared/frameLive.ts FLOOR_ONLY, game/floorMix.ts): only your floor, and on a stair the
       floor it leads to, see-through by how far along it you are (not in the editor) */
    const solo3 = FLOOR_ONLY && isLayered(m) && !isPlaneLayer(m, V) && !o.edit;
    const mix3 = solo3 && o.follow ? this.renderer.floorMixAt(m, V, o.follow.x, o.follow.y) : null;
    this.soloFl = solo3 ? { V, o: mix3?.o ?? -1 } : null;
    const shownLayers = solo3 ? (mix3 ? [V, mix3.o] : [V]) : layersShown(m, V);
    for (const lv of this.levels) {
      lv.group.visible = shownLayers.includes(lv.l) && (o.edit?.others !== 'hide' || lv.l === V);
      /* a floor above yours: see-through, so you still see your ball under a bridge (the editor: every other floor) */
      const fadeK = mix3 && lv.l === mix3.o ? mix3.a : null;
      const above = o.edit ? lv.l !== V : solo3 ? fadeK !== null : lv.l > V && !isPlaneLayer(m, lv.l) && !isPlaneLayer(m, V);
      const op = fadeK ?? 0.3;
      if (above !== lv.faded) {
        lv.faded = above;
        for (const mat of lv.mats) {
          mat.transparent = above;
          mat.opacity = above ? op : 1;
          mat.depthWrite = !above;
          if ((mat as THREE.MeshBasicMaterial).alphaTest) (mat as THREE.MeshBasicMaterial).alphaTest = above ? 0.05 : 0.5;
          mat.needsUpdate = true;
        }
      } else if (above && fadeK !== null) for (const mat of lv.mats) mat.opacity = op;
    }
    this.viewBase = layerBase(m, V);
    const reduce = !!d.reduceEffects;
    const quiet = reduce || o.quality === 'low' || o.fast;
    const tNow = d.now / 1000;

    /* ---------- camera ---------- */
    /* (First person shares Chase's heading, fog, round fair view and minimap; only the camera differs) */
    const fp = o.mode === 'first' && !!o.follow;
    const chase = (o.mode === 'chase' || fp) && !!o.follow;
    this.overviewK += ((o.overview ? 1 : 0) - this.overviewK) * Math.min(1, dt * (o.overview ? 6 : 2.6));
    if (Math.abs(this.overviewK - (o.overview ? 1 : 0)) < 0.002) this.overviewK = o.overview ? 1 : 0;
    const ok = this.overviewK;
    const followB = o.follow && o.follow.flags & BF_ALIVE ? o.follow : undefined;
    /* the camera rides the followed ball's floor (and ramp), not its jumps, so a hop shows as the ball rising */
    const fB = followB ? this.balls.get(followB.id) : undefined;
    const fb = (fB && Number.isFinite(fB.base) ? fB.base + (fB.camLift ?? fB.lift) : followB ? layerBase(m, followB.fl ?? 0) : this.viewBase) + (this.terr && followB ? heightAt(this.terr, followB.x, followB.y) : 0);
    const cam = this.camera, aspect = cam.aspect;
    let focusX: number, focusY: number;
    cam.up.set(0, 1, 0);
    /* top-down: walls a tile tall (a plain map; layers and terrain keep their heights) */
    const tall = o.mode === 'top' && !isLayered(m) && !this.terr ? TOP_WALL_H / WALL_H : 1;
    for (const lv of this.levels) if (lv.group.scale.y !== tall) lv.group.scale.y = tall;
    if (o.mode === 'top') {
      /* 3D top-down: straight down, north up, the floor framed exactly as 2D frames it (zoom, the whole-map view and
         the countdown's pan in from Renderer.frame2d) */
      /* (a wide lens from lower down, so walls lean out clearly toward the edges; the floor framed the same) */
      cam.fov = 66;
      const f2 = this.renderer.frame2d(d.camera);
      const th = f2.H / f2.S;
      const hc = th / 2 / Math.tan(((cam.fov / 2) * Math.PI) / 180);
      cam.up.set(0, 0, -1);
      cam.position.set(f2.x, this.viewBase + hc, f2.y);
      cam.lookAt(f2.x, this.viewBase, f2.y);
      this.camPos.copy(cam.position);
      this.camLook.set(f2.x, this.viewBase, f2.y);
      focusX = f2.x;
      focusY = f2.y;
      this.topTiles = Math.max(th, (th * f2.W) / f2.H);
      this.scene.fog = null;
    } else if (this.shell && (fp || chase) && ok < 0.5 && followB) {
      /* An arena with a ceiling (shell3d.ts): the camera leans with the surface the ball rides (never upside down),
         looks the way forward takes you on it (up a wall you face, along the ceiling), and stays inside: under the
         ceiling, off the walls. First person: the eye just off the ball's top along the surface's normal. */
      const S = this.shell;
      const rad = (isBigBall(followB.id) ? followB.r ?? PHYS.puckRadius : R) * sizeOf(followB.flags);
      /* (a park inside the arena, Skate rink: the ball's height is the ground's plus z) */
      const bx = followB.x, by = followB.y, gB = this.terr ? heightAt(this.terr, bx, by) : 0, cyB = gB + Math.max(0, followB.z) + rad;
      rideNormal(S, bx, by, followB.z > 0 ? followB.z + gB : followB.z, rad, true, TMP_V);
      this.rideUp.lerp(TMP_V, this.camInit ? 1 - Math.exp(-dt * 7) : 1).normalize();
      const h = o.heading + o.lookYaw;
      const fwd = rideForward(this.rideUp, Math.cos(h), Math.sin(h), RIDE_F);
      const up = RIDE_U.copy(this.rideUp).multiplyScalar(0.8).add(Y_AXIS).normalize();
      cam.up.copy(up);
      if (fp) {
        cam.fov = 74;
        const pitch = Math.max(-0.3, Math.min(1.25, 0.16 + o.lookPitch));
        this.camPos.set(bx, cyB, by).addScaledVector(this.rideUp, rad + 0.14);
        clampCam(S, this.camPos, 0.15);
        this.camLook.copy(this.camPos).addScaledVector(fwd, Math.cos(pitch) * 6).addScaledVector(up, -Math.sin(pitch) * 6);
        cam.position.copy(this.camPos);
      } else {
        cam.fov = 52;
        const zk = 1 / Math.max(0.5, o.zoom);
        const r0 = Math.hypot(o.chaseDist, o.chaseUp) * zk;
        const elev = Math.max(0.12, Math.min(1.35, Math.atan2(o.chaseUp, o.chaseDist) + o.lookPitch));
        const want = new THREE.Vector3(bx, cyB, by).addScaledVector(fwd, -r0 * Math.cos(elev)).addScaledVector(up, r0 * Math.sin(elev));
        clampCam(S, want, 0.7);
        const look = new THREE.Vector3(bx, cyB, by).addScaledVector(fwd, 5).addScaledVector(up, 0.2 - rad);
        if (!this.camInit || this.camPos.distanceTo(want) > 12) {
          this.camPos.copy(want);
          this.camLook.copy(look);
        } else {
          const k = 1 - Math.exp(-dt * 14);
          this.camPos.lerp(want, k);
          this.camLook.lerp(look, k);
        }
        cam.position.copy(this.camPos);
      }
      cam.lookAt(this.camLook);
      focusX = bx + Math.cos(h) * 10;
      focusY = by + Math.sin(h) * 10;
      this.scene.fog = this.fog;
    } else if (fp && ok < 0.5) {
      /* First person: the eye just over the top of the followed ball (a hair above the walls, so the field reads),
         looking the chase heading, a little down; held right mouse looks round. Your own ball isn't drawn. */
      cam.fov = 74;
      const h = o.heading + o.lookYaw, fx = Math.cos(h), fy = Math.sin(h);
      const bx = followB ? followB.x : d.camera.x, by = followB ? followB.y : d.camera.y;
      const rad = R * (followB ? sizeOf(followB.flags) : 1);
      const eye = (followB ? this.ballHeight(m, followB) : fb) + rad * 2 + 0.14;
      const pitch = Math.max(-0.3, Math.min(1.25, 0.16 + o.lookPitch));
      const cp = Math.cos(pitch);
      this.camPos.set(bx, eye, by);
      this.camLook.set(bx + fx * cp * 6, eye - Math.sin(pitch) * 6, by + fy * cp * 6);
      focusX = bx + fx * 12;
      focusY = by + fy * 12;
      cam.position.copy(this.camPos);
      cam.lookAt(this.camLook);
      this.scene.fog = this.fog;
    } else if (chase && ok < 0.5) {
      cam.fov = 52;
      /* (held right mouse looks round: heading and tilt offsets that ease back on release) */
      const h = o.heading + o.lookYaw, fx = Math.cos(h), fy = Math.sin(h);
      const bx = followB ? followB.x : d.camera.x, by = followB ? followB.y : d.camera.y;
      const zk = 1 / Math.max(0.5, o.zoom);
      const r0 = Math.hypot(o.chaseDist, o.chaseUp) * zk;
      const elev = Math.max(0.12, Math.min(1.35, Math.atan2(o.chaseUp, o.chaseDist) + o.lookPitch));
      const dist = r0 * Math.cos(elev);
      /* high enough to see over any wall between the camera and the ball */
      const up = Math.max(r0 * Math.sin(elev), this.clearance(m, V, bx, by, fb, -fx, -fy, dist));
      const want = new THREE.Vector3(bx - fx * dist, fb + up, by - fy * dist);
      const look = new THREE.Vector3(bx + fx * 5, fb + 0.2, by + fy * 5);
      if (!this.camInit || this.camPos.distanceTo(want) > 12) {
        this.camPos.copy(want);
        this.camLook.copy(look);
      } else {
        /* a light spring, so a correction or a bump doesn't shake the view */
        const k = 1 - Math.exp(-dt * 14);
        this.camPos.lerp(want, k);
        this.camLook.lerp(look, k);
      }
      focusX = bx + fx * 9;
      focusY = by + fy * 9;
      cam.position.copy(this.camPos);
      cam.lookAt(this.camLook);
      this.scene.fog = this.fog;
    } else {
      /* Tilted (a fixed angle) and Manual (the orbit camera): looking along yaw, pitch down, at the followed spot */
      cam.fov = 38;
      const half = Math.tan(((cam.fov / 2) * Math.PI) / 180);
      /* as much field as the 2D view shows: 32 × 20 tiles at most, the nearer limit wins */
      let D = (Math.max(15 / (half * aspect), 9.5 / half) / Math.max(0.25, o.zoom)) * o.camZoom;
      let tx = d.camera.x, ty = d.camera.y;
      const fx = Math.cos(o.yaw), fy = Math.sin(o.yaw);
      /* Knockout (Renderer.arena): the whole arena in the picture, from its middle (the near edge sits lower on the
         screen than the far one, so a little more than the box's height) */
      const ar = this.renderer.arena;
      if (ar) {
        const aw = ar.x1 - ar.x0, ah = ar.y1 - ar.y0;
        const across = Math.abs(fy) > 0.7 ? aw : ah, along = Math.abs(fy) > 0.7 ? ah : aw;
        D = ((Math.max(across / 2 / (half * aspect), along / 2 / half) * 1.22) / Math.max(0.25, o.zoom)) * o.camZoom;
        tx = (ar.x0 + ar.x1) / 2;
        ty = (ar.y0 + ar.y1) / 2;
      }
      if (ok > 0) {
        /* (turned a quarter, the map's width runs up the screen) */
        const across = Math.abs(fy) > 0.7 ? m.w : m.h, along = Math.abs(fy) > 0.7 ? m.h : m.w;
        const Dfit = Math.max(across / 2 / (half * aspect), along / 2 / half) * 1.08;
        D += (Math.max(D, Dfit) - D) * ok;
        tx += (m.w / 2 - tx) * ok;
        ty += (m.h / 2 - ty) * ok;
      }
      const pitch = o.pitch + (Math.max(o.pitch, (74 * Math.PI) / 180) - o.pitch) * ok;
      const ty0 = o.edit ? o.edit.lookY : followB && ok < 0.5 ? fb : this.viewBase;
      const back = D * Math.cos(pitch);
      cam.position.set(tx - fx * back, ty0 + D * Math.sin(pitch), ty - fy * back);
      cam.lookAt(tx, ty0, ty);
      this.camPos.copy(cam.position);
      this.camLook.set(tx, ty0, ty);
      /* the floor painted round a spot ahead of the target: further ahead the lower the camera looks */
      const ahead = 2 + (1 - Math.sin(pitch)) * 14;
      focusX = tx + fx * ahead;
      focusY = ty + fy * ahead;
      /* (the editor: no fog, the whole map stays clear however far out) */
      this.scene.fog = pitch < 0.8 && !o.edit ? this.fog : null;
    }
    this.camInit = true;
    cam.far = this.scene.fog ? 160 : o.edit ? 400 + Math.hypot(m.w, m.h) * 2 : 400;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();

    /* ---------- the floor around the camera, painted by the 2D renderer ---------- */
    {
      const tiles = o.mode === 'top' ? Math.max(30, Math.min(64, Math.ceil(this.topTiles + 6))) : chase || this.scene.fog ? 50 : ok > 0.3 ? 64 : 46;
      /* (slow-frames: Low's picture at 16 px a tile, under half the pixels to paint and send each frame; its canvas is 0.6 size) */
      const pxWant = o.quality === 'low' ? 16 : o.fast ? 24 : o.quality === 'medium' ? 32 : chase ? 40 : 42;
      const px = Math.max(8, Math.min(pxWant, Math.floor(2048 / tiles)));
      this.floorTile = px;
      const S = tiles * px;
      if (this.floorCan.width !== S) {
        this.floorCan.width = S;
        this.floorCan.height = S;
        this.floorTex = this.floorUp.resize();
        (this.floorMesh.material as THREE.MeshBasicMaterial).map = this.floorTex;
        (this.floorMesh.material as THREE.MeshBasicMaterial).needsUpdate = true;
      }
      const cx = Math.max(0, Math.min(m.w, focusX)), cy = Math.max(0, Math.min(m.h, focusY));
      /* (egg splats on walls: on the floor picture only seen from straight above; else on the walls' faces, eggs3d.ts) */
      this.renderer.floorEggWalls = o.mode === 'top';
      /* where that canvas lies on the map (paintFloor snaps to whole pixels the same way), cut to the map */
      const sx = Math.round(S / 2 - cx * px), sy = Math.round(S / 2 - cy * px);
      const f0 = performance.now();
      const fu = this.floorUp;
      fu.begin(sx, sy);
      this.renderer.floorTrack = fu.track;
      try {
        this.renderer.paintFloor(this.floorCan, this.floorG, { ...d, camera: { x: cx, y: cy } }, dt, px);
      } finally {
        this.renderer.floorTrack = null;
      }
      fu.send(sx, sy);
      this.floorMs += (performance.now() - f0 - this.floorMs) * 0.05;
      const x0 = -sx / px, y0 = -sy / px, x1 = x0 + S / px, y1 = y0 + S / px;
      const ax = Math.max(0, x0), ay = Math.max(0, y0), bx = Math.min(m.w, x1), by = Math.min(m.h, y1);
      /* (on the texture: the canvas's spot, or with FLOOR_SUB the ring's, floorUpload.ts) */
      const ring = !!fu.track;
      const u = (x: number) => (ring ? fu.u(x, px) : (x - x0) / (x1 - x0)), v = (y: number) => (ring ? fu.v(y, px) : 1 - (y - y0) / (y1 - y0));
      if (this.terr) this.drapeFloor(this.terr, ax, ay, bx, by, u, v);
      const g = this.floorMesh.geometry;
      const p = g.getAttribute('position') as THREE.BufferAttribute, uv = g.getAttribute('uv') as THREE.BufferAttribute;
      /* (just over the still picture; a polygon offset here pulled it over the shadows and rings at a slant) */
      const yy = this.viewBase + 0.003;
      if (!this.terr) {
      p.setXYZ(0, ax, yy, ay);
      p.setXYZ(1, bx, yy, ay);
      p.setXYZ(2, bx, yy, by);
      p.setXYZ(3, ax, yy, by);
      uv.setXY(0, u(ax), v(ay));
      uv.setXY(1, u(bx), v(ay));
      uv.setXY(2, u(bx), v(by));
      uv.setXY(3, u(ax), v(by));
      p.needsUpdate = true;
      uv.needsUpdate = true;
      }
      this.floorMesh.visible = bx > ax && by > ay;
    }

    /* ---------- balls ---------- */
    const me = d.balls.find((b) => b.id === d.you);
    const fairFrom = o.follow ?? me;
    /* the 2D view's box while the camera looks north; a circle once it turns */
    const boxFair = !chase && Math.abs(Math.sin(o.yaw) + 1) < 1e-3;
    const shown = (b: BallView) => this.shownBall(d, m, V, b, o, fairFrom, !boxFair);
    const seenNow = this.frames;
    /* (flags, flag3d.ts: the cloth toward the camera's right, the pole leaning by how far down it looks; still with Fewer
       effects; only those in the picture, so an empty kind costs no draw call, nor one in the shadow pass) */
    const flagT = reduce ? 0 : tNow;
    TMP_V.setFromMatrixColumn(cam.matrixWorld, 2);
    const camDown = Math.asin(Math.max(-1, Math.min(1, TMP_V.y)));
    TMP_V.setFromMatrixColumn(cam.matrixWorld, 0);
    this.flags3d.view(TMP_V.x, TMP_V.z, camDown, o.mode === 'top');
    this.flags3d.begin();
    const fr = this.flags3d.right;
    FRUSTUM.setFromProjectionMatrix(TMP_M.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    const flagSeen = (x: number, h: number, y: number) => {
      TMP_S.center.set(x, h + 0.5, y);
      TMP_S.radius = 1.3;
      return FRUSTUM.intersectsSphere(TMP_S);
    };
    /* (Eggball: the change of hands as the floor pass worked it out, render.ts eggHand3d: while it travels the loose egg
       isn't drawn, as in 2D) */
    const hand = this.renderer.eggHand3d;
    for (const b of d.balls) {
      if (!(b.flags & BF_ALIVE) || !shown(b)) continue;
      if (b.id === EGG_ID && hand?.hideLoose) continue;
      const p = d.players.get(b.id);
      const puck = isBigBall(b.id);
      const mars = isMarsId(b.id);
      const egg = b.id === EGG_ID;
      const shell = egg && !d.egg?.disc;
      const team = p?.team ?? 0;
      const B = this.ballOf(b.id);
      B.seen = seenNow;
      const gold = false;
      const soccer = puck && !mars && soccerGame(m.def);
      const texKey = soccer ? 'soccer' : mars ? 'mars' : puck ? 'puck' : shell ? 'egg' : egg ? 'disc' : `${team}|${p?.skin ?? ''}|${COLORS.red}${COLORS.blue}`;
      if (B.key !== texKey) {
        B.key = texKey;
        B.mat.map = this.ballTexture(texKey, egg ? 0 : team, egg ? 'classic' : p?.skin, puck);
        B.mat.needsUpdate = true;
      }
      /* (a mode's own ball, Boostball's: its own radius) */
      const size = (puck ? (b.r ?? PHYS.puckRadius) / R : shell ? EGG.radius / R : 1) * sizeOf(b.flags);
      const rad = R * size;
      /* height: its floor (eased between layers), up a ramp, then in the air */
      const fl = b.fl ?? 0;
      const baseT = layerBase(m, fl);
      if (!Number.isFinite(B.base) || Math.abs(B.base - baseT) > 3) B.base = baseT;
      else B.base += (baseT - B.base) * (1 - Math.exp(-dt * 10));
      const view = layerView(m, fl);
      /* (real ramps, shared/ramps.ts: the ground's height there; z is over it) */
      B.lift = rampHeightAt(view, b.x, b.y);
      B.camLift = B.camLift === undefined ? B.lift : B.camLift + (B.lift - B.camLift) * (1 - Math.exp(-dt * (b.z > 0 ? 2.5 : 10)));
      /* (on terrain the ground's height under it; z is over that) */
      const groundY = B.base + B.lift + (this.terr ? heightAt(this.terr, b.x, b.y) : 0);
      /* (a ball shape, shared/shapes.ts: its own mesh, standing on the floor, turned by its angle) */
      const shp = !puck && !egg && b.shape ? b.shape : 0;
      /* (handover-01, Jump 3D: a ball off an open edge drops below the floor's level, up to 1 tile, shrinking to 0.4; drawn
         without the depth test then, as the floor's quad covers the whole map, its empty tiles too, and hid it) */
      const fk = b.fk ?? 0, cy = groundY + (fk ? -fk : Math.max(0, b.z)) + rad * (1 - 0.6 * fk) * (shp ? shapeHalfHeight(shp) : shell ? 1.15 : 1);
      /* rolling: turn about the axis across its motion, by the distance over its radius */
      const mx = b.x - B.x, my = b.y - B.y, dist = Math.hypot(mx, my);
      /* (riding an arena's wall or ceiling: it rolls about the axis across its motion on that surface) */
      const mh = this.shell && B.h !== undefined && Number.isFinite(B.h) ? cy - B.h : 0, d3 = Math.hypot(dist, mh);
      if (this.shell && !d.flatSpin && Number.isFinite(B.x) && d3 > 1e-5 && d3 < 2 && b.z > 0) {
        rideNormal(this.shell, b.x, b.y, b.z + (this.terr ? heightAt(this.terr, b.x, b.y) : 0), rad, true, RIDE_N);
        TMP_V.set(mx, mh, my);
        RIDE_N.cross(TMP_V);
        if (RIDE_N.lengthSq() > 1e-12) {
          TMP_Q.setFromAxisAngle(RIDE_N.normalize(), d3 / rad);
          B.q.premultiply(TMP_Q);
          B.q.normalize();
        }
      } else if (Number.isFinite(B.x) && dist > 1e-5 && dist < 2) {
        if (d.flatSpin) B.q.setFromAxisAngle(Y_AXIS, -Math.atan2(b.vy, b.vx));
        else {
          TMP_Q.setFromAxisAngle(TMP_V.set(my / dist, 0, -mx / dist), dist / rad);
          B.q.premultiply(TMP_Q);
          B.q.normalize();
        }
      }
      B.x = b.x;
      B.y = b.y;
      B.h = cy;
      B.mesh.position.set(b.x, cy, b.y);
      const geo = shp ? shapeGeometry(shp) : soccer ? this.soccerSphere : this.sphere;
      if (B.mesh.geometry !== geo) B.mesh.geometry = geo;
      if (shp) B.mesh.quaternion.setFromAxisAngle(Y_AXIS, -(b.a ?? 0));
      else B.mesh.quaternion.copy(B.q);
      if (shell) {
        B.mesh.scale.set(rad * 0.92, rad * 1.15, rad * 0.92);
        this.renderer.seeEgg(b.x, b.y);
      } else B.mesh.scale.setScalar(rad * (1 - 0.6 * fk));
      const fade = cloakAlpha(b.flags) * (p?.spare ? 0.5 : 1) * (b.fade ?? 1);
      B.mat.opacity = fade;
      B.mat.depthWrite = fade > 0.99;
      B.mat.depthTest = !fk;
      /* frozen: icy; stunned (shock floor): a yellow flicker */
      if (b.flags & BF_FROZEN) B.mat.emissive.set('#5fb8ff').multiplyScalar(0.35);
      /* (a smooth pulse under 2 a second: it was an on-off flash about 5 times a second; lib/motion.ts) */
      else if (b.flags & BF_STUN) B.mat.emissive.set('#fff35c').multiplyScalar(quiet ? 0.25 : 0.25 + 0.1 * Math.sin(tNow * 12));
      /* slowed (Slow-mo): a cool indigo glow, pulsing slowly */
      else if (b.slow) B.mat.emissive.set('#6f7dff').multiplyScalar((quiet ? 0.4 : 0.3 + 0.15 * Math.sin(tNow * 2.5)) * Math.min(1, b.slow / 30));
      /* heavy now (the Heavy powerup): a glow in its color */
      else if (b.hvo) B.mat.emissive.set(HEAVY_COLOR).multiplyScalar(quiet ? 0.3 : 0.25 + 0.08 * Math.sin(tNow * 9));
      else B.mat.emissive.setRGB(0, 0, 0);
      /* gold shines: a warm, tighter highlight */
      B.mat.shininess = 70;
      B.mat.specular.setHex(0x3a3a3a);
      /* (First person: you're inside your own ball) */
      const inside = fp && ok < 0.5 && b.id === followB?.id;
      B.mesh.visible = !inside;
      /* the soft shadow stays on the floor and shrinks as the ball rises */
      const hz = Math.min(2.5, Math.max(0, b.z));
      /* (a little toward where the sun throws it, so it shows beside the ball from above) */
      const ss = rad * 2.9 * (1 - hz * 0.16) * (shp ? 0.5 + 0.5 * shapeReach(shp) : 1);
      B.shadow.position.set(b.x + 0.1 + hz * 0.3, groundY + 0.009, b.y - 0.06 - hz * 0.22);
      /* (on terrain the shadow and the carrier ring lie on the slope) */
      if (this.terr) {
        surfaceTilt(this.terr, b.x, b.y, B.shadow.quaternion);
        B.ring.quaternion.copy(B.shadow.quaternion);
        B.shadow.position.y = heightAt(this.terr, B.shadow.position.x, B.shadow.position.z) + B.base + 0.02;
      }
      B.shadow.scale.set(ss, 1, ss);
      B.shadow.visible = fade > 0.3 && !o.fast && !inside && !b.fk; /* (no floor shadow past an edge, handover-01) */
      /* powerups: a glow round the ball in the powerup's color */
      const pu = b.flags & BF_BLAST ? COLORS.blast : b.flags & BF_HUNTER ? COLORS.hunter : b.flags & BF_GRIP ? COLORS.grip : null;
      B.halo.visible = !!pu && !inside;
      if (pu) {
        const pulse = quiet ? 1 : 1 + 0.08 * Math.sin(tNow * 6 + b.id);
        (B.halo.material as THREE.SpriteMaterial).color.set(pu);
        (B.halo.material as THREE.SpriteMaterial).opacity = 0.55 * fade;
        B.halo.scale.setScalar(rad * 3.3 * pulse);
        B.halo.position.set(b.x, cy, b.y);
      }
      /* a flag carrier: a ring on the floor in the flag's color, and the flag above */
      const flag = b.flags & BF_RED_FLAG ? TEAM_RED : b.flags & BF_BLUE_FLAG ? TEAM_BLUE : b.flags & BF_NEUTRAL_FLAG ? 0 : -1;
      /* (Eggball's holder: the same ring in the shell's cream, as 2D rings the holder; the egg itself is on the overlay,
         render.ts eggOverlay3d) */
      const eggRing = flag < 0 && !egg && d.egg?.holder === b.id && !d.egg.disc;
      B.ring.visible = flag >= 0 || eggRing;
      if (eggRing) {
        const rm = B.ring.material as THREE.MeshBasicMaterial;
        rm.color.set('#fff4d6');
        rm.opacity = quiet ? 0.85 : 0.7 + 0.2 * Math.sin(tNow * 5);
        B.ring.scale.set(rad * 1.36, 1, rad * 1.36);
        B.ring.position.set(b.x, groundY + (this.terr ? 0.025 : 0.013), b.y);
      }
      if (flag >= 0) {
        const rm = B.ring.material as THREE.MeshBasicMaterial;
        rm.color.set(teamColor(flag));
        rm.opacity = quiet ? 0.9 : 0.78 + 0.18 * Math.sin(tNow * 5);
        const rs = rad * (quiet ? 1.4 : 1.36 + 0.07 * Math.sin(tNow * 5));
        B.ring.scale.set(rs, 1, rs);
        B.ring.position.set(b.x, groundY + (this.terr ? 0.025 : 0.013), b.y);
        /* its foot on the ball's top, right of the middle as the camera sees it (as 2D carries it; your own isn't drawn in
           First person, where you're inside your ball) */
        const fx = rad * 0.45;
        if (!inside && flagSeen(b.x, cy, b.y)) this.flags3d.addCarried(b.id, b.x + fr.x * fx, cy + Math.sqrt(rad * rad - fx * fx), b.y + fr.z * fx, flag, teamColor(flag), 0.85, flagT, Math.hypot(b.vx, b.vy));
      }
      /* a fresh carrier's grab shield: a clear bubble */
      /* (off unless Settings, Display, Flash protected balls: render.ts shieldFlashOn) */
      const shOn = !!b.shield && shieldFlashOn();
      B.shield.visible = shOn && !inside;
      if (shOn) {
        B.shield.position.set(b.x, cy, b.y);
        B.shield.scale.setScalar(rad * 1.16);
      }
    }
    for (const [id, B] of this.balls) {
      if (B.seen === seenNow) continue;
      /* gone a while: let it go; just hidden (popped): keep it, hidden */
      if (seenNow - B.seen > 600) this.dropBall(id, B);
      else {
        B.mesh.visible = B.shadow.visible = B.halo.visible = B.ring.visible = B.shield.visible = false;
        B.x = NaN;
      }
    }

    /* ---------- flags at home ---------- */
    m.flags.forEach((f, i) => {
      const base = this.flagBase[i];
      if (base === undefined || !shownLayers.includes(f.layer ?? 0) || !flagSeen(f.cx, base, f.cy)) return;
      const carried = d.carriers.has(f.i);
      const locked = f.team === 0 && (d.flagLock ?? 0) > d.renderTick;
      this.flags3d.addHome(f.cx, base + 0.004, f.cy, f.team, teamColor(f.team), carried ? 0.3 : locked ? 0.4 : 1, flagT);
    });

    /* ---------- powerup orbs, floating over their pads ---------- */
    let oi = 0;
    this.orbSpots.length = 0;
    for (const f of m.features) {
      if (f.type !== 'powerup' || !shownLayers.includes(f.layer ?? 0)) continue;
      const st = d.feats[f.i];
      if (!st?.s) continue;
      let orb = this.orbs[oi];
      if (!orb) {
        const mesh = new THREE.Mesh(this.orbGeo, new THREE.MeshPhongMaterial({ shininess: 90, specular: 0x666666, transparent: true, opacity: 0.92 }));
        const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
        mesh.castShadow = true;
        this.fxGroup.add(mesh, halo);
        orb = this.orbs[oi] = { mesh, halo };
      }
      oi++;
      const c = st.s === PU_HIDDEN ? '#ffffff' : puColor(st.s);
      const mat = orb.mesh.material as THREE.MeshPhongMaterial;
      mat.color.set(c);
      mat.emissive.set(c).multiplyScalar(0.45);
      const y = layerBase(m, f.layer ?? 0) + 0.62 + (this.terr ? heightAt(this.terr, f.cx, f.cy) : 0);
      orb.mesh.position.set(f.cx, y, f.cy);
      orb.mesh.visible = true;
      (orb.halo.material as THREE.SpriteMaterial).color.set(c);
      (orb.halo.material as THREE.SpriteMaterial).opacity = 0.5;
      orb.halo.position.set(f.cx, y, f.cy);
      orb.halo.scale.setScalar(1.15);
      orb.halo.visible = true;
      this.orbSpots.push({ i: f.i, x: f.cx, y: f.cy, h: y, s: st.s });
    }
    for (let i = oi; i < this.orbs.length; i++) this.orbs[i].mesh.visible = this.orbs[i].halo.visible = false;

    /* ---------- light: a soft sun over the area in view ---------- */
    const shadows = !quiet && o.quality === 'high' && !o.trim;
    this.gl.shadowMap.enabled = shadows;
    this.sun.castShadow = shadows;
    this.sun.position.set(focusX - 9, this.viewBase + 22, focusY + 7);
    this.sun.target.position.set(focusX, this.viewBase, focusY);
    this.sun.target.updateMatrixWorld();

    this.lastV = V;
    this.quietNow = reduce;
    for (const lv of this.levels) if (lv.cull && lv.group.visible) cullSpikes(lv.cull, focusX, focusY);
    this.pieces.update(d, m, shownLayers, quiet, tNow, focusX, focusY, o.mode === 'top');
    /* (boost pads are on the ground: each floor on its own shows them only there) */
    this.boost3d.update(solo3 && V !== 0 ? { ...d, boostPads: undefined } : d, tNow);
    this.glow3d.update(d);
    if (this.petPic) this.petPic.sprite.visible = this.frames - this.petPic.at <= 1;
    /* the egg toss: eggs at their height, splats on the walls' faces and on the balls (eggs3d.ts) */
    this.eggs3d.update(this.renderer.eggs, performance.now(), this.viewBase, o.mode !== 'top', (id) => {
      const B = this.balls.get(id);
      return B && B.mesh.visible && B.seen === seenNow ? { x: B.mesh.position.x, y: B.mesh.position.z, z: B.mesh.position.y, r: B.mesh.scale.x } : null;
    }, quiet);
    this.flags3d.end();
    this.animateBalls(d.now, reduce || o.fast);
    const r0 = performance.now();
    this.gl.render(this.scene, cam);
    this.checkPrograms();
    this.renderMs += (performance.now() - r0 - this.renderMs) * 0.05;

    /* ---------- overlay: names, emotes, off-screen flags ---------- */
    const og = this.og, W = this.overlay.width, H = this.overlay.height;
    og.setTransform(1, 0, 0, 1, 0, 0);
    og.clearRect(0, 0, W, H);
    const fovK = H / 2 / Math.tan(((cam.fov / 2) * Math.PI) / 180);
    const P = (x: number, y: number, z: number) => {
      TMP_V.set(x, z, y).applyMatrix4(cam.matrixWorldInverse);
      if (TMP_V.z > -0.2) return null;
      const k = fovK / -TMP_V.z;
      TMP_V.applyMatrix4(cam.projectionMatrix);
      const sx = (TMP_V.x * 0.5 + 0.5) * W, sy = (-TMP_V.y * 0.5 + 0.5) * H;
      if (sx < -60 || sx > W + 60 || sy < -60 || sy > H + 60) return null;
      return { x: sx, y: sy, k };
    };
    const top = (b: BallView) => {
      const B = this.balls.get(b.id);
      const rad = R * sizeOf(b.flags);
      return B ? B.mesh.position.y + rad : this.ballHeight(m, b) + 2 * rad;
    };
    const fpId = fp && ok < 0.5 ? followB?.id : undefined;
    this.renderer.drawOverlay3d(og, d, P, top, (b) => shown(b) && !isBigBall(b.id) && b.id !== EGG_ID && b.id !== fpId);
    /* a cannon's last seconds, upright over its turret (pieceArt.ts; the 2D floor no longer carries it); your own in
       first person, where your ball isn't drawn, in the upper middle of the screen */
    for (const b of d.balls) {
      if (!b.cannon?.in || !shown(b)) continue;
      drawCannonCount3d(og, b, () => (b.id === fpId ? { x: W / 2, y: H * 0.3, k: H / 14 } : P(b.x, b.y, top(b) + 0.75)));
    }
    /* a count the mode drew over the field (Boostball's kickoff): the page's big number instead (bigCount) */
    this.showCount(d.phase === 'countdown' ? 0 : d.mode?.bigCount?.(d.renderTick) ?? 0);
    /* (resting portals: only the filling ring on the floor, like a boost's refill; no numbers, portalTimer.ts) */
    og.setTransform(1, 0, 0, 1, 0, 0);
    /* info on hover: the orbs that are up and the boost pads, where they show (game/whatsThis.ts) */
    if (POLISH_LIVE && this.renderer.hoverBalls) {
      const pads = this.renderer.drawnOrbs, dpr = this.renderer.dpr;
      pads.clear();
      for (const o of this.orbSpots) {
        const q = P(o.x, o.y, o.h);
        if (q) pads.set(o.i, { x: q.x / dpr, y: q.y / dpr, r: (0.3 * q.k) / dpr, s: o.s });
      }
      for (const f of m.features) {
        if (f.type !== 'boost' || !shownLayers.includes(f.layer ?? 0)) continue;
        const q = P(f.cx, f.cy, layerBase(m, f.layer ?? 0) + (this.terr ? heightAt(this.terr, f.cx, f.cy) : 0) + 0.05);
        if (q) pads.set(f.i, { x: q.x / dpr, y: q.y / dpr, r: (0.45 * q.k) / dpr, s: 'boost', team: f.team ?? 0, ready: !!d.feats[f.i]?.s });
      }
    }
    
    /* slowed by a Slow-mo: the 2D look (slowArt.ts: wash, halo, clock ticks) over its projected ball, in tiles at its depth */
    for (const b of d.balls) {
      if (!b.slow || !(b.flags & BF_ALIVE) || b.flags & BF_INVIS || b.id === fpId || !shown(b)) continue;
      const B = this.balls.get(b.id);
      const q = B ? P(b.x, b.y, B.mesh.position.y) : null;
      if (!q) continue;
      og.setTransform(q.k, 0, 0, q.k, q.x, q.y);
      drawSlowed(og, 0, 0, B!.mesh.scale.x, b.slow, 0, 0, tNow, quiet);
    }
    /* the Heavy powerup: the 2D look (heavyArt.ts: rim, iron, the heavy left) over its projected ball */
    for (const b of d.balls) {
      if (!(b.hvy || b.hvo) || !(b.flags & BF_ALIVE) || b.flags & BF_INVIS || b.id === fpId || !shown(b)) continue;
      const B = this.balls.get(b.id);
      const q = B ? P(b.x, b.y, B.mesh.position.y) : null;
      if (!q) continue;
      og.setTransform(q.k, 0, 0, q.k, q.x, q.y);
      drawHeavyBall(og, b.id, 0, 0, B!.mesh.scale.x, b.hvy ?? 0, !!b.hvo, tNow, quiet);
    }
    
    if (this.map?.def.place?.pets) {}
    og.setTransform(1, 0, 0, 1, 0, 0);
    /* Show keys (replays): the 2D arrows under each ball, at its projected middle and size (cloaked balls stay hidden) */
    if (o.keys) {
      og.setTransform(1, 0, 0, 1, 0, 0);
      for (const b of d.balls) {
        if (!(b.flags & BF_ALIVE) || b.flags & BF_INVIS || isBigBall(b.id) || b.id === EGG_ID || !shown(b)) continue;
        const B = this.balls.get(b.id);
        const q = B ? P(b.x, b.y, B.mesh.position.y) : null;
        if (q) drawKeyArrows(og, q.x, q.y, B!.mesh.scale.x * q.k, o.keys.get(b.id) ?? 0);
      }
    }
    if (!o.edit) this.offscreen(og, d, m, W, H);

    /* ---------- the minimap (chase) ---------- */
    const miniOn = !o.edit && (chase || o.mode === 'manual') && ok < 0.5;
    this.mini.show(miniOn);
    const mc = o.follow ?? { x: d.camera.x, y: d.camera.y, id: -1 };
    if (miniOn) {
      const balls: { x: number; y: number; color: string; me: boolean; carrier: string | null }[] = [];
      const marks = d.flagMarks !== false;
      for (const b of d.balls) {
        if (!(b.flags & BF_ALIVE) || b.id === EGG_ID || (b.id !== mc.id && !shown(b))) continue;
        if (Math.hypot(b.x - mc.x, b.y - mc.y) > MINI_RANGE + 2) continue;
        const flag = b.flags & BF_RED_FLAG ? TEAM_RED : b.flags & BF_BLUE_FLAG ? TEAM_BLUE : b.flags & BF_NEUTRAL_FLAG ? 0 : -1;
        balls.push({ x: b.x, y: b.y, color: isMarsId(b.id) ? '#9aa2ae' : isBigBall(b.id) ? '#f3efe4' : teamColor(d.players.get(b.id)?.team ?? 0), me: b.id === mc.id, carrier: flag >= 0 && marks ? teamColor(flag) : null });
      }
      /* (flag indicators, shared/flagMarks.ts: no flags and no carrier rings when the game has them off) */
      const flags = !marks ? [] : m.flags.map((f) => {
        const cid = d.carriers.get(f.i);
        const cb = cid ? d.balls.find((b) => b.id === cid) : undefined;
        return { x: cb?.x ?? f.cx, y: cb?.y ?? f.cy, color: teamColor(f.team), carried: !!cid };
      });
      const orbs: { x: number; y: number; color: string }[] = [];
      for (const f of m.features) if (f.type === 'powerup' && d.feats[f.i]?.s) orbs.push({ x: f.cx, y: f.cy, color: d.feats[f.i].s === PU_HIDDEN ? '#ffffff' : puColor(d.feats[f.i].s) });
      this.miniFlagMarks = flags.length + balls.filter((b) => b.carrier).length;
      this.mini.draw({ cx: mc.x, cy: mc.y, heading: chase ? o.heading + o.lookYaw : o.yaw, layer: V, balls, flags, orbs, dpr: window.devicePixelRatio || 1 });
    }
    this.workMs += (performance.now() - t0 - this.workMs) * 0.05;
  }

  /* The camera height (over the ball's floor) that sees over every wall standing between the ball and a camera `dist`
     back along (dx, dy): walls are sampled along the way on the layer in view. */
  private clearance(m: ParsedMap, V: number, bx: number, by: number, _floorY: number, dx: number, dy: number, dist: number) {
    const view = layerView(m, V), stacked = V > 0 && !isPlaneLayer(m, V);
    const eye = R * 1.2;
    let need = 0;
    for (let d = 0.7; d < dist; d += 0.25) {
      const x = Math.floor(bx + dx * d), y = Math.floor(by + dy * d);
      const c = charAt(view, x, y);
      if (!(isSolidChar(c) || isDiagChar(c)) || (stacked && isOpenAir(view, x, y))) continue;
      /* the sight line from the ball's top to the camera must pass this wall's top (plus a little) at d */
      need = Math.max(need, eye + ((WALL_H + 0.15 - eye) * dist) / d);
    }
    return Math.min(need, 10);
  }

  /* On terrain the live floor picture is a grid over [ax, bx] × [ay, by] draped on the ground (a hair over the still
     picture's grid, which has the same heights), its picture spanning [x0, x1] × [y0, y1]. */
  private drapeFloor(T: Terrain, ax: number, ay: number, bx: number, by: number, u: (x: number) => number, v: (y: number) => number) {
    const N = TERR_FLOOR_N, n = (N + 1) * (N + 1);
    let g = this.floorMesh.geometry;
    if ((g.getAttribute('position') as THREE.BufferAttribute).count !== n) {
      g.dispose();
      g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(n * 3), 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(n * 2), 2));
      const idx: number[] = [];
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        const a = j * (N + 1) + i, b = a + 1, c = a + N + 1, d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
      g.setIndex(idx);
      this.floorMesh.geometry = g;
    }
    const p = g.getAttribute('position') as THREE.BufferAttribute, uv = g.getAttribute('uv') as THREE.BufferAttribute;
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
      const x = ax + ((bx - ax) * i) / N, y = ay + ((by - ay) * j) / N, k = j * (N + 1) + i;
      p.setXYZ(k, x, this.viewBase + heightAt(T, x, y) + 0.004, y);
      uv.setXY(k, u(x), v(y));
    }
    p.needsUpdate = true;
    uv.needsUpdate = true;
  }

  /* how high a ball's middle sits (its floor, a ramp under it, its jump) */
  private ballHeight(m: ParsedMap, b: BallView) {
    const B = this.balls.get(b.id);
    const g = this.terr ? heightAt(this.terr, b.x, b.y) : 0;
    if (B && Number.isFinite(B.base)) return B.base + B.lift + g + Math.max(0, b.z);
    return layerBase(m, b.fl ?? 0) + g + Math.max(0, b.z);
  }

  /* what the 2D view would show: no balls on another plane, none while the whole-map view hides them, none a mode
     draws itself, and in live play none past the fair view */
  private soloFl: { V: number; o: number } | null = null;
  private shownBall(d: DrawInput, m: ParsedMap, V: number, b: BallView, o: Frame3D, from: BallView | undefined, round: boolean) {
    if (b.id === d.you || b.id === o.follow?.id) return true;
    if (d.mode?.ownsBall?.(b.id)) return false;
    if (this.renderer.overviewHiding() && !isBigBall(b.id) && b.id !== EGG_ID) return false;
    const fl = b.fl ?? 0;
    if (isLayered(m) && fl !== V && (isPlaneLayer(m, fl) || isPlaneLayer(m, V))) return false;
    /* (each floor on its own: your floor's balls, and on a stair the other floor's) */
    if (this.soloFl && fl !== this.soloFl.V && fl !== this.soloFl.o) return false;
    /* (Knockout, Renderer.arena: the whole arena is everyone's view, so no fair-view limit) */
    if (!o.spectating && from && !this.renderer.arena && !d.mode?.wholeView) {
      const dx = b.x - from.x, dy = b.y - from.y;
      if (round ? Math.hypot(dx, dy) > FAIR_R : Math.abs(dx) > FAIR_X || Math.abs(dy) > FAIR_Y) return false;
    }
    return true;
  }

  /* last frame's off-screen flag arrows, and flags and carrier rings on the minimap (tests: scripts/flag-marks-e2e.mjs) */
  private flagArrows = 0;
  private miniFlagMarks = 0;

  /* arrows at the screen's edge toward flags out of view (at home or with their carrier) */
  private offscreen(g: CanvasRenderingContext2D, d: DrawInput, m: ParsedMap, W: number, H: number) {
    const dpr = this.renderer.dpr, edge = 30 * dpr;
    const cam = this.camera;
    /* (flag indicators: shared/flagMarks.ts) */
    this.flagArrows = 0;
    if (d.flagMarks !== false) for (const f of m.flags) {
      const cid = d.carriers.get(f.i);
      const cb = cid ? d.balls.find((b) => b.id === cid && b.flags & BF_ALIVE) : undefined;
      const x = cb?.x ?? f.cx, y = cb?.y ?? f.cy, z = cb ? this.ballHeight(m, cb) + R : layerBase(m, f.layer ?? 0) + 0.5;
      TMP_V.set(x, z, y).applyMatrix4(cam.matrixWorldInverse);
      const behind = TMP_V.z > -0.1;
      TMP_V.applyMatrix4(cam.projectionMatrix);
      let nx = TMP_V.x, ny = TMP_V.y;
      if (!behind && Math.abs(nx) < 1 && Math.abs(ny) < 1) continue;
      if (behind) {
        nx = -nx;
        ny = -ny;
        if (Math.abs(nx) + Math.abs(ny) < 1e-3) ny = -1;
      }
      const px = nx * W / 2, py = -ny * H / 2;
      const ang = Math.atan2(py, px);
      const k = Math.min((W / 2 - edge) / Math.abs(Math.cos(ang) || 1e-6), (H / 2 - edge) / Math.abs(Math.sin(ang) || 1e-6));
      this.flagArrows++;
      g.save();
      g.translate(W / 2 + Math.cos(ang) * k, H / 2 + Math.sin(ang) * k);
      g.rotate(ang);
      g.globalAlpha = cid ? 1 : 0.7;
      g.fillStyle = teamColor(f.team);
      g.strokeStyle = 'rgba(0,0,0,0.6)';
      g.lineWidth = 1.5 * dpr;
      g.beginPath();
      g.moveTo(15 * dpr, 0);
      g.lineTo(-7 * dpr, -10 * dpr);
      g.lineTo(-2 * dpr, 0);
      g.lineTo(-7 * dpr, 10 * dpr);
      g.closePath();
      g.fill();
      g.stroke();
      g.restore();
    }
    /* the mode's ball (Boostball's): a bigger light arrow with the ball's dot, so you always know where it is */
    const tb = d.mode?.trackBall !== undefined ? d.balls.find((b) => b.id === d.mode!.trackBall && b.flags & BF_ALIVE) : undefined;
    if (tb) trackArrow(g, cam, tb.x, this.ballHeight(m, tb) + (tb.r ?? R), tb.y, W, H, dpr);
  }
}

/* An arrow at the screen's edge toward (x, height, y) when it's off screen or behind the camera (offscreen's flags do
   the same in team colours) */
function trackArrow(g: CanvasRenderingContext2D, cam: THREE.Camera, x: number, h: number, y: number, W: number, H: number, dpr: number) {
  const edge = 38 * dpr;
  TMP_V.set(x, h, y).applyMatrix4(cam.matrixWorldInverse);
  const behind = TMP_V.z > -0.1;
  TMP_V.applyMatrix4(cam.projectionMatrix);
  let nx = TMP_V.x, ny = TMP_V.y;
  if (!behind && Math.abs(nx) < 1 && Math.abs(ny) < 1) return;
  if (behind) {
    nx = -nx;
    ny = -ny;
    if (Math.abs(nx) + Math.abs(ny) < 1e-3) ny = -1;
  }
  const ang = Math.atan2(-ny * H / 2, nx * W / 2);
  const k = Math.min((W / 2 - edge) / Math.abs(Math.cos(ang) || 1e-6), (H / 2 - edge) / Math.abs(Math.sin(ang) || 1e-6));
  g.save();
  g.translate(W / 2 + Math.cos(ang) * k, H / 2 + Math.sin(ang) * k);
  g.fillStyle = 'rgba(10,14,24,0.55)';
  g.beginPath();
  g.arc(0, 0, 13 * dpr, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#f3efe4';
  g.beginPath();
  g.arc(0, 0, 8 * dpr, 0, Math.PI * 2);
  g.fill();
  g.rotate(ang);
  g.strokeStyle = 'rgba(0,0,0,0.6)';
  g.lineWidth = 1.5 * dpr;
  g.beginPath();
  g.moveTo(26 * dpr, 0);
  g.lineTo(15 * dpr, -8 * dpr);
  g.lineTo(15 * dpr, 8 * dpr);
  g.closePath();
  g.fill();
  g.stroke();
  g.restore();
}

const Y_AXIS = new THREE.Vector3(0, 1, 0);
/* animated skins' textures: frames a second at most */
const ANIM_FPS = 15;
/* Does this skin's art change with time? Painted small at two moments and compared, once per skin and team (any skin
   whose art reads the clock counts, whatever kind it is). */
const animKnown = new Map<string, boolean>();
function skinAnimated(team: number, skin: string): boolean {
  if (skin === 'classic') return false;
  const k = `${team}|${skin}`;
  let v = animKnown.get(k);
  if (v !== undefined) return v;
  v = false;
  try {
    const px = (t: number) => {
      const c = document.createElement('canvas');
      c.width = c.height = 48;
      const g = c.getContext('2d')!;
      paintBall3d(g, 48, team, skin, t);
      return g.getImageData(0, 0, 48, 48).data;
    };
    const a = px(0), b = px(0.73);
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff += Math.abs(a[i] - b[i]);
    v = diff > 400;
  } catch {
    /* (a canvas we can't read back: a still frame, as before) */
  }
  animKnown.set(k, v);
  return v;
}
/* the walls' height in 3D top-down */
const TOP_WALL_H = 1;

/* spikes past this many on a layer are drawn only within SPIKE_NEAR tiles of the camera's focus */
const SPIKE_CULL_OVER = 400, SPIKE_NEAR = 48;
interface SpikeCull { mesh: THREE.InstancedMesh; all: Float32Array; xs: Float32Array; ys: Float32Array; at: [number, number] }
function cullSpikes(c: SpikeCull, fx: number, fy: number) {
  if (Math.hypot(fx - c.at[0], fy - c.at[1]) < 6) return;
  c.at = [fx, fy];
  const out = c.mesh.instanceMatrix.array as Float32Array;
  let n = 0;
  for (let i = 0; i < c.xs.length; i++) {
    if (Math.abs(c.xs[i] - fx) > SPIKE_NEAR || Math.abs(c.ys[i] - fy) > SPIKE_NEAR) continue;
    out.set(c.all.subarray(i * 16, i * 16 + 16), n * 16);
    n++;
  }
  c.mesh.count = n;
  c.mesh.instanceMatrix.needsUpdate = true;
}
const TMP_V = new THREE.Vector3();
const RIDE_F = new THREE.Vector3();
const RIDE_U = new THREE.Vector3();
const RIDE_N = new THREE.Vector3();
const TMP_Q = new THREE.Quaternion();
const TMP_M = new THREE.Matrix4(), TMP_S = new THREE.Sphere(), FRUSTUM = new THREE.Frustum();

function radialTexture(stops: [number, string][]) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [k, col] of stops) gr.addColorStop(k, col);
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* a color made darker (k < 1) or lighter (k > 1) */
function shade(hex: string, k: number) {
  const c = new THREE.Color(hex);
  c.multiplyScalar(k);
  return c;
}

/* ---------- terrain (shared/terrain.ts) ---------- */
/* the live floor picture's grid on terrain, cells a side */
const TERR_FLOOR_N = 64;
/* every point of a geometry raised by the ground's height there (map x, z) plus `add` */
function drape(g: THREE.BufferGeometry, T: Terrain, add: number, _ramp = false) {
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) + heightAt(T, p.getX(i), p.getZ(i)) + add);
  p.needsUpdate = true;
  g.computeBoundingSphere();
}
/* walls on terrain: their tops (anything above the floor) raised by the highest ground round them, so a bank never
   buries the wall it runs up to; their feet stay on the floor, under the ground */
function liftTops(g: THREE.BufferGeometry, T: Terrain, base: number) {
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const W = T.cw - 1, H = T.ch - 1;
  for (let i = 0; i < p.count; i++) {
    if (p.getY(i) <= base + 0.01) continue;
    const x = p.getX(i), z = p.getZ(i);
    let top = 0;
    for (const dx of [-0.8, 0, 0.8]) for (const dz of [-0.8, 0, 0.8]) top = Math.max(top, heightAt(T, Math.max(0, Math.min(W, x + dx)), Math.max(0, Math.min(H, z + dz))));
    p.setY(i, p.getY(i) + top);
  }
  p.needsUpdate = true;
  g.computeBoundingSphere();
  g.computeVertexNormals();
}
const TERR_S = newSample(), UP = new THREE.Vector3(0, 1, 0), TERR_N = new THREE.Vector3();
/* the turn that lays something flat on the ground at (x, y) */
function surfaceTilt(T: Terrain, x: number, y: number, q: THREE.Quaternion) {
  sampleTerrain(T, x, y, TERR_S);
  q.setFromUnitVectors(UP, TERR_N.set(-TERR_S.hx, 1, -TERR_S.hy).normalize());
}
