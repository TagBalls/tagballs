export function replayLeft(into: number, hold: number, total: number): number | null {
  if (!(into >= hold) || into >= total) return null;
  return Math.max(1, Math.ceil((total - into) / 1000));
}
export const replayLabel = (left: number) => `Replay · ${left} s`;
