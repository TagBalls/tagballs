/* Generated platformer courses (Phase 3 "Generated platformer runs"): a seeded gravity course built from pieces,
 left to right, with a start, checkpoints and a finish.

   daily-YYYY-MM-DD   the day's course, the same for everyone (UTC days); it has a board for that day (server/runs.ts)
   course-<seed>      a random one (the "Random course" button), endless and unranked

 The pieces only ever ask for what a ball can do on rolling gravity (a jump rises about 3.5 tiles, the air jump about
 as much again, top speed 6.5 tiles/s, slow to stop): spike pits 2 to 4 wide, steps up to 3, platforms 4 to 6 wide
 over spikes, a spike roof, a spring up a tall wall and a low-gravity hop over one. The finish is the blue flag beside the red one: grab blue and
 you're on red's flag, which captures, so the room times it like any gravity map (shared/runs.ts).

 Each day is also checked by the solver bot (server/runSolver.ts, scripts/tas.ts --daily): a day it can't finish moves
 to the next seed of that day (DAILY.r), and its time is shown as the time to beat. Days past the checked list use the
 first seed, which the pieces' limits keep finishable (scripts/runs-test.ts checks a run of seeds). */
import type { MapDef } from './map';
import { dayKey, weekKey } from './runs';
import DAILY_DATA from './maps/daily.json';

/* scripts/tas.ts --daily: per day, the seed step that was finishable (r) and the bot's time (ticks), for the map hash */
export const DAILY = DAILY_DATA as unknown as Record<string, { r: number; bot?: number; hash?: string }>;

export const DAILY_PREFIX = 'daily-';
const RANDOM_PREFIX = 'course-';
export const dailyId = (ms: number) => `${DAILY_PREFIX}${dayKey(ms)}`;
export const isDailyId = (id: string) => /^daily-\d{4}-\d{2}-\d{2}$/.test(id);
export const isRandomCourseId = (id: string) => /^course-[a-z0-9]{1,10}$/.test(id);
/* the weekly Gauntlet: a longer, harder course, one a week (UTC weeks from Monday; the id carries the Monday) */
const GAUNTLET_PREFIX = 'gauntlet-';
export const gauntletId = (ms: number) => `${GAUNTLET_PREFIX}${weekKey(ms).slice(1)}`;
export const isGauntletId = (id: string) => /^gauntlet-\d{4}-\d{2}-\d{2}$/.test(id);
export const isCourseId = (id: string) => isDailyId(id) || isRandomCourseId(id) || isGauntletId(id);
export const randomCourseId = (rand = Math.random) => `${RANDOM_PREFIX}${Math.floor(rand() * 2 ** 40).toString(36)}`;

/* a small seeded generator (mulberry32) */
export function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function seedOf(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function courseName(id: string) {
  if (isDailyId(id)) {
    const [, m, d] = id.slice(DAILY_PREFIX.length).split('-').map(Number);
    return `Daily course ${MONTHS[m - 1]} ${d}`;
  }
  if (isGauntletId(id)) {
    const [, m, d] = id.slice(GAUNTLET_PREFIX.length).split('-').map(Number);
    return `Gauntlet week of ${MONTHS[m - 1]} ${d}`;
  }
  return 'Random course';
}

const H = 22;
/* the lowest and highest the ground goes (the y of its top row) */
const LOW = H - 3, HIGH = 8;

type Piece = 'flat' | 'pit' | 'step' | 'drop' | 'platforms' | 'roof' | 'spring' | 'lowg';

interface CourseKnobs {
  pieces: [number, number];
  pit: [number, number];
  step: [number, number];
  plat: [number, number];
  /* pieces between checkpoints (at least) */
  cpEvery: number;
  /* more pits and platforms in the mix */
  extra?: boolean;
  /* no springs or low-gravity hops */
  plain?: boolean;
}
const DAILY_KNOBS: CourseKnobs = { pieces: [7, 10], pit: [2, 4], step: [1, 3], plat: [4, 6], cpEvery: 2 };
const GAUNTLET_KNOBS: CourseKnobs = { pieces: [13, 16], pit: [3, 4], step: [2, 4], plat: [3, 5], cpEvery: 3, extra: true };

/* The course for an id, or null if it isn't one. `r` picks another seed of the same day (the solver's reroll). */
export function buildCourse(id: string, r?: number, knobs?: CourseKnobs): MapDef | null {
  if (!isCourseId(id)) return null;
  const day = isDailyId(id) ? id.slice(DAILY_PREFIX.length) : '';
  /* the Gauntlet: more pieces, wider pits, higher steps (the air jump), narrower platforms, checkpoints further apart.
     (Every choice draws the same random numbers either way, so daily courses stay as they were.) */
  const K = knobs ?? (isGauntletId(id) ? GAUNTLET_KNOBS : DAILY_KNOBS);
  const step = r ?? (day ? DAILY[day]?.r ?? 0 : 0);
  const rand = seeded(seedOf(`${id}:${step}`));
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];
  const int = (a: number, b: number) => a + Math.floor(rand() * (b - a + 1));

  const cols: string[][] = [];
  const pieceOpts: NonNullable<MapDef['pieceOpts']> = {};
  /* a column: wall from the ground down, air above, a ceiling */
  const col = (ground: number) => {
    const c: string[] = Array.from({ length: H }, (_, y) => (y === 0 || y >= ground ? '#' : '.'));
    cols.push(c);
    return c;
  };
  let g = LOW;
  const flat = (n: number) => { for (let i = 0; i < n; i++) col(g); };

  /* the start: both spawns, a little run */
  col(1);
  flat(5);
  cols[2][g - 1] = 'r';
  cols[3][g - 1] = 'b';

  const n = int(K.pieces[0], K.pieces[1]);
  let last: Piece = 'flat', sinceCp = 0;
  for (let i = 0; i < n; i++) {
    /* a checkpoint every two or three pieces, on the ground where the next piece starts */
    if (sinceCp >= K.cpEvery && rand() < 0.7) {
      flat(1);
      cols[cols.length - 1][g - 1] = 'c';
      sinceCp = 0;
    }
    const options: Piece[] = ['pit', 'pit', 'step', 'drop', 'platforms', 'platforms', 'roof'];
    if (g >= 12 && !K.plain) options.push('spring', 'lowg');
    if (K.extra) options.push('platforms', 'pit');
    let p = pick(options);
    if (p === last && p !== 'pit') p = 'pit';
    if (p === 'drop' && g >= LOW - 1) p = 'step';
    if (p === 'step' && g <= HIGH + 1) p = 'drop';
    last = p;
    sinceCp++;
    switch (p) {
      case 'pit': {
        flat(2);
        const w = int(K.pit[0], K.pit[1]);
        for (let k = 0; k < w; k++) col(H - 1)[H - 2] = '*';
        flat(int(2, 3));
        break;
      }
      case 'step': {
        flat(2);
        g -= Math.min(int(K.step[0], K.step[1]), g - HIGH);
        flat(int(3, 4));
        break;
      }
      case 'drop': {
        flat(2);
        g += Math.min(int(2, 5), LOW - g);
        flat(int(2, 3));
        break;
      }
      case 'platforms': {
        /* a spike floor crossed on 2 or 3 platforms wide enough to land a rolling ball on, each within a tile of the
           last; the gaps are 2 or 3 */
        flat(2);
        const k = int(2, 3);
        let py = Math.max(HIGH + 2, Math.min(LOW - 2, g - int(0, 1)));
        for (let j = 0; j < k; j++) {
          for (let s = int(2, 3); s > 0; s--) col(H - 1)[H - 2] = '*';
          for (let s = int(K.plat[0], K.plat[1]); s > 0; s--) {
            const c = col(H - 1);
            c[H - 2] = '*';
            c[py] = '#';
          }
          if (j < k - 1) py = Math.max(HIGH + 2, Math.min(LOW - 2, py + int(-1, 1)));
        }
        for (let s = int(2, 3); s > 0; s--) col(H - 1)[H - 2] = '*';
        g = Math.max(g - 2, Math.min(LOW, py + int(0, 1)));
        flat(3);
        break;
      }
      case 'roof': {
        /* spikes three tiles over the ground: keep low, don't jump */
        flat(2);
        for (let s = int(4, 6); s > 0; s--) col(g)[g - 4] = '*';
        flat(2);
        break;
      }
      case 'spring': {
        /* a spring at the foot of a tall wall: it throws you up past the top, steer onto it */
        flat(3);
        const c = col(g);
        c[g - 1] = '5';
        g -= int(5, 7);
        flat(int(3, 4));
        break;
      }
      case 'lowg': {
        /* low gravity in front of a wall six high: one jump in it carries you over */
        flat(2);
        for (let k = 0; k < 3; k++) {
          const c = col(g);
          for (let y = g - 1; y >= Math.max(1, g - 9); y--) c[y] = ':';
        }
        g -= 6;
        flat(3);
        break;
      }
      default:
        flat(3);
    }
  }
  /* the finish: blue's flag, then red's: grabbing blue puts you on red, which captures */
  flat(3);
  col(g)[g - 1] = 'B';
  col(g)[g - 1] = 'R';
  flat(2);
  col(1);
  const W = cols.length;
  const tiles = Array.from({ length: H }, (_, y) => Array.from({ length: W }, (_, x) => (x === 0 || x === W - 1 ? '#' : cols[x][y])).join(''));
  /* the springs' and zones' settings (pieceOpts by "x,y"): a soft spring, the zones at a third of gravity */
  for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) {
    if (cols[x][y] === '5') pieceOpts[`${x},${y}`] = { k: 0.75 };
  }
  return {
    id,
    name: courseName(id),
    author: 'TagBalls',
    mode: 'ctf',
    gravity: 10,
    description: 'A generated course. Run to the end, grab the blue flag and you finish on the red one.',
    tiles,
    ...(Object.keys(pieceOpts).length ? { pieceOpts } : {}),
  };
}

