/* Chat bubbles over balls (shared/chatBubbles.ts says where they're on; pages/Play.tsx says which lines). Each line is
 a dark bubble with light text, readable on any floor. Several lines stack: the newest at the bottom with a small tail
 at the ball, older ones pushed up, each fading on its own timer. A bubble's text is wrapped and painted to its own
 small canvas once (again only if the screen's scale changes), so a frame is one drawImage per bubble. */
import { BUBBLE_STACK, bubbleMs } from '../../shared/chatBubbles';

const FONT_PX = 12;
const MAX_W = 176;
const MAX_LINES = 3;
const PAD_X = 8;
const PAD_Y = 5;
const LINE_H = 15;
const RADIUS = 8;
const TAIL = 5;
const GAP = 3;
const FADE_IN = 140;
const FADE_OUT = 500;
const font = (px: number) => `600 ${px}px "Inter Variable", system-ui, sans-serif`;

interface Bubble {
  text: string;
  /* the line's team color for a team line (its edge), else none */
  edge?: string;
  at: number;
  end: number;
  /* its bottom's height over the stack's base now (CSS px), eased toward its place */
  off: number;
  art?: { c: HTMLCanvasElement; w: number; h: number; dpr: number };
}

/* the words in lines that fit MAX_W, at most MAX_LINES, the last one cut with an ellipsis when there's more */
function wrap(g: CanvasRenderingContext2D, text: string): string[] {
  const w = (s: string) => g.measureText(s).width;
  const lines: string[] = [];
  let cur = '';
  for (let word of text.trim().split(/\s+/)) {
    const next = cur ? `${cur} ${word}` : word;
    if (w(next) <= MAX_W) {
      cur = next;
      continue;
    }
    if (cur) lines.push(cur);
    /* a word wider than a line: broken where it fills one */
    while (w(word) > MAX_W) {
      let n = word.length - 1;
      while (n > 1 && w(word.slice(0, n)) > MAX_W) n--;
      lines.push(word.slice(0, n));
      word = word.slice(n);
    }
    cur = word;
  }
  if (cur) lines.push(cur);
  if (lines.length <= MAX_LINES) return lines;
  /* text left over: the last line kept ends in an ellipsis */
  const out = lines.slice(0, MAX_LINES);
  let last = out[MAX_LINES - 1];
  while (last && w(`${last}…`) > MAX_W) last = last.slice(0, -1);
  out[MAX_LINES - 1] = `${last.trimEnd()}…`;
  return out;
}

function paint(b: Bubble, dpr: number) {
  const c = document.createElement('canvas');
  const g = c.getContext('2d')!;
  g.font = font(FONT_PX);
  const lines = wrap(g, b.text);
  const tw = Math.max(...lines.map((l) => g.measureText(l).width));
  const w = Math.ceil(tw + PAD_X * 2), h = lines.length * LINE_H + PAD_Y * 2;
  c.width = Math.ceil(w * dpr);
  c.height = Math.ceil(h * dpr);
  g.scale(dpr, dpr);
  g.beginPath();
  g.roundRect(0.75, 0.75, w - 1.5, h - 1.5, RADIUS);
  g.fillStyle = 'rgba(16,20,32,0.9)';
  g.fill();
  g.lineWidth = b.edge ? 1.5 : 1;
  g.strokeStyle = b.edge ?? 'rgba(255,255,255,0.28)';
  g.stroke();
  g.font = font(FONT_PX);
  g.fillStyle = '#f3f5fb';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  lines.forEach((l, i) => g.fillText(l, w / 2, PAD_Y + LINE_H * (i + 0.5) + 0.5));
  b.art = { c, w, h, dpr };
}

export class ChatBubbles {
  private stacks = new Map<number, { list: Bubble[]; last: number }>();
  /* the bubbles drawn last frame (ball id, text), for tests */
  drawn: { id: number; text: string; alpha: number; y: number }[] = [];

  get size() {
    return this.stacks.size;
  }
  has(id: number) {
    return this.stacks.has(id);
  }
  clear() {
    this.stacks.clear();
  }

  add(id: number, text: string, edge?: string, now = performance.now()) {
    if (!text.trim()) return;
    let s = this.stacks.get(id);
    if (!s) this.stacks.set(id, (s = { list: [], last: now }));
    /* past the cap: the oldest still up fades out quickly */
    const up = s.list.filter((b) => b.end - now > FADE_OUT);
    if (up.length >= BUBBLE_STACK) up[0].end = Math.min(up[0].end, now + 260);
    s.list.push({ text, edge, at: now, end: now + bubbleMs(text), off: 0 });
    if (s.list.length > BUBBLE_STACK + 2) s.list.shift();
  }

  /* drop the ones that ran out; call once a frame before drawing */
  prune(now: number) {
    for (const [id, s] of this.stacks) {
      s.list = s.list.filter((b) => b.end > now);
      if (!s.list.length) this.stacks.delete(id);
    }
  }

  /* one ball's stack, the tail's tip at (x, y) in device px */
  draw(g: CanvasRenderingContext2D, id: number, x: number, y: number, dpr: number, now: number, reduce = false) {
    const s = this.stacks.get(id);
    if (!s) return;
    const dt = Math.max(0, Math.min(0.1, (now - s.last) / 1000));
    s.last = now;
    const W = g.canvas.width;
    let target = TAIL;
    g.save();
    for (let i = s.list.length - 1; i >= 0; i--) {
      const b = s.list[i];
      if (b.end <= now) continue;
      if (!b.art || b.art.dpr !== dpr) paint(b, dpr);
      const art = b.art!;
      /* new bubbles start in place; older ones glide up to theirs */
      b.off = reduce || b.off === 0 ? target : b.off + (target - b.off) * (1 - Math.exp(-dt * 16));
      const age = now - b.at, left = b.end - now;
      const alpha = Math.max(0, Math.min(1, age / FADE_IN, left / FADE_OUT));
      const w = art.w * dpr, h = art.h * dpr;
      const bottom = y - b.off * dpr;
      const bx = Math.max(4 * dpr, Math.min(W - w - 4 * dpr, x - w / 2));
      g.globalAlpha = alpha;
      /* (at the ball's exact spot, so it glides with the ball and its tail) */
      g.drawImage(art.c, bx, bottom - h, w, h);
      /* the newest has the tail, pointing at the ball */
      if (i === s.list.length - 1) {
        const tx = Math.max(bx + RADIUS * dpr, Math.min(bx + w - RADIUS * dpr, x));
        g.beginPath();
        g.moveTo(tx - 4.5 * dpr, bottom - 1.2 * dpr);
        g.lineTo(x, y);
        g.lineTo(tx + 4.5 * dpr, bottom - 1.2 * dpr);
        g.closePath();
        g.fillStyle = 'rgba(16,20,32,0.9)';
        g.fill();
        g.strokeStyle = b.edge ?? 'rgba(255,255,255,0.28)';
        g.lineWidth = (b.edge ? 1.5 : 1) * dpr;
        g.beginPath();
        g.moveTo(tx - 4.5 * dpr, bottom - 0.6 * dpr);
        g.lineTo(x, y);
        g.lineTo(tx + 4.5 * dpr, bottom - 0.6 * dpr);
        g.stroke();
      }
      this.drawn.push({ id, text: b.text, alpha, y: bottom });
      target += art.h + GAP;
    }
    g.restore();
  }
}
