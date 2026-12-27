/* The chase camera's minimap (view3d.ts): a round top-down radar in a corner, turned so the way you face is up.
   Walls and floor come from the map's still picture, then the flags, powerup orbs and the balls you could see in 2D
   (the fair view: nobody beyond it, as the whole-map view hides others in live play). Flags past the rim sit on it,
   so you always know which way they are. */
import { elSize } from '../elSize';
interface MiniDraw {
  /* the radar's middle (your ball, or the one watched) and which way is up (radians, map frame) */
  cx: number;
  cy: number;
  heading: number;
  /* the layer in view (multi-layer maps), whose picture is drawn */
  layer: number;
  balls: { x: number; y: number; color: string; me: boolean; carrier: string | null }[];
  flags: { x: number; y: number; color: string; carried: boolean }[];
  orbs: { x: number; y: number; color: string }[];
  dpr: number;
}

/* tiles from the middle to the rim */
export const MINI_RANGE = 18;

/* The marks both minimaps draw (this radar and the 2D view's corner map, game/minimap2d.ts), in device pixels: a dot
   with a dark ring (balls, orbs) and a small pennant (flags). */
/* diamond: an enemy's dot with team marks on (Settings > Accessibility): a shape, not only a color */
export function miniDot(g: CanvasRenderingContext2D, x: number, y: number, rad: number, fill: string, dpr: number, ring = 'rgba(0,0,0,0.7)', diamond = false) {
  g.beginPath();
  if (diamond) {
    const d = rad * 1.25;
    g.moveTo(x, y - d);
    g.lineTo(x + d, y);
    g.lineTo(x, y + d);
    g.lineTo(x - d, y);
    g.closePath();
  } else g.arc(x, y, rad, 0, Math.PI * 2);
  g.fillStyle = fill;
  g.fill();
  g.lineWidth = Math.max(1, dpr);
  g.strokeStyle = ring;
  g.stroke();
}
export function miniFlag(g: CanvasRenderingContext2D, x: number, y: number, color: string, alpha: number, dpr: number) {
  g.save();
  g.translate(x, y);
  g.globalAlpha = alpha;
  g.fillStyle = color;
  g.strokeStyle = 'rgba(0,0,0,0.75)';
  g.lineWidth = Math.max(1, dpr);
  const s = 5 * dpr;
  g.beginPath();
  g.moveTo(-s * 0.6, s);
  g.lineTo(-s * 0.6, -s);
  g.lineTo(s, -s * 0.45);
  g.lineTo(-s * 0.6, s * 0.1);
  g.closePath();
  g.fill();
  g.stroke();
  g.restore();
}
/* a small copy of a map's still picture, made once per map and pack: up to 8 px a tile, the whole map within 1400 px */
function miniThumb(src: HTMLCanvasElement, mapW: number, mapH: number) {
  const px = Math.max(2, Math.min(8, Math.floor(1400 / Math.max(mapW, mapH))));
  const c = document.createElement('canvas');
  c.width = Math.max(1, mapW * px);
  c.height = Math.max(1, mapH * px);
  const g = c.getContext('2d')!;
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, c.width, c.height);
  return { c, px };
}

export class Minimap {
  readonly el: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  /* one small picture per layer */
  private thumbs: HTMLCanvasElement[] = [];
  private thumbPx = 1;
  constructor(parent: HTMLElement, before: Node | null) {
    this.el = document.createElement('canvas');
    this.el.className = 'v3d-minimap';
    this.el.setAttribute('aria-hidden', 'true');
    parent.insertBefore(this.el, before);
    this.g = this.el.getContext('2d')!;
  }
  /* a small copy of a layer's still picture, made once per map and pack */
  setThumb(layer: number, src: HTMLCanvasElement, mapW: number, mapH: number) {
    if (!layer) this.thumbs = [];
    const { c, px } = miniThumb(src, mapW, mapH);
    this.thumbs[layer] = c;
    this.thumbPx = px;
  }
  show(on: boolean) {
    this.el.style.display = on ? '' : 'none';
  }
  draw(o: MiniDraw) {
    const css = elSize(this.el).w || 160; /* (cached, not read each frame: game/elSize.ts) */
    const size = Math.round(css * o.dpr);
    if (this.el.width !== size) {
      this.el.width = size;
      this.el.height = size;
    }
    const g = this.g, r = size / 2, k = r / MINI_RANGE;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, size, size);
    g.save();
    g.beginPath();
    g.arc(r, r, r - 1, 0, Math.PI * 2);
    g.fillStyle = 'rgba(6,10,20,0.78)';
    g.fill();
    g.clip();
    /* world to radar: your spot in the middle, your heading pointing up */
    const rot = -o.heading - Math.PI / 2;
    const cos = Math.cos(rot), sin = Math.sin(rot);
    const to = (x: number, y: number) => {
      const dx = (x - o.cx) * k, dy = (y - o.cy) * k;
      return [r + dx * cos - dy * sin, r + dx * sin + dy * cos] as const;
    };
    const thumb = this.thumbs[o.layer] ?? this.thumbs[0];
    if (thumb) {
      g.save();
      g.translate(r, r);
      g.rotate(rot);
      g.scale(k / this.thumbPx, k / this.thumbPx);
      g.translate(-o.cx * this.thumbPx, -o.cy * this.thumbPx);
      g.globalAlpha = 0.9;
      g.imageSmoothingEnabled = true;
      g.drawImage(thumb, 0, 0);
      g.restore();
    }
    const dot = (x: number, y: number, rad: number, fill: string, ring?: string) => miniDot(g, x, y, rad, fill, o.dpr, ring);
    for (const p of o.orbs) {
      const [x, y] = to(p.x, p.y);
      dot(x, y, 2.6 * o.dpr, p.color);
    }
    const rim = r - 9 * o.dpr;
    for (const f of o.flags) {
      let [x, y] = to(f.x, f.y);
      const dx = x - r, dy = y - r, dl = Math.hypot(dx, dy);
      /* off the radar: pinned to the rim, pointing the way */
      if (dl > rim) {
        x = r + (dx / dl) * rim;
        y = r + (dy / dl) * rim;
      }
      miniFlag(g, x, y, f.color, f.carried ? 0.55 : 1, o.dpr);
    }
    for (const b of o.balls) {
      if (b.me) continue;
      const [x, y] = to(b.x, b.y);
      dot(x, y, 3.4 * o.dpr, b.color, b.carrier ?? 'rgba(0,0,0,0.7)');
      if (b.carrier) {
        g.lineWidth = 2 * o.dpr;
        g.strokeStyle = b.carrier;
        g.beginPath();
        g.arc(x, y, 6 * o.dpr, 0, Math.PI * 2);
        g.stroke();
      }
    }
    /* you: an arrow in the middle, pointing the way the camera looks */
    const me = o.balls.find((b) => b.me);
    g.save();
    g.translate(r, r);
    const s = 6 * o.dpr;
    g.beginPath();
    g.moveTo(0, -s * 1.3);
    g.lineTo(s, s);
    g.lineTo(0, s * 0.45);
    g.lineTo(-s, s);
    g.closePath();
    g.fillStyle = me?.color ?? '#ffffff';
    g.fill();
    g.lineWidth = 1.5 * o.dpr;
    g.strokeStyle = '#ffffff';
    g.stroke();
    if (me?.carrier) {
      g.strokeStyle = me.carrier;
      g.lineWidth = 2 * o.dpr;
      g.beginPath();
      g.arc(0, 0, s * 1.9, 0, Math.PI * 2);
      g.stroke();
    }
    g.restore();
    g.restore();
    /* the rim */
    g.beginPath();
    g.arc(r, r, r - 1, 0, Math.PI * 2);
    g.lineWidth = 2 * o.dpr;
    g.strokeStyle = 'rgba(255,255,255,0.22)';
    g.stroke();
  }
  dispose() {
    this.el.remove();
  }
}
