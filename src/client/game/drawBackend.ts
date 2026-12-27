
type SpriteImage = HTMLCanvasElement | ImageBitmap;
export interface Sprite {
  img: SpriteImage;
  /* device pixels */
  w: number;
  h: number;
  /* device pixels a tile when painted (0: not tied to the map's scale) */
  px: number;
  bytes: number;
  cls: number;
  key: string | null;
  /* the frame it was last drawn in (-1: not yet; in the store: the frame it was made in, until drawn) */
  used: number;
  /* painted and not yet drawn */
  fresh: boolean;
  /* (spriteStore.ts) dropped by the store: its keeper paints a new one; the next scale kept under the same key */
  dead: boolean;
  next: Sprite | null;
  meta: unknown;
}

/* the classes of kept pictures */
export const SP_FEAT = 0, SP_PART = 1, SP_LABEL = 2, SP_BOT = 4, SP_FLAIR = 5;
const SPRITE_CLASSES = ['piece', 'part', 'label', 'title', 'botHead', 'flair', 'petName'] as const;
const KEEP = [800, 800, 96, 64, Infinity, 0, 96];

/* rs: the scale this frame's scale-bound pictures are painted at (S while the scale stands still; SPRITE_STORE) */
interface FrameXf { S: number; rs: number; sx: number; sy: number; W: number; H: number; dpr: number }

interface BackendStats {
  frames: number;
  balls: number;
  trails: number;
  pets: number;
  petNames: number;
  /* particles alive (summed over frames), plain ones drawn as dots, and the fills they took */
  particles: number;
  dots: number;
  dotGroups: number;
  /* the map's pieces walked by the frame's loop, and those in view */
  piecesVisited: number;
  piecesDrawn: number;
  trailPieces: number;
  trailCalls: number;
  /* (SCENE_BUDGET, sceneBudget.ts) balls drawn with less: far past the nearest 24 */
  farBalls: number;
  /* name labels and titles drawn */
  labels: number;
  titles: number;
  /* pictures put down (all classes, and by class: SPRITE_CLASSES), of them kept ones drawn again (hits), pictures
     painted (misses) and their pixels, kept pictures dropped */
  sprites: number;
  spritesBy: number[];
  spriteHits: number;
  spriteMisses: number;
  spriteMissPixels: number;
  spriteEvictions: number;
  /* (SPRITE_STORE) pictures answered at another scale than asked (drawn scaled), and frames the store was over its
     budget with nothing it could drop */
  spriteStale: number;
  storeOver: number;
  /* ctx() asked for: where a queueing backend would flush */
  flushes: number;
  /* now, not summed: pictures kept and their bytes (4 a pixel) */
  kept: number;
  keptBytes: number;
}
const newStats = (): BackendStats => ({
  frames: 0, balls: 0, trails: 0, pets: 0, petNames: 0, particles: 0, dots: 0, dotGroups: 0, piecesVisited: 0, piecesDrawn: 0, trailPieces: 0, trailCalls: 0, farBalls: 0, labels: 0, titles: 0,
  sprites: 0, spritesBy: SPRITE_CLASSES.map(() => 0), spriteHits: 0, spriteMisses: 0, spriteMissPixels: 0, spriteEvictions: 0, spriteStale: 0, storeOver: 0, flushes: 0, kept: 0, keptBytes: 0,
});

export interface DrawBackend {
  readonly kind: 'c2d' | 'gl2';
  begin(g: CanvasRenderingContext2D, xf: FrameXf): void;
  /* px: the scale wanted for a scale-bound picture (with the store, the answer may be one at another scale, to be drawn
     scaled: check its px) */
  find(cls: number, key: string, px?: number): Sprite | undefined;
  /* a picture with no key that its keeper drops */
  release(s: Sprite): void;
  define(cls: number, key: string | null, w: number, h: number, px: number, paint: (g: CanvasRenderingContext2D) => void, bitmap?: boolean): Sprite;
  sprite(g: CanvasRenderingContext2D, s: Sprite, x: number, y: number): void;
  spriteBox(g: CanvasRenderingContext2D, s: Sprite, x: number, y: number, w: number, h: number): void;
  dots(g: CanvasRenderingContext2D, color: string, alpha: number, buf: Float64Array, n: number): void;
  ctx(): CanvasRenderingContext2D;
  end(): void;
  readonly stats: BackendStats;
}

import { SPRITE_STORE } from '../../shared/clientPerfLive';
import { REPAINTS, SpriteStore } from './spriteStore';
import { bumpPic } from './floorDirty';

const gauge: ((s: BackendStats) => void) | null = (globalThis as { __TB_GAUGE?: (s: BackendStats) => void }).__TB_GAUGE ?? null;
const TAU = Math.PI * 2;

/* a new picture: painted on a canvas (or, bitmap: on an OffscreenCanvas and handed over as an ImageBitmap, which costs
   less to draw than a canvas the browser snapshots on each use; render.ts partSprite) */
function paintSprite(cls: number, key: string | null, w: number, h: number, px: number, paint: (g: CanvasRenderingContext2D) => void, bitmap?: boolean): Sprite {
  const off = bitmap && typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(w, h) : null;
  let el: HTMLCanvasElement | null = null;
  if (!off) {
    el = document.createElement('canvas');
    el.width = w;
    el.height = h;
  }
  paint((off ? off.getContext('2d') : el!.getContext('2d')) as CanvasRenderingContext2D);
  const img = off ? off.transferToImageBitmap() : el!;
  /* (never painted again: a 3D view's floor sends it only when it is drawn somewhere new, floorDirty.ts) */
  bumpPic(img);
  return { img, w, h, px, bytes: w * h * 4, cls, key, used: -1, fresh: true, dead: false, next: null, meta: undefined };
}

class Canvas2dBackend implements DrawBackend {
  readonly kind = 'c2d' as const;
  readonly stats = newStats();
  private g: CanvasRenderingContext2D | null = null;
  private kept: Map<string, Sprite>[] = SPRITE_CLASSES.map(() => new Map<string, Sprite>());
  /* (SPRITE_STORE) the one store, in place of the per-class lists */
  readonly store: SpriteStore | null = SPRITE_STORE ? new SpriteStore(SPRITE_CLASSES.length) : null;
  begin(g: CanvasRenderingContext2D, _xf: FrameXf) {
    this.g = g;
    this.stats.frames++;
    if (this.store) this.store.repaints = REPAINTS;
  }
  find(cls: number, key: string, px = 0) {
    const store = this.store;
    if (!store) return this.kept[cls].get(key);
    const s = store.find(cls, key, px);
    if (s && s.px !== px) this.stats.spriteStale++;
    return s;
  }
  release(s: Sprite) {
    this.store?.drop(s);
  }
  define(cls: number, key: string | null, w: number, h: number, px: number, paint: (g: CanvasRenderingContext2D) => void, bitmap?: boolean) {
    const st = this.stats, s = paintSprite(cls, key, w, h, px, paint, bitmap);
    st.spriteMisses++;
    st.spriteMissPixels += w * h;
    const store = this.store;
    if (store) {
      s.used = st.frames;
      store.add(s, st.frames);
      st.kept = store.count;
      st.keptBytes = store.bytes;
      st.spriteEvictions = store.evictions;
      st.storeOver = store.over;
      return s;
    }
    if (key !== null && KEEP[cls] > 0) {
      const m = this.kept[cls];
      m.set(key, s);
      st.kept++;
      st.keptBytes += s.bytes;
      if (m.size > KEEP[cls]) {
        const k = m.keys().next().value!, old = m.get(k)!;
        m.delete(k);
        if ('close' in old.img) old.img.close();
        st.kept--;
        st.keptBytes -= old.bytes;
        st.spriteEvictions++;
      }
    }
    return s;
  }
  sprite(g: CanvasRenderingContext2D, s: Sprite, x: number, y: number) {
    const st = this.stats;
    st.sprites++;
    st.spritesBy[s.cls]++;
    if (s.fresh) s.fresh = false;
    else st.spriteHits++;
    s.used = st.frames;
    g.drawImage(s.img, x, y);
  }
  spriteBox(g: CanvasRenderingContext2D, s: Sprite, x: number, y: number, w: number, h: number) {
    const st = this.stats;
    st.sprites++;
    st.spritesBy[s.cls]++;
    if (s.fresh) s.fresh = false;
    else st.spriteHits++;
    s.used = st.frames;
    g.drawImage(s.img, x, y, w, h);
  }
  dots(g: CanvasRenderingContext2D, color: string, alpha: number, buf: Float64Array, n: number) {
    const st = this.stats;
    st.dots += n;
    st.dotGroups++;
    g.globalAlpha = alpha;
    g.fillStyle = color;
    g.beginPath();
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      const x = buf[j], y = buf[j + 1], size = buf[j + 2];
      if (buf[j + 3]) g.rect(x, y, size, size);
      else {
        g.moveTo(x + size, y);
        g.arc(x, y, size, 0, TAU);
      }
    }
    g.fill();
  }
  ctx() {
    this.stats.flushes++;
    return this.g!;
  }
  end() {
    if (!this.g) return;
    this.g = null;
    gauge?.(this.stats);
  }
}

/* the one Canvas 2D backend: its kept pictures are shared by every Renderer on the page, as the renderer's caches were */
export const canvasBackend: DrawBackend = new Canvas2dBackend();
/* the backend of the frame being drawn (a Renderer sets its own for its draw); the Canvas one between frames, for the
   art functions other pages call on their own canvases */
export let BE: DrawBackend = canvasBackend;
export const useBackend = (b: DrawBackend) => {
  BE = b;
};
