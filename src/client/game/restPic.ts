/* (clientPerfLive.ts REST_PICS) a map part that moves now and then (a contraption, an elastic band) drawn from a picture
   while it rests: painted once it has stood still for REST_FRAMES frames at one scale, then one drawImage a frame until
   it moves or the scale changes, when it is drawn live again. A canvas drawn in software rasterised its paths (a plank's
   grain, a band's three strokes) every frame. The canvas is in tiles; the picture is drawn in its box in tiles. */
const REST_FRAMES = 2, EPS = 1e-3;
/* (a picture bigger than this is drawn live) */
const MAX_PX = 2_000_000;

interface Rest { S: number; a: number; b: number; c: number; d: number; still: number; pic: HTMLCanvasElement | null; x0: number; y0: number; w: number; h: number }

/* device px per tile of a context drawn in tiles (0: turned or skewed, no pictures) */
export function tileScale(g: CanvasRenderingContext2D): number {
  const m = g.getTransform();
  return m.b === 0 && m.c === 0 && m.a > 0 && m.a === m.d ? m.a : 0;
}

/* Draws `obj` from its picture (1), says it is to be painted now (2: restBuild), or says to draw it live this frame (0).
   (a, b, c, d): what it is drawn from (its pose), compared with the last frame's. */
export function restGet(g: CanvasRenderingContext2D, store: WeakMap<object, Rest>, obj: object, S: number, a: number, b: number, c: number, d: number): 0 | 1 | 2 {
  if (!(S > 0)) return 0;
  const e = store.get(obj);
  /* (a pose that moved less than EPS (a thousandth of a tile or a degree, a twentieth of a pixel at 50 px a tile) is the same:
     the prediction's replays move a resting body by float noise) */
  if (!e || e.S !== S || Math.abs(e.a - a) > EPS || Math.abs(e.b - b) > EPS || Math.abs(e.c - c) > EPS || e.d !== d) {
    if (e) {
      e.S = S;
      e.a = a;
      e.b = b;
      e.c = c;
      e.d = d;
      e.still = 0;
      e.pic = null;
    } else store.set(obj, { S, a, b, c, d, still: 0, pic: null, x0: 0, y0: 0, w: 0, h: 0 });
    return 0;
  }
  if (e.pic) {
    g.drawImage(e.pic, e.x0, e.y0, e.w, e.h);
    return 1;
  }
  /* (once only: the count goes on past the line, so a picture restBuild refused is not tried again until it moves) */
  return ++e.still === REST_FRAMES && typeof document !== 'undefined' ? 2 : 0;
}
/* After restGet said 2: paints the picture of the box (x0, y0)-(x1, y1) in tiles, all of its drawing inside it (paint
   draws it at its place on a context in tiles), and draws it; false: too big, to be drawn live (tried again once it moves) */
export function restBuild(g: CanvasRenderingContext2D, store: WeakMap<object, Rest>, obj: object, x0: number, y0: number, x1: number, y1: number, paint: (g: CanvasRenderingContext2D) => void): boolean {
  const e = store.get(obj);
  if (!e) return false;
  const S = e.S, pw = Math.ceil((x1 - x0) * S), ph = Math.ceil((y1 - y0) * S);
  if (pw < 1 || ph < 1 || pw * ph > MAX_PX) return false;
  const cv = document.createElement('canvas');
  cv.width = pw;
  cv.height = ph;
  const cg = cv.getContext('2d');
  if (!cg) return false;
  cg.scale(S, S);
  cg.translate(-x0, -y0);
  paint(cg);
  e.pic = cv;
  e.x0 = x0;
  e.y0 = y0;
  e.w = pw / S;
  e.h = ph / S;
  g.drawImage(cv, x0, y0, e.w, e.h);
  return true;
}
type RestStore = WeakMap<object, Rest>;
export const restStore = (): RestStore => new WeakMap<object, Rest>();
