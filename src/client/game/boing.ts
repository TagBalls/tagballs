/* The boing's rate limit: one ball boings at most once in BOING_GAP.ball s (a ball held against a bouncy wall, or
   rolling and skipping along rubber, makes a fresh contact every few ticks), and boings from any balls at most once in
   BOING_GAP.any s (a crowd on a rubber wall is a boing at a time, never a buzz). sound.ts's shared hit gate (one hit in
   35 ms) still holds on top. Times in s (the audio clock). */
const BOING_GAP = { ball: 0.25, any: 0.07 } as const;
export class BoingGate {
  private at = new Map<number, number>();
  private last = -1e9;
  ok(who: number, now: number): boolean {
    if (now - this.last < BOING_GAP.any || now - (this.at.get(who) ?? -1e9) < BOING_GAP.ball) return false;
    this.last = now;
    if (this.at.size > 64) this.at.clear();
    this.at.set(who, now);
    return true;
  }
}

/* The boing's shape at a hit of strength s (0 to 1: the speed into the wall over 8 tiles/s, as the clank's): a slow roll
   a small, soft, short, higher boing; a fast hit a bigger, louder, longer, deeper one. f0 is the pitch it settles
   through (Hz); the note starts at f0 * dip.from, falls to f0 * dip.to within dip.t s, then springs back up to
   f0 * rise by the end, wobbling at `wob` Hz by `depth` (a fraction of f0) as the spring settles. */
export function boingShape(strength: number) {
  const k = Math.max(0.15, Math.min(1, strength));
  return {
    k,
    vol: 0.22 * (0.3 + 0.7 * k),
    dur: 0.2 + 0.3 * k,
    f0: 430 - 190 * k,
    dip: { from: 1.35, to: 0.8, t: 0.03 },
    rise: 1.12,
    wob: 15 + 5 * (1 - k),
    depth: 0.07 + 0.05 * k,
  };
}
