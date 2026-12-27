/* The season chart's drawing numbers (ui/seasonChart.tsx), pure: scripts/ranked-season-chart-test.ts */
import { peakIndex, type SeasonChart as Chart } from '../../shared/rankedSeasonLive';
import { chartBandOf, chartBands, chartTierOf, rankedTierInfo, rankedTierRank } from '../../shared/rankedTiers';

export const SC_H = 160, SC_PAD = { l: 40, r: 14, t: 20, b: 22 };
const H = SC_H, PAD = SC_PAD;

/* the scale's round ends, about three ticks, each
   point's place, and where the peak's label goes so it never leaves the plot */
export function chartGeom(c: Chart, W: number) {
  const n = c.pts.length;
  let lo = Math.min(...c.pts), hi = Math.max(...c.pts);
  const pad = Math.max(10, (hi - lo) * 0.15);
  lo = Math.floor((lo - pad) / 25) * 25;
  hi = Math.ceil((hi + pad) / 25) * 25;
  const iw = W - PAD.l - PAD.r, ih = H - PAD.t - PAD.b;
  const x = (i: number) => PAD.l + (n === 1 ? iw / 2 : (i / (n - 1)) * iw);
  const y = (v: number) => PAD.t + ih - ((v - lo) / Math.max(1, hi - lo)) * ih;
  const step = [25, 50, 100, 200, 250, 500].find((s) => (hi - lo) / s <= 3) ?? 1000;
  const ticks: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) ticks.push(v);
  const d = c.pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p).toFixed(1)}`).join(' ');
  const pi = peakIndex(c);
  const peak = pi < 0 ? null : { i: pi, x: x(pi), y: y(c.pts[pi]), anchor: (x(pi) < PAD.l + 60 ? 'start' : x(pi) > W - PAD.r - 60 ? 'end' : 'middle') as 'start' | 'end' | 'middle' };
  /* (rank over time, NEXT-SLICES S4: the tier bands inside the scale, each its top and bottom in pixels and where its
     name goes, the name only where the band is tall enough to hold it; and each point where the line crosses into
     another band, up or down, from the point before it) */
  const tiers = chartBands();
  const bands = tiers.flatMap((t, k) => {
    const from = Math.max(lo, t.min), to = Math.min(hi, k + 1 < tiers.length ? tiers[k + 1].min : Infinity);
    if (!(from < to)) return [];
    const top = y(to), bottom = y(from);
    return [{ id: t.id, name: t.name, color: t.color, top, h: bottom - top, label: bottom - top >= BAND_LABEL_H ? (top + bottom) / 2 : null }];
  });
  const moves: { i: number; up: boolean; id: string; name: string; color: string }[] = [];
  const st = typeof c.tiers === 'string' && c.tiers.length === n ? c.tiers : null;
  for (let i = 1; i < n; i++) {
    if (st) {
      const a = chartTierOf(st[i - 1]), b = chartTierOf(st[i]), info = b ? rankedTierInfo(b.id) : undefined;
      if (a && b && info && a.id !== b.id && a.rule === b.rule) moves.push({ i, up: rankedTierRank(b.id) > rankedTierRank(a.id), id: info.id, name: info.name, color: info.color });
      continue;
    }
    const a = chartBandOf(c.pts[i - 1]), b = chartBandOf(c.pts[i]);
    if (a !== b) moves.push({ i, up: b > a, id: tiers[b].id, name: tiers[b].name, color: tiers[b].color });
  }
  return { lo, hi, x, y, ticks, d, peak, iw, bands, moves };
}
/* a band's name is drawn only when the band is at least this tall (px) */
const BAND_LABEL_H = 16;
