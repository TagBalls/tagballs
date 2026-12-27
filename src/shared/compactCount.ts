
/* 1,234 */
export const fullCount = (n: number) => Math.max(0, Math.floor(n)).toLocaleString('en-US');

const UNITS: [number, string][] = [[1e9, 'B'], [1e6, 'M'], [1e3, 'k']];

/* 999, 1k, 1.1k, 12k, 1.2M */
export function fmtCount(n: number): string {
  const v = Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
  if (v < 1000) return String(v);
  for (let i = 0; i < UNITS.length; i++) {
    const [d, s] = UNITS[i];
    if (v < d) continue;
    /* tenths under 10 of the unit, wholes from there, rounded half up in whole numbers (no float drift) */
    const step = v < 10 * d ? 10 : 1;
    let k = Math.floor((v * step + d / 2) / d);
    /* never into the next unit: 999,999 is 999k (floored), not 1000k or 1M */
    if (k >= 1000 * step && i > 0) k = Math.floor((v * step) / d);
    const r = k / step;
    return `${r}${s}`;
  }
  return String(v);
}
