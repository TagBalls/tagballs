/* Ball color styles (shared/ffaColors.ts BallStyle): gradients, metallic, neon and a slow hue shift, drawn from the
   style record, no images. Cheap enough for Chromebooks: every fill is a gradient made once per style and ball size in
   the ball's own coordinates (the ball is drawn translated), so a frame only reuses it; the hue shift makes a new one
   4 times a second, not every frame; the neon glow only where ball shadows are on. */
import { FFA_OWN, FFA_PALETTE, FFA_SAME, hsl, type FfaColor } from '../../shared/ffaColors';

/* the palette entry of a stand-in team with a style, else null (real teams, flat colors) */
export function styledColor(team: number): FfaColor | null {
  if (team < FFA_OWN || team >= FFA_SAME) return null;
  const c = FFA_PALETTE[(team - FFA_OWN) % FFA_PALETTE.length];
  return c.style ? c : null;
}

const fills = new Map<string, CanvasGradient>();
const FILLS_MAX = 256;
function cached(key: string, make: () => CanvasGradient) {
  let f = fills.get(key);
  if (!f) {
    if (fills.size >= FILLS_MAX) fills.delete(fills.keys().next().value!);
    f = make();
    fills.set(key, f);
  }
  return f;
}
/* the hue shift's color at time t (seconds), on a 0.25 s step: a full turn for a 360 span, else back and forth */
function hueAt(st: { from: number; span: number; speed: number }, t: number) {
  const q = Math.floor(t * 4) / 4;
  const h = st.span >= 360 ? st.from + ((q * st.speed) % 360) : st.from + st.span * 0.5 * (1 - Math.cos((q * st.speed * Math.PI) / st.span));
  return { step: Math.floor(t * 4), c: hsl(h, 0.85, 0.58), hi: hsl(h, 0.9, 0.78), lo: hsl(h, 0.8, 0.32) };
}

/* Fills the ball at (x, y) with its style (the gloss shading included); `glow`: the neon glow allowed here. */
export function fillStyled(g: CanvasRenderingContext2D, x: number, y: number, R: number, c: FfaColor, t: number, glow: boolean) {
  const st = c.style!;
  const r = Math.round(R * 1000);
  let f: CanvasGradient;
  if (st.k === 'grad') {
    f = cached(`${c.key}:${r}`, () => {
      const q = st.radial ? g.createRadialGradient(-R * 0.25, -R * 0.3, R * 0.05, 0, 0, R) : g.createLinearGradient(-R * 0.8, -R * 0.8, R * 0.8, R * 0.8);
      q.addColorStop(0, st.c1);
      q.addColorStop(1, st.c2);
      return q;
    });
  } else if (st.k === 'metal') {
    f = cached(`${c.key}:${r}`, () => {
      const q = g.createLinearGradient(-R, -R * 0.6, R, R * 0.6);
      q.addColorStop(0, c.dark);
      q.addColorStop(0.32, c.c);
      q.addColorStop(0.46, '#ffffff');
      q.addColorStop(0.58, c.c);
      q.addColorStop(1, c.dark);
      return q;
    });
  } else if (st.k === 'hue') {
    const h = hueAt(st, t);
    f = cached(`${c.key}:${r}:${h.step}`, () => {
      const q = g.createRadialGradient(-R * 0.35, -R * 0.4, R * 0.1, 0, 0, R);
      q.addColorStop(0, h.hi);
      q.addColorStop(0.6, h.c);
      q.addColorStop(1, h.lo);
      return q;
    });
  } else {
    /* neon: bright and flat in the middle */
    f = cached(`${c.key}:${r}`, () => {
      const q = g.createRadialGradient(-R * 0.3, -R * 0.35, R * 0.1, 0, 0, R);
      q.addColorStop(0, '#ffffff');
      q.addColorStop(0.35, c.c);
      q.addColorStop(1, c.c);
      return q;
    });
  }
  g.save();
  g.translate(x, y);
  if (st.k === 'neon' && glow) {
    g.shadowColor = c.c;
    g.shadowBlur = R * 1.4 * Math.abs(g.getTransform().a || 1);
  }
  g.fillStyle = f;
  g.beginPath();
  g.arc(0, 0, R, 0, Math.PI * 2);
  g.fill();
  if (st.k !== 'neon') {
    /* the ball's roundness over the style: light top left, shade at the edge */
    g.shadowBlur = 0;
    g.fillStyle = cached(`shade:${r}`, () => {
      const q = g.createRadialGradient(-R * 0.35, -R * 0.4, R * 0.1, 0, 0, R);
      q.addColorStop(0, 'rgba(255,255,255,0.28)');
      q.addColorStop(0.55, 'rgba(255,255,255,0)');
      q.addColorStop(1, 'rgba(0,0,0,0.32)');
      return q;
    });
    g.fill();
  }
  g.restore();
}

/* a swatch's CSS background for the picker and store cards */
export function styleCss(c: FfaColor): string {
  const st = c.style;
  if (!st) return c.c;
  if (st.k === 'grad') return st.radial ? `radial-gradient(circle at 40% 35%, ${st.c1}, ${st.c2})` : `linear-gradient(135deg, ${st.c1}, ${st.c2})`;
  if (st.k === 'metal') return `linear-gradient(120deg, ${c.dark}, ${c.c} 32%, #ffffff 46%, ${c.c} 58%, ${c.dark})`;
  if (st.k === 'hue') return st.span >= 360 ? 'conic-gradient(from 0deg, #ff4d5e, #ffd23f, #2ecc71, #38b6ff, #b46bff, #ff4d5e)' : `linear-gradient(135deg, ${hsl(st.from, 0.85, 0.6)}, ${hsl(st.from + st.span, 0.85, 0.6)})`;
  return `radial-gradient(circle at 40% 35%, #ffffff, ${c.c} 35%)`;
}
