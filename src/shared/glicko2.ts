/* Glicko-2 (Mark Glickman, "Example of the Glicko-2 system", 2013), the ranked rating.
   Pure and deterministic: the same inputs give the same numbers. Ratings are on the usual 400 point scale; the centre
   only shifts the numbers (the update is the same for any centre), so `r` here can be 1000-based. The team step rates
   each player against the other side as one opponent: its average rating moved by the gap between the two sides'
   averages (so the expected result is team against team) with the other side's pooled RD; the player's own RD scales
   how far they move. Win, loss or tie only. */

export interface Glicko { r: number; rd: number; vol: number }
interface GlickoResult { r: number; rd: number; s: number }

/* Glicko-2 to Glicko scale */
const GLICKO_SCALE = 173.7178;
const EPS = 0.000001;
const MAX_ITER = 100;

const g = (phi: number) => 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI));
const expect = (mu: number, muJ: number, phiJ: number) => 1 / (1 + Math.exp(-g(phiJ) * (mu - muJ)));

/* one rating period: `me` against `games` (each opponent's r and rd, and my score: 1, 0.5 or 0). `tau` is the system
   constant (0.3 to 1.2; smaller: volatility changes less). No games: only the RD grows. `centre` is any fixed rating. */
function glickoRate(me: Glicko, games: readonly GlickoResult[], tau = 0.5, centre = 1500): Glicko {
  const mu = (me.r - centre) / GLICKO_SCALE;
  const phi = me.rd / GLICKO_SCALE;
  const sigma = me.vol;
  if (!games.length) return { r: me.r, rd: Math.sqrt(phi * phi + sigma * sigma) * GLICKO_SCALE, vol: sigma };
  let vInv = 0;
  let sum = 0;
  for (const o of games) {
    const muJ = (o.r - centre) / GLICKO_SCALE;
    const phiJ = o.rd / GLICKO_SCALE;
    const e = expect(mu, muJ, phiJ);
    const gj = g(phiJ);
    vInv += gj * gj * e * (1 - e);
    sum += gj * (o.s - e);
  }
  const v = 1 / vInv;
  const delta = v * sum;
  /* the new volatility: the Illinois algorithm on f (step 5) */
  const a = Math.log(sigma * sigma);
  const phi2 = phi * phi;
  const f = (x: number) => {
    const ex = Math.exp(x);
    const d = phi2 + v + ex;
    return (ex * (delta * delta - phi2 - v - ex)) / (2 * d * d) - (x - a) / (tau * tau);
  };
  let A = a;
  let B: number;
  if (delta * delta > phi2 + v) B = Math.log(delta * delta - phi2 - v);
  else {
    let k = 1;
    while (f(a - k * tau) < 0 && k < MAX_ITER) k++;
    B = a - k * tau;
  }
  let fA = f(A);
  let fB = f(B);
  for (let i = 0; Math.abs(B - A) > EPS && i < MAX_ITER; i++) {
    const C = A + ((A - B) * fA) / (fB - fA);
    const fC = f(C);
    if (fC * fB <= 0) {
      A = B;
      fA = fB;
    } else fA /= 2;
    B = C;
    fB = fC;
  }
  const vol = Math.exp(A / 2);
  const phiStar = Math.sqrt(phi2 + vol * vol);
  const phiNew = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  const muNew = mu + phiNew * phiNew * sum;
  return { r: muNew * GLICKO_SCALE + centre, rd: phiNew * GLICKO_SCALE, vol };
}

/* RD after `periods` rating periods with no games (time away), capped at `maxRd` */
export function glickoIdle(me: Glicko, periods: number, maxRd: number): number {
  if (periods <= 0) return Math.min(me.rd, maxRd);
  const phi = me.rd / GLICKO_SCALE;
  return Math.min(maxRd, Math.sqrt(phi * phi + periods * me.vol * me.vol) * GLICKO_SCALE);
}

interface TeamSeat extends Glicko { side: 0 | 1; s: number }

/* the two sides' terms every player in a match is rated with: each side's average rating and pooled RD */
function sideTerms(seats: readonly (Glicko & { side: 0 | 1 })[]): { m: [number, number]; rd: [number, number] } {
  const avg = (side: 0 | 1) => {
    const xs = seats.filter((p) => p.side === side);
    return xs.reduce((a, p) => a + p.r, 0) / xs.length;
  };
  const pooledRd = (side: 0 | 1) => {
    const xs = seats.filter((p) => p.side === side);
    return Math.sqrt(xs.reduce((a, p) => a + p.rd * p.rd, 0) / xs.length);
  };
  const m: [number, number] = [avg(0), avg(1)];
  if (!Number.isFinite(m[0]) || !Number.isFinite(m[1])) throw new Error('glickoMatch: a side with nobody');
  return { m, rd: [pooledRd(0), pooledRd(1)] };
}

/* one match between two sides: every player's new rating. Each player's own score `s` (a leaver's loss is theirs
   alone); the sides' averages include everyone who was in the match. */
export function glickoMatch(seats: readonly TeamSeat[], tau = 0.5): Glicko[] {
  const { m, rd } = sideTerms(seats);
  return seats.map((p) => {
    const other = p.side === 0 ? 1 : 0;
    return glickoRate(p, [{ r: p.r + (m[other] - m[p.side]), rd: rd[other], s: p.s }], tau);
  });
}

/* each side's expected score in that match (0..1), with the very terms glickoMatch rates by: every player on a side
   is rated against the other side's average moved by the gap, so the same expectation holds for each of them
   (glickoRate's E with the other side's pooled RD). The two need not add to exactly 1 when the RDs differ. */
export function glickoEdge(seats: readonly (Glicko & { side: 0 | 1 })[]): [number, number] {
  const { m, rd } = sideTerms(seats);
  return [expect(m[0] / GLICKO_SCALE, m[1] / GLICKO_SCALE, rd[1] / GLICKO_SCALE), expect(m[1] / GLICKO_SCALE, m[0] / GLICKO_SCALE, rd[0] / GLICKO_SCALE)];
}
