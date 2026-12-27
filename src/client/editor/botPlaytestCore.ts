/* Bot playtest, the part that plays: one headless bot-vs-bot game on a map (the Rust room in WebAssembly, the room the
   Dedicated servers run, its bots in the Rust brain in the same instance, stepped as fast as the CPU allows) and the
   numbers it gives. No DOM, no network: the editor runs it in a Web Worker
   (botPlaytest.worker.ts) and scripts/bot-playtest-test.ts runs it in Node. It never touches the quality score.

   What it measures, all from the room's own events and ball positions:
     caps, grabs, first grab and first cap, how long a carrier held the flag, pops by cause, powerups, boosts,
     bots that barely moved for STUCK_SECS (and where), a heatmap of where balls went, the reachable floor nobody
     touched, and red against blue. */
import type { MapDef } from '../../shared/map';
import { isDiagChar, isSolidChar, parseMap, type ParsedMap } from '../../shared/map';
import { PHYS, TEAM_BLUE, TEAM_RED, TICK_RATE } from '../../shared/constants';
import type { GameEvent } from '../../shared/protocol';
import { roomRsFailKind } from '../../server/rsRoomSource';
import { RS_MAP_ENGINE, RsMapEngine, RsRoom, rsBaseFor, rsBaseRefused, rsFeats, rsRoomWhy, type RsBall, type RsGameSpec } from '../../server/rsRoom';
import { cantLoadMsg, cantPlayMsg } from '../../shared/rustLocalOnly';
import { rustSimPlaytestBalls } from '../../shared/rustSimLive';
import { roomRsModule } from '../../server/rsRoomSource';

export interface PlaytestOptions {
  /* bots per team */
  size?: number;
  /* game length in simulated seconds (regular time only: the run stops at the buzzer) */
  seconds?: number;
  level?: 'trainee' | 'rookie' | 'regular' | 'elite' | 'expert';
  /* stop early after this much real time (ms), so a huge map can't run on and on */
  maxMs?: number;
}

export const PLAYTEST_DEFAULTS: Required<PlaytestOptions> = { size: 4, seconds: 180, level: 'expert', maxMs: 20_000 };

/* hazard: the hazards pack's (shared/traps.ts): lasers, spike traps, saws, crushers, broken floors */
type PopCause = 'tag' | 'spike' | 'bomb' | 'gate' | 'hazard' | 'other';

interface TeamStats { caps: number; grabs: number; pops: number }

interface StuckSpot {
  /* tile coordinates (the middle of the spot) */
  x: number;
  y: number;
  /* times a bot got stuck here, and the longest one (s) */
  times: number;
  longest: number;
}

interface DeadZone { x: number; y: number; cells: number }

export interface PlaytestResult {
  w: number;
  h: number;
  size: number;
  level: string;
  /* simulated seconds played, and how long it took (ms) */
  seconds: number;
  wallMs: number;
  /* stopped before the buzzer (out of time or cancelled) */
  cut: boolean;
  mode: string;
  /* what the map has, so a zero can be told apart from "there are none" */
  has: { flags: number; powerups: number; boosts: number; spikes: number; bombs: number; gates: number };
  red: TeamStats;
  blue: TeamStats;
  /* seconds after the start; null = never */
  firstGrab: number | null;
  firstCap: number | null;
  /* average seconds a carrier held a flag (to a cap or a pop); null = no holds */
  avgHold: number | null;
  holds: number;
  pops: Record<PopCause, number>;
  powerups: number;
  boosts: number;
  stuck: StuckSpot[];
  /* ball-samples per tile (row-major w*h), and the reachable floor mask (1 = reachable floor) */
  heat: number[];
  floor: number[];
  floorCells: number;
  unusedCells: number;
  /* open floor that can't be reached from a spawn or flag at all */
  walledOff: number;
  deadZones: DeadZone[];
  /* which room played it: always the Rust room (TS-OFF stage 5; the TypeScript room's path is gone) */
  on?: 'rust';
  gap?: string;
}

/* how long a bot has to stay inside STUCK_RADIUS tiles to count as stuck */
const STUCK_SECS = 6;
const STUCK_RADIUS = 1;
/* ...while the place it was heading for stayed at least this far away (tiles) */
const STUCK_WANT = 4;
const SAMPLE = 30; /* ticks between stuck samples (0.5 s) */
/* a pop this soon after a bomb or Rolling Bomb pushed you counts as the bomb's */
const BOMB_WINDOW = 60;

/* Floor a ball can roll on, reachable from the spawns, flags and goals (through portals). Spikes block the way;
   gates and corner pieces are passable but not counted as floor, since nobody can sit on them. With gravity, floor
   is only the open tiles just above something solid. */
function reachableFloor(m: ParsedMap) {
  const { w, h } = m;
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  const spike = new Uint8Array(w * h);
  for (const f of m.features) if (f.type === 'spike') spike[f.y * w + f.x] = 1;
  const open = (k: number) => !isSolidChar(m.grid[(k / w) | 0][k % w]) && !spike[k];
  const push = (k: number) => {
    if (!seen[k] && open(k)) { seen[k] = 1; stack.push(k); }
  };
  for (const f of m.features) if (f.type === 'spawn' || f.type === 'flag' || f.type === 'endzone' || f.type === 'rally' || f.type === 'egg') push(f.y * w + f.x);
  for (const z of m.def.spawnZones ?? []) if (z.x >= 0 && z.y >= 0 && z.x < w && z.y < h) push((z.y | 0) * w + (z.x | 0));
  while (stack.length) {
    const k = stack.pop()!;
    const x = k % w, y = (k / w) | 0;
    if (x > 0) push(k - 1);
    if (x < w - 1) push(k + 1);
    if (y > 0) push(k - w);
    if (y < h - 1) push(k + w);
    for (const fi of m.byCell[k] ?? []) {
      const to = m.features[fi].to;
      if (m.features[fi].type === 'portal' && to) push(to[1] * w + to[0]);
    }
  }
  const floor = new Uint8Array(w * h);
  let floorCells = 0, walledOff = 0;
  for (let k = 0; k < w * h; k++) {
    const c = m.grid[(k / w) | 0][k % w];
    if (isSolidChar(c) || isDiagChar(c) || spike[k] || m.byCell[k]?.some((i) => m.features[i].type === 'gate')) continue;
    /* with gravity, only what you can stand on: open air is passed through, not used */
    if (m.gravity) {
      const y = (k / w) | 0, below = y + 1 < h ? m.grid[y + 1][k % w] : '#';
      if (!isSolidChar(below) && !isDiagChar(below)) continue;
    }
    if (seen[k]) { floor[k] = 1; floorCells++; } else walledOff++;
  }
  return { floor, floorCells, walledOff };
}

/* Unused floor in connected patches, biggest first (only patches worth pointing at). */
function patches(w: number, h: number, floor: Uint8Array, heat: Uint32Array, min: number): DeadZone[] {
  const done = new Uint8Array(w * h);
  const out: DeadZone[] = [];
  for (let s = 0; s < w * h; s++) {
    if (done[s] || !floor[s] || heat[s]) continue;
    let n = 0, sx = 0, sy = 0;
    const stack = [s];
    done[s] = 1;
    while (stack.length) {
      const k = stack.pop()!;
      const x = k % w, y = (k / w) | 0;
      n++; sx += x; sy += y;
      for (const nk of [x > 0 ? k - 1 : -1, x < w - 1 ? k + 1 : -1, y > 0 ? k - w : -1, y < h - 1 ? k + w : -1]) {
        if (nk >= 0 && !done[nk] && floor[nk] && !heat[nk]) { done[nk] = 1; stack.push(nk); }
      }
    }
    if (n >= min) out.push({ x: Math.round(sx / n), y: Math.round(sy / n), cells: n });
  }
  return out.sort((a, b) => b.cells - a.cells).slice(0, 8);
}

/* What the counting reads of the room after each tick: the tick's events, each ball (a bot's route target cell and
   whether it plays defense: the Rust brain's) */
interface SeenBall { id: number; team: number; bot: boolean; alive: boolean; x: number; y: number; keys: number; carrying: number; route: number; defense: boolean }
interface Seen { tick: number; phase: string; flagLock: number; events: GameEvent[]; balls: SeenBall[] }

/* The game a playtest makes (room.ts's constructor is given these, so a draft's own game still goes over them) */
type PlaytestRoom = { id: string; code: string; isPrivate: true; name: string; map: MapDef; settings: Record<string, unknown> };

function rustRoomFor(game: PlaytestRoom, seed?: number, cant?: (why: string) => void, gap?: (why: string) => void): RsRoom | null {
  const mod = roomRsModule();
  if (!mod) return null;
  const no = (why: string) => {
    console.info(`Bot playtest can't run: ${why}`);
    cant?.(why);
    return null;
  };
  const s = (seed ?? 0) >>> 0 || ((crypto.getRandomValues(new Uint32Array(1))[0] >>> 0) || 1);
  /* (a room made outside GameHost has no region) */
  const spec: RsGameSpec = { map: game.map, isPrivate: true, asked: game.settings, name: game.name, id: game.id, code: game.code, region: '', seed: s, t0: Date.now() };
  const base = rsBaseFor(mod, spec);
  if (!base) return no('the room could not be set up');
  /* (the room's own gate refused the map, room.rs room_gate: not played, the one line) */
  if (rsBaseRefused(base)) return no(RS_MAP_ENGINE);
  const why = rsRoomWhy(game.map, base.settings as Record<string, unknown>, rsFeats(mod));
  if (why) {
    console.info(`Bot playtest on the Rust room without full support: ${why}`);
    gap?.(why);
  }
  try {
    /* (headless: nobody connects; the counting reads what was said, the events and the balls) */
    return new RsRoom(mod, { map: game.map, base, name: game.id, title: game.name, headless: true }, { seed: s });
  } catch (e) {
    if (e instanceof RsMapEngine) return no(RS_MAP_ENGINE);
    console.warn('The Rust room refused the playtest', e);
    return no('the room refused to start');
  }
}

/* One bot game on `def`. onProgress gets 0..1 now and then; stop() returning true ends it early (the result then
   covers the time played). Synchronous: in the browser, run it in a worker. `rsSeed` (tests): the Rust room's seed. */
export function runPlaytest(def: MapDef, opts: PlaytestOptions = {}, onProgress?: (p: number) => void, stop?: () => boolean, rsSeed?: number): PlaytestResult {
  const o = { ...PLAYTEST_DEFAULTS, ...opts };
  const t0 = performance.now();
  const game: PlaytestRoom = {
    id: 'playtest', code: 'playtest', isPrivate: true, name: 'Bot playtest', map: def,
    /* minutes may be a fraction; the room counts in ticks. No cap limit or mercy, so the whole time is played. */
    settings: { timeLimitMin: o.seconds / 60, capLimit: 0, mercy: 0, bots: false, botLevel: o.level, teamSize: Math.max(o.size, 1), flagReset: 0 },
  };
  let cant: string | null = null, gap: string | null = null;
  const rs = rustRoomFor(game, rsSeed, (why) => (cant = why), (why) => (gap = why));
  /* (nothing can play it: the page shows why. The module not in: its worker waited for it and tried once more) */
  if (!rs) throw new Error(cant !== null ? cantPlayMsg(cant) : cantLoadMsg(roomRsFailKind()));
  const m = parseMap(def);
  const { w, h } = m;
  for (let i = 0; i < o.size; i++) for (const team of [TEAM_RED, TEAM_BLUE] as const) rs.addBot(team);
  /* the host's start, the countdown skipped */
  rs.act({ a: 'go' });

  const count = (type: string) => m.features.filter((f) => f.type === type).length;
  const has = { flags: m.flags.length, powerups: count('powerup'), boosts: count('boost'), spikes: count('spike'), bombs: count('bomb'), gates: count('gate') };
  const red: TeamStats = { caps: 0, grabs: 0, pops: 0 }, blue: TeamStats = { caps: 0, grabs: 0, pops: 0 };
  const side = (team: number | undefined) => (team === TEAM_RED ? red : team === TEAM_BLUE ? blue : null);
  let balls: SeenBall[] = [];
  const teamOf = (id: number | undefined) => (id === undefined ? 0 : balls.find((b) => b.id === id)?.team ?? 0);
  const pops: Record<PopCause, number> = { tag: 0, spike: 0, bomb: 0, gate: 0, hazard: 0, other: 0 };
  let start = -1, firstGrab: number | null = null, firstCap: number | null = null, boosts = 0, holdTicks = 0, holds = 0;
  const grabAt = new Map<number, number>();
  /* ball id -> last tick a bomb or Rolling Bomb pushed it */
  const bombed = new Map<number, number>();
  const heat = new Uint32Array(w * h);
  const mark = (x: number, y: number) => {
    const tx = Math.floor(x), ty = Math.floor(y);
    if (tx >= 0 && ty >= 0 && tx < w && ty < h) heat[ty * w + tx]++;
  };
  /* stuck: recent positions per bot, and the open episode */
  const trail = new Map<number, [number, number, number, number][]>();
  const episodes: { x: number; y: number; ticks: number }[] = [];
  const open = new Map<number, { x: number; y: number; from: number }>();
  const ownBase = (team: number) => m.features.filter((f) => (f.type === 'flag' && f.team === team) || (f.type === 'spawn' && f.team === team) || (f.type === 'endzone' && f.team === team));
  const close = (id: number, t: number) => {
    const e = open.get(id);
    if (!e) return;
    open.delete(id);
    episodes.push({ x: e.x, y: e.y, ticks: t - e.from + STUCK_SECS * TICK_RATE });
  };

  /* every tick's events and balls, as the room is about to send them */
  const observe = (seen: Seen) => {
    const t = seen.tick;
    balls = seen.balls;
    if (start < 0 && seen.phase === 'playing') start = t;
    const counting = start >= 0 && (seen.phase === 'playing' || seen.phase === 'overtime');
    for (const e of seen.events) {
      if (!counting) break;
      const sec = (t - start) / TICK_RATE;
      if (e.k === 'grab') {
        side(teamOf(e.id))!.grabs++;
        grabAt.set(e.id, t);
        firstGrab ??= sec;
      } else if (e.k === 'cap') {
        const s = side(e.team);
        if (s) s.caps++;
        firstCap ??= sec;
        const g = grabAt.get(e.id);
        if (g !== undefined) { holdTicks += t - g; holds++; grabAt.delete(e.id); }
      } else if (e.k === 'pop') {
        if (e.cause === 'leave') continue;
        side(teamOf(e.id))!.pops++;
        const b = bombed.get(e.id);
        const cause: PopCause = b !== undefined && t - b <= BOMB_WINDOW ? 'bomb' : e.cause === 'tag' || e.cause === 'hunter' ? 'tag' : e.cause === 'spike' ? 'spike' : e.cause === 'gate' ? 'gate' : e.cause === 'blast' ? 'bomb' : e.cause === 'laser' || e.cause === 'trap' || e.cause === 'saw' || e.cause === 'crush' || e.cause === 'fall' ? 'hazard' : 'other';
        pops[cause]++;
        const g = grabAt.get(e.id);
        if (g !== undefined) { holdTicks += t - g; holds++; grabAt.delete(e.id); }
        close(e.id, t);
        trail.delete(e.id);
      } else if (e.k === 'boost') boosts++;
      else if (e.k === 'bomb' || e.k === 'blast') {
        const radius = e.k === 'bomb' ? PHYS.bombRadius : PHYS.blastRadius;
        for (const p of balls) if (p.alive && Math.hypot(p.x - e.x, p.y - e.y) < radius) bombed.set(p.id, t);
      }
    }
    if (counting) {
      const sampleStuck = (t - start) % SAMPLE === 0;
      for (const p of balls) {
        if (!p.alive) continue;
        const q = p;
        /* the tiles under the ball, not just its middle */
        if (t % 2 === 0) {
          const rr = PHYS.ballRadius * 0.8;
          mark(q.x - rr, q.y - rr);
          if (Math.floor(q.x + rr) !== Math.floor(q.x - rr)) mark(q.x + rr, q.y - rr);
          if (Math.floor(q.y + rr) !== Math.floor(q.y - rr)) {
            mark(q.x - rr, q.y + rr);
            if (Math.floor(q.x + rr) !== Math.floor(q.x - rr)) mark(q.x + rr, q.y + rr);
          }
        }
        if (!sampleStuck || !p.bot) continue;
        /* how far the bot still wants to go: the cell its route heads for (top-down maps), or, with gravity, whether
           it's pressing a direction at all */
        const goal = p.route;
        const want = m.gravity ? (p.keys & 15 ? 99 : 0) : goal >= 0 ? Math.hypot((goal % w) + 0.5 - q.x, ((goal / w) | 0) + 0.5 - q.y) : 0;
        /* jammed against other balls is a scrum, not the map */
        let crowd = 0;
        for (const o of balls) if (o !== p && o.alive && Math.hypot(o.x - q.x, o.y - q.y) < PHYS.ballRadius * 2 + 0.35) crowd = 1;
        const list = trail.get(p.id) ?? [];
        list.push([q.x, q.y, want, crowd]);
        const need = (STUCK_SECS * TICK_RATE) / SAMPLE + 1;
        if (list.length > need) list.shift();
        trail.set(p.id, list);
        const ep = open.get(p.id);
        if (ep) {
          if (Math.hypot(q.x - ep.x, q.y - ep.y) > STUCK_RADIUS * 2) close(p.id, t);
          continue;
        }
        /* waiting for a neutral flag to unlock is not being stuck */
        if (list.length < need || seen.flagLock > t) continue;
        const cx = list.reduce((a, s) => a + s[0], 0) / list.length, cy = list.reduce((a, s) => a + s[1], 0) / list.length;
        if (list.some((s) => Math.hypot(s[0] - cx, s[1] - cy) > STUCK_RADIUS)) continue;
        /* stuck means it wanted to be somewhere else the whole time: a bot waiting where it means to be (guarding,
           holding a button, lurking for a regrab) is doing its job */
        if (list.some((s) => s[2] < STUCK_WANT)) continue;
        if (list.filter((s) => s[3]).length * 2 >= list.length) continue;
        if (p.defense && p.carrying < 0 && ownBase(p.team).some((f) => Math.hypot(f.cx - cx, f.cy - cy) < 7)) continue;
        open.set(p.id, { x: cx, y: cy, from: t });
      }
    }
  };

  /* (the Rust room: its clock the game's, a tick every 1000/60 ms from now) */
  const ms0 = Date.now();
  let phase = 'warmup', powerupsNow = 0;
  /* (the balls read only on the ticks the counting looks at them: every other tick for the heatmap, the stuck
     samples, a bomb's push; the phase from the room's state messages; JSON both ways is most of a tick's cost) */
  let seenBalls: SeenBall[] = [], flagLock = 0;
  /* (the balls as bytes, room_balls: peek's numbers without its JSON, the records reused; off: the JSON) */
  const got: RsBall[] = [];
  const peekNow = rustSimPlaytestBalls.wanted()
    ? () => {
        const pk = rs.balls(got);
        flagLock = pk.flagLock;
        powerupsNow = pk.balls.reduce((a, p) => a + p.pu, 0);
        seenBalls = pk.balls.map((p) => ({ id: p.id, team: p.team, bot: p.bot, alive: p.alive && p.placed, x: p.x, y: p.y, keys: p.keys, carrying: p.carrying, route: p.route, defense: p.defense }));
      }
    : () => {
        const pk = rs.peek();
        flagLock = pk.flagLock;
        powerupsNow = pk.players.reduce((a, p) => a + p.pu, 0);
        seenBalls = pk.players.map((p) => ({ id: p.id, team: p.team, bot: p.bot, alive: p.alive && p.x !== null, x: p.x ?? 0, y: p.y ?? 0, keys: p.keys, carrying: p.carrying, route: p.route ?? -1, defense: !!p.defense }));
      };
  peekNow();
  const step = () => {
    const t = rs.step(ms0 + ((rs.tick + 1) * 1000) / TICK_RATE);
    const events: GameEvent[] = [];
    for (const x of rs.said()) {
      if (x.t === 'ev') events.push(...(x.ev as GameEvent[]));
      else if (x.t === 'state') phase = (x.state as { phase: string }).phase;
    }
    const s0 = start >= 0 ? start : phase === 'playing' ? t : -1;
    if (t % 2 === 0 || (s0 >= 0 && (t - s0) % SAMPLE === 0) || events.some((e) => e.k === 'bomb' || e.k === 'blast')) peekNow();
    observe({ tick: t, phase, flagLock, events, balls: seenBalls });
  };
  const phaseNow = () => phase;
  const powerupsOf = () => powerupsNow;
  const total = Math.round(o.seconds * TICK_RATE);
  /* the countdown tick, then regular time; never past the buzzer (no overtime) */
  const limit = total + 10;
  let n = 0, cut = false, endTick = 0;
  try {
    while (n < limit) {
      step();
      n++;
      if (start >= 0 && phaseNow() !== 'playing') break;
      if (n % 300 === 0) {
        onProgress?.(Math.min(1, n / total));
        if (stop?.() || performance.now() - t0 > o.maxMs) { cut = true; break; }
      }
    }
  } finally {
    /* (the Rust room's last tick and powerups read before it closes) */
    if (!rs.dead) {
      endTick = rs.tick;
      peekNow();
    }
    rs.close();
  }
  const played = start >= 0 ? Math.min(o.seconds, (endTick - start) / TICK_RATE) : 0;
  for (const id of [...open.keys()]) close(id, endTick);
  for (const [id, g] of grabAt) { holdTicks += endTick - g; holds++; grabAt.delete(id); }

  /* stuck episodes into spots: within 2 tiles is the same spot */
  const stuck: StuckSpot[] = [];
  for (const e of episodes) {
    const s = stuck.find((x) => Math.hypot(x.x - e.x, x.y - e.y) < 2);
    if (s) { s.times++; s.longest = Math.max(s.longest, e.ticks / TICK_RATE); }
    else stuck.push({ x: e.x, y: e.y, times: 1, longest: e.ticks / TICK_RATE });
  }
  for (const s of stuck) { s.x = Math.floor(s.x); s.y = Math.floor(s.y); s.longest = Math.round(s.longest); }
  stuck.sort((a, b) => b.times - a.times || b.longest - a.longest);

  const { floor, floorCells, walledOff } = reachableFloor(m);
  let unusedCells = 0;
  for (let k = 0; k < w * h; k++) if (floor[k] && !heat[k]) unusedCells++;
  const powerups = powerupsOf();
  onProgress?.(1);
  return {
    on: 'rust',
    ...(gap !== null ? { gap } : {}),
    w, h, size: o.size, level: o.level, seconds: Math.round(played), wallMs: Math.round(performance.now() - t0), cut, mode: def.mode,
    has, red, blue, firstGrab: firstGrab === null ? null : Math.round(firstGrab), firstCap: firstCap === null ? null : Math.round(firstCap),
    avgHold: holds ? Math.round((holdTicks / holds / TICK_RATE) * 10) / 10 : null, holds,
    pops, powerups, boosts, stuck: stuck.slice(0, 8),
    heat: Array.from(heat), floor: Array.from(floor), floorCells, unusedCells, walledOff,
    deadZones: patches(w, h, floor, heat, 4),
  };
}

/* ---------- reading the numbers ---------- */

export type Verdict = 'good' | 'ok' | 'bad' | 'none';
interface Reading { key: string; label: string; value: string; meaning: string; verdict: Verdict }

export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
const pct = (x: number) => `${Math.round(x * 100)}%`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/* What each number means and whether it looks good, OK or like a problem. The cut-offs come from bot games on the
   built-in maps (3 minutes, 4v4, Expert): those land on "good". */
export function readResult(r: PlaytestResult): Reading[] {
  const out: Reading[] = [];
  const caps = r.red.caps + r.blue.caps, grabs = r.red.grabs + r.blue.grabs;
  const per3 = (n: number) => (n * 180) / Math.max(30, r.seconds);
  const scoring = r.has.flags > 0 || r.mode === 'rally' || r.mode === 'egg';
  const word = r.mode === 'rally' || r.mode === 'egg' ? 'Goals' : 'Caps';
  out.push({
    key: 'caps', label: word, value: `${r.red.caps} to ${r.blue.caps}`,
    meaning: 'Red to blue. Expert bots defend hard, so a few is normal.',
    verdict: !scoring ? 'none' : per3(caps) >= 2 ? 'good' : caps >= 1 || (r.has.flags && per3(grabs) >= 6) ? 'ok' : 'bad',
  });
  if (r.has.flags) {
    out.push({
      key: 'grabs', label: 'Grabs', value: `${r.red.grabs} to ${r.blue.grabs}`,
      meaning: 'Flags taken. Few grabs means the flag is hard to get to.',
      verdict: per3(grabs) >= 8 ? 'good' : per3(grabs) >= 3 ? 'ok' : 'bad',
    });
    out.push({
      key: 'firstGrab', label: 'First grab', value: r.firstGrab === null ? 'Never' : clock(r.firstGrab),
      meaning: 'How long the run to the flag takes.',
      verdict: r.firstGrab === null ? 'bad' : r.firstGrab <= 30 ? 'good' : r.firstGrab <= 60 ? 'ok' : 'bad',
    });
  }
  if (scoring) {
    out.push({
      key: 'firstCap', label: r.has.flags ? 'First cap' : 'First goal', value: r.firstCap === null ? 'Never' : clock(r.firstCap),
      meaning: 'How long until someone scores.',
      verdict: r.firstCap !== null ? (r.firstCap <= 120 ? 'good' : 'ok') : r.has.flags && per3(grabs) >= 6 ? 'ok' : 'bad',
    });
  }
  if (r.has.flags) {
    out.push({
      key: 'hold', label: 'Flag held', value: r.avgHold === null ? 'No grabs' : `${r.avgHold.toFixed(1)} s`,
      meaning: 'Average time from grab to cap or pop. Very short means carriers get no chance.',
      verdict: r.avgHold === null ? 'none' : r.avgHold >= 2 ? 'good' : r.avgHold >= 1 ? 'ok' : 'bad',
    });
  }
  const popsAll = r.pops.tag + r.pops.spike + r.pops.bomb + r.pops.gate + r.pops.hazard + r.pops.other;
  const hazard = r.pops.spike + r.pops.gate + r.pops.hazard;
  out.push({
    key: 'pops', label: 'Pops', value: popsAll ? (['tag', 'spike', 'bomb', 'gate', 'hazard', 'other'] as PopCause[]).filter((c) => r.pops[c]).map((c) => `${r.pops[c]} ${c === 'tag' ? 'tags' : c === 'spike' ? 'spikes' : c === 'bomb' ? 'bombs' : c === 'gate' ? 'gates' : c === 'hazard' ? 'hazards' : 'other'}`).join(', ') : 'None',
    meaning: 'What popped balls. Spikes, gates and hazards doing most of it means the hazards are too tight.',
    verdict: !popsAll ? 'none' : hazard / popsAll > 0.6 ? 'bad' : hazard / popsAll > 0.35 ? 'ok' : 'good',
  });
  out.push({
    key: 'powerups', label: 'Powerups', value: r.has.powerups ? String(r.powerups) : 'None on map',
    meaning: 'Powerups picked up. Zero means they sit out of the way.',
    verdict: !r.has.powerups ? 'none' : r.powerups >= r.has.powerups ? 'good' : r.powerups > 0 ? 'ok' : 'bad',
  });
  out.push({
    key: 'boosts', label: 'Boosts', value: r.has.boosts ? String(r.boosts) : 'None on map',
    meaning: 'Boosts used. Bots take a boost when it points where they are going.',
    verdict: !r.has.boosts ? 'none' : r.boosts >= r.has.boosts ? 'good' : r.boosts > 0 ? 'ok' : 'bad',
  });
  const stuckTimes = r.stuck.reduce((a, s) => a + s.times, 0);
  out.push({
    key: 'stuck', label: 'Stuck bots', value: stuckTimes ? `${stuckTimes} near ${r.stuck.slice(0, 3).map((p) => `(${p.x}, ${p.y})`).join(', ')}${r.stuck.length > 3 ? '…' : ''}` : 'None',
    meaning: `A bot that barely moved for ${STUCK_SECS} s. Look for a tight corner or a dead end there.`,
    verdict: !stuckTimes ? 'good' : stuckTimes === 1 ? 'ok' : 'bad',
  });
  const unused = r.floorCells ? r.unusedCells / r.floorCells : 0;
  out.push({
    key: 'unused', label: 'Unused floor', value: r.floorCells ? pct(unused) : 'No floor',
    meaning: 'Reachable floor no ball touched. Large patches are dead space.',
    verdict: !r.floorCells ? 'none' : unused <= 0.2 ? 'good' : unused <= 0.4 ? 'ok' : 'bad',
  });
  if (r.walledOff) {
    out.push({
      key: 'walled', label: 'Walled off', value: plural(r.walledOff, 'tile'),
      meaning: 'Floor no team can reach at all. Not counted as unused.',
      verdict: r.walledOff > 20 ? 'bad' : 'ok',
    });
  }
  /* balance: only judged once there's enough to judge, since one short game is noisy */
  const capGap = Math.abs(r.red.caps - r.blue.caps);
  const grabShare = grabs ? r.red.grabs / grabs : 0.5;
  const enough = grabs >= 10 || caps >= 3;
  const lean = r.red.caps + r.red.grabs > r.blue.caps + r.blue.grabs ? 'red' : 'blue';
  out.push({
    key: 'balance', label: 'Balance', value: !scoring ? 'No flags' : !enough ? 'Too few to tell' : capGap <= 1 && Math.abs(grabShare - 0.5) <= 0.15 ? 'Even' : `Leans ${lean}`,
    meaning: 'Both teams play the same bots, so a big lean points at the map.',
    verdict: !scoring || !enough ? 'none' : capGap >= 4 || Math.abs(grabShare - 0.5) > 0.25 ? 'bad' : capGap >= 2 || Math.abs(grabShare - 0.5) > 0.15 ? 'ok' : 'good',
  });
  return out;
}

/* One or two plain sentences, e.g. "Red capped 3, Blue 2. First grab at 0:18. 12% of the floor went unused." */
export function summarize(r: PlaytestResult): string {
  const parts: string[] = [];
  const goals = r.mode === 'rally' || r.mode === 'egg';
  if (r.has.flags || goals) {
    const verb = goals ? 'scored' : 'capped';
    parts.push(r.red.caps + r.blue.caps === 0 ? `Nobody ${verb}.` : `Red ${verb} ${r.red.caps}, Blue ${r.blue.caps}.`);
  }
  if (r.has.flags) parts.push(r.firstGrab === null ? 'Nobody grabbed a flag.' : `First grab at ${clock(r.firstGrab)}.`);
  if (r.floorCells) parts.push(`${pct(r.unusedCells / r.floorCells)} of the floor went unused.`);
  const stuckTimes = r.stuck.reduce((a, s) => a + s.times, 0);
  if (stuckTimes) {
    const s = r.stuck[0];
    parts.push(stuckTimes === 1 ? `1 bot got stuck near (${s.x}, ${s.y}).` : `Bots got stuck ${stuckTimes} times, most near (${s.x}, ${s.y}).`);
  } else parts.push('No bot got stuck.');
  return parts.join(' ');
}
