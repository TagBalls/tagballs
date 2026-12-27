/* The drawing of this copy's few ball patterns (shared/unlocksBase.ts SKINS). The running game's looks are drawn elsewhere
   and are not part of this copy. A pattern lies on the ball's surface and turns with it: `phase` is how far the ball has
   rolled, (ux, uy) the way it rolls. */
type V3 = readonly [number, number, number];

export function drawPlainSkin(g: CanvasRenderingContext2D, x: number, y: number, R: number, dark: string, skin: string, roll: { phase: number; ux: number; uy: number }) {
  const c = Math.cos(roll.phase), s = Math.sin(roll.phase), { ux, uy } = roll;
  /* a point on the ball, turned by the roll: where it is on the screen, and whether it faces us */
  const at = ([a, b, h]: V3) => {
    const along = a * c + h * s, up = h * c - a * s;
    return { px: x + R * (along * ux - b * uy), py: y + R * (along * uy + b * ux), up };
  };
  /* a closed line round the ball, filled where it faces us */
  const patch = (pts: V3[]) => {
    g.beginPath();
    for (const [i, p] of pts.map(at).entries()) {
      /* (a point on the far side is pushed out to the rim) */
      const dx = p.px - x, dy = p.py - y, d = Math.hypot(dx, dy) || 1, k = p.up < 0 ? R / d : 1;
      if (i) g.lineTo(x + dx * k, y + dy * k);
      else g.moveTo(x + dx * k, y + dy * k);
    }
    g.closePath();
    g.fill();
  };
  const circle = (r: number, h: number, n = 32): V3[] => Array.from({ length: n }, (_, i) => [r * Math.cos((i / n) * Math.PI * 2), r * Math.sin((i / n) * Math.PI * 2), h]);
  g.save();
  g.beginPath();
  g.arc(x, y, R, 0, Math.PI * 2);
  g.clip();
  g.fillStyle = dark;
  if (skin === 'cap') {
    if (c > -0.6) patch(circle(0.55, 0.835));
    if (c < 0.6) patch(circle(0.55, -0.835));
  } else if (skin === 'halves') {
    /* the half whose middle is `along` = 1 */
    patch(Array.from({ length: 33 }, (_, i): V3 => [0, Math.cos((i / 32) * Math.PI * 2), Math.sin((i / 32) * Math.PI * 2)]).filter((p) => at(p).up >= 0));
    if (s > 0) {
      g.beginPath();
      g.arc(x, y, R, Math.atan2(uy, ux) - Math.PI / 2, Math.atan2(uy, ux) + Math.PI / 2);
      g.fill();
    }
  } else if (skin === 'band') {
    /* a belt along the way it rolls */
    g.lineWidth = R * 0.42;
    g.strokeStyle = dark;
    g.beginPath();
    g.moveTo(x - ux * R, y - uy * R);
    g.lineTo(x + ux * R, y + uy * R);
    g.stroke();
  }
  g.restore();
}
