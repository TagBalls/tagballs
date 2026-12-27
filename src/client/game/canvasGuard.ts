
type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Skips = { n: number; first: number | null };

const MARK = '__tbArcGuard';

function skipped(r: number) {
  const g = globalThis as { __TB_ARC_SKIPS?: Skips };
  const s = (g.__TB_ARC_SKIPS ??= { n: 0, first: null });
  s.n++;
  if (s.first === null) {
    s.first = r;
    if (import.meta.env?.DEV) console.warn(`canvas arc skipped: radius ${r}`, new Error().stack);
  }
}

function guardArcs(proto: Ctx2D | undefined): void {
  if (!proto || (proto as unknown as Record<string, unknown>)[MARK]) return;
  const arc = proto.arc, ellipse = proto.ellipse;
  proto.arc = function (this: Ctx2D, x: number, y: number, r: number, a0: number, a1: number, ccw?: boolean) {
    if (!(r >= 0)) return skipped(r);
    arc.call(this, x, y, r, a0, a1, ccw);
  };
  proto.ellipse = function (this: Ctx2D, x: number, y: number, rx: number, ry: number, rot: number, a0: number, a1: number, ccw?: boolean) {
    if (!(rx >= 0 && ry >= 0)) return skipped(rx >= 0 ? ry : rx);
    ellipse.call(this, x, y, rx, ry, rot, a0, a1, ccw);
  };
  Object.defineProperty(proto, MARK, { value: true });
}

guardArcs(typeof CanvasRenderingContext2D !== 'undefined' ? CanvasRenderingContext2D.prototype : undefined);
guardArcs(typeof OffscreenCanvasRenderingContext2D !== 'undefined' ? OffscreenCanvasRenderingContext2D.prototype : undefined);
