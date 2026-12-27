
/* Team names: an adjective and a plural noun, all plain words, no brands. */
const TEAM_ADJ = [
  'Crimson', 'Jade', 'Amber', 'Cobalt', 'Scarlet', 'Silver', 'Golden', 'Violet', 'Copper', 'Indigo', 'Coral', 'Ivory', 'Onyx', 'Teal',
  'Rusty', 'Frosty', 'Dusty', 'Sunny', 'Stormy', 'Misty', 'Lucky', 'Bouncy', 'Rolling', 'Spinning', 'Swift', 'Sly', 'Brave', 'Wild',
  'Midnight', 'Thunder', 'Velvet', 'Neon', 'Polar', 'Desert', 'Turbo', 'Mighty',
];
const TEAM_NOUN = [
  'Comets', 'Jets', 'Otters', 'Foxes', 'Falcons', 'Pebbles', 'Marbles', 'Rockets', 'Owls', 'Badgers', 'Hornets', 'Wolves', 'Ravens',
  'Herons', 'Lynxes', 'Moose', 'Penguins', 'Pumas', 'Sparrows', 'Squids', 'Yaks', 'Beetles', 'Geckos', 'Bison', 'Gophers', 'Ferrets',
  'Meteors', 'Orbits', 'Tides', 'Embers', 'Boulders', 'Cyclones', 'Acorns', 'Pickles', 'Dumplings', 'Waffles',
];

/* Splits players into `k` teams of `size` with close average ratings: shuffled (so equal ratings land anywhere), a snake
   draft by rating, then swaps between the highest and lowest team while that brings them closer. `fixed`: groups that
   stay together (signed-up teams, each at most `size`); they're the first teams, and the players fill the open seats,
   best first to the team with the lowest total, before the swaps (which never move a fixed player). */
export function formTeams<T extends { id: number; rating: number }>(players: T[], k: number, size: number, rand = Math.random, fixed: T[][] = []): T[][] {
  const pool = [...players];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  pool.sort((a, b) => b.rating - a.rating);
  const sum = (t: T[]) => t.reduce((a, p) => a + p.rating, 0);
  const locked = new Set(fixed.flat());
  const teams: T[][] = Array.from({ length: k }, (_, i) => [...(fixed[i] ?? [])]);
  if (!fixed.length) {
    pool.slice(0, k * size).forEach((p, i) => {
      const round = Math.floor(i / k), pos = i % k;
      teams[round % 2 ? k - 1 - pos : pos].push(p);
    });
  } else {
    for (const p of pool.slice(0, Math.max(0, k * size - locked.size))) {
      let best = -1;
      teams.forEach((t, i) => {
        if (t.length >= size) return;
        if (best < 0 || sum(t) < sum(teams[best]) || (sum(t) === sum(teams[best]) && t.length < teams[best].length)) best = i;
      });
      if (best < 0) break;
      teams[best].push(p);
    }
  }
  for (let guard = 0; guard < 500 && k > 1; guard++) {
    const sums = teams.map(sum);
    let hi = 0, lo = 0;
    sums.forEach((s, i) => {
      if (s > sums[hi]) hi = i;
      if (s < sums[lo]) lo = i;
    });
    const gap = sums[hi] - sums[lo];
    if (gap <= 0) break;
    let best: [number, number] | null = null, bestGap = gap;
    for (let i = 0; i < teams[hi].length; i++) {
      if (locked.has(teams[hi][i])) continue;
      for (let j = 0; j < teams[lo].length; j++) {
        if (locked.has(teams[lo][j])) continue;
        const d = teams[hi][i].rating - teams[lo][j].rating;
        const g = Math.abs(gap - 2 * d);
        if (d > 0 && g < bestGap - 1e-9) {
          bestGap = g;
          best = [i, j];
        }
      }
    }
    if (!best) break;
    const [i, j] = best;
    [teams[hi][i], teams[lo][j]] = [teams[lo][j], teams[hi][i]];
  }
  return teams;
}

/* k different team names */
export function teamNames(k: number, rand = Math.random): string[] {
  const out = new Set<string>();
  for (let guard = 0; out.size < k && guard < 5000; guard++) out.add(`${TEAM_ADJ[Math.floor(rand() * TEAM_ADJ.length)]} ${TEAM_NOUN[Math.floor(rand() * TEAM_NOUN.length)]}`);
  let n = 2;
  while (out.size < k) out.add(`Team ${n++}`);
  return [...out];
}
