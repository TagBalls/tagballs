
export const STACK = {
  /* the ball's edge (or a ring round it) to the first row, tiles */
  pad: 0.07,
  /* between rows, tiles */
  gap: 0.05,
  /* the smallest dot radius on screen, CSS px */
  minDotPx: 1.5,
  /* the smallest space between two marks on screen, CSS px */
  minGapPx: 1.5,
  hintOut: 0.08,
  hintLen: 0.28,
  hintHalf: 0.13,
  hintLine: 0.06,
  /* how far the hint moves out per try */
  hintStep: 0.03,
};

type StackKind = 'jumps' | 'triple' | 'dash' | 'blink' | 'meter' | 'tag';

/* each dot row's look: dot radius, center to center, the stroke round each dot (half its width counts) */
const DOTS = {
  jumps: { r: 0.075, gap: 0.22, line: 0.022 },
  triple: { r: 0.06, gap: 0.2, line: 0.015 },
  dash: { r: 0.05, gap: 0.16, line: 0 },
  blink: { r: 0.05, gap: 0.16, line: 0 },
} as const;
/* the meters: width and height, tiles */
export const METER = { w: 1.1, h: 0.1 };
const MAX_ROWS = 10;

export class BallStack {
  /* rows in order: kind, count of dots (0 for bars), dot radius and center step (dots), center y, half width and half
     height of the row's box (dots: to the outer edge of the stroke) */
  n = 0;
  readonly kind: StackKind[] = new Array(MAX_ROWS).fill('dash');
  readonly count = new Float64Array(MAX_ROWS);
  readonly r = new Float64Array(MAX_ROWS);
  readonly step = new Float64Array(MAX_ROWS);
  readonly cy = new Float64Array(MAX_ROWS);
  readonly hw = new Float64Array(MAX_ROWS);
  readonly hh = new Float64Array(MAX_ROWS);
  /* where the next row would start (tiles below the center) */
  next = 0;
  /* tiles per CSS pixel at this zoom */
  unit = 0;
  /* the ball's drawn radius and the ring round it (0: none), as begin was given them */
  R = 0;
  ring = 0;

  /* a new ball: R its drawn radius, unit tiles per CSS pixel, ring the outer edge of a ring drawn round it (0: none) */
  begin(R: number, unit: number, ring = 0) {
    this.n = 0;
    this.R = R;
    this.ring = ring;
    this.unit = unit;
    this.next = Math.max(R, ring) + Math.max(STACK.pad, STACK.minGapPx * unit);
    return this;
  }

  private gapAfter() {
    return Math.max(STACK.gap, STACK.minGapPx * this.unit);
  }

  /* a row of `count` dots (count > 0); returns its index, or -1 when it isn't added */
  dots(kind: 'jumps' | 'triple' | 'dash' | 'blink', count: number) {
    if (!(count > 0) || this.n >= MAX_ROWS) return -1;
    const d = DOTS[kind];
    const r = Math.max(d.r, STACK.minDotPx * this.unit);
    const half = r + d.line / 2;
    const step = Math.max(d.gap, 2 * half + STACK.minGapPx * this.unit);
    const i = this.n++;
    this.kind[i] = kind;
    this.count[i] = count;
    this.r[i] = r;
    this.step[i] = step;
    this.hw[i] = ((count - 1) * step) / 2 + half;
    this.hh[i] = half;
    this.cy[i] = this.next + half;
    this.next = this.cy[i] + half + this.gapAfter();
    return i;
  }

  /* a bar or tag, w by h tiles; returns its index */
  bar(kind: 'meter' | 'tag', w: number, h: number) {
    if (this.n >= MAX_ROWS) return -1;
    const i = this.n++;
    this.kind[i] = kind;
    this.count[i] = 0;
    this.r[i] = 0;
    this.step[i] = 0;
    this.hw[i] = w / 2;
    this.hh[i] = h / 2;
    this.cy[i] = this.next + h / 2;
    this.next = this.cy[i] + h / 2 + this.gapAfter();
    return i;
  }

  
  /* the top of row i (tiles below the center) */
  top(i: number) {
    return this.cy[i] - this.hh[i];
  }

  /* how far out the dash hint's base goes for a dash at `ang` (radians, 0 right, PI/2 down): the usual distance,
     or out along its line until its box clears every row */
  hintOut(ang: number) {
    const c = Math.cos(ang), s = Math.sin(ang);
    let r0 = this.R + STACK.hintOut;
    /* (past the last row it is always clear: at most a few hundred cheap tries, for your ball only) */
    for (let k = 0; k < 400; k++) {
      if (!this.hits(c, s, r0)) return r0;
      r0 += STACK.hintStep;
    }
    return r0;
  }

  /* the hint's box with its base at r0, its rim included (out: [x0, y0, x1, y1]) */
  hintBox(ang: number, r0: number, out: Float64Array | number[]) {
    const c = Math.cos(ang), s = Math.sin(ang), r1 = r0 + STACK.hintLen, w = STACK.hintHalf, e = STACK.hintLine / 2;
    const tx = c * r1, ty = s * r1, ax = c * r0 - s * w, ay = s * r0 + c * w, bx = c * r0 + s * w, by = s * r0 - c * w;
    out[0] = Math.min(tx, ax, bx) - e;
    out[1] = Math.min(ty, ay, by) - e;
    out[2] = Math.max(tx, ax, bx) + e;
    out[3] = Math.max(ty, ay, by) + e;
    return out;
  }

  private box = new Float64Array(4);
  private hits(c: number, s: number, r0: number) {
    const b = this.hintBox(Math.atan2(s, c), r0, this.box);
    for (let i = 0; i < this.n; i++) {
      if (b[2] <= -this.hw[i] || b[0] >= this.hw[i]) continue;
      if (b[3] <= this.cy[i] - this.hh[i] || b[1] >= this.cy[i] + this.hh[i]) continue;
      return true;
    }
    return false;
  }
}
