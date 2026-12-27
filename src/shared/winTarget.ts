
export const WIN_TARGETS = [50, 55, 60, 65, 70, 75] as const;
export const DEFAULT_TARGET = 65;
/* the profile's Rolling 300 (server/history.ts statTables windows.rolling) */
export const ROLLING_K = 300;

export const isWinTarget = (v: unknown): v is number => typeof v === 'number' && (WIN_TARGETS as readonly number[]).includes(v);

/* a game's points: win 2, tie 1, loss 0 (result 1, 0, -1 as stored in game_players) */
const pts = (r: number) => (r > 0 ? 2 : r === 0 ? 1 : 0);

/* exact ceiling of a / b for whole numbers, b > 0 */
const ceilDiv = (a: number, b: number) => {
  const r = a % b;
  return (a - r) / b + (r > 0 ? 1 : 0);
};

/* all time: games G, wins and ties; P the target in percent (1 to 100). null: not reachable (P = 100 after a loss or tie) */
export function winsToAll(games: number, wins: number, ties: number, P: number): number | null {
  if (!(P > 0 && P <= 100)) return null;
  if (games <= 0) return 1;
  const w2 = 2 * wins + ties;
  if (P === 100) return w2 >= 2 * games ? 0 : null;
  const need = P * games - 50 * w2;
  return need <= 0 ? 0 : ceilDiv(need, 100 - P);
}

/* the rolling window of size K: `newest` the stored results newest first (1 win, 0 tie, -1 loss), any length (only the
   first K count). null: not reachable in this window */
export function winsToWindow(newest: readonly number[], P: number, K = ROLLING_K): number | null {
  if (!(P > 0 && P <= 100) || K <= 0) return null;
  const G = Math.min(newest.length, K);
  if (G === 0) return 1;
  /* prefix sums of points over the newest games */
  const pre = new Array<number>(G + 1);
  pre[0] = 0;
  for (let i = 0; i < G; i++) pre[i + 1] = pre[i] + pts(newest[i]);
  for (let n = 0; n <= K; n++) {
    const m = Math.min(G, K - n), size = n + m;
    /* rate = points / (2 size) >= P / 100 */
    if (size > 0 && 100 * (2 * n + pre[m]) >= 2 * P * size) return n;
  }
  return null;
}

/* the window's results as a short string for the wire, newest first: w win, t tie, l loss */
export const resultsCode = (rs: readonly number[]) => rs.map((r) => (r > 0 ? 'w' : r === 0 ? 't' : 'l')).join('');
export const resultsOf = (code: unknown): number[] => (typeof code === 'string' ? [...code.slice(0, ROLLING_K)].map((c) => (c === 'w' ? 1 : c === 't' ? 0 : -1)) : []);

/* the line for n: "5 more wins in a row", "1 more win", "There now", "Not reachable in this window" */
export function winsToText(n: number | null, rolling: boolean): string {
  if (n === null) return rolling ? 'Not reachable in this window' : 'Not reachable';
  if (n === 0) return 'There now';
  return `${n.toLocaleString('en-US')} more ${n === 1 ? 'win' : 'wins in a row'}`;
}
