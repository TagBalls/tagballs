/* Showboat clock: a flag carrier parked by their own cap spot with no enemy near gets a small timer over their ball
   that counts up, for everyone watching. Shared, so both sides run the identical rule: each client works it out from
   what it already knows (drawn ball positions, who carries which flag, the map) to draw the clock and the callouts,
   and the room (server/showboatTrack.ts) runs it on its own positions for the showboat achievements and records. It
   mirrors the capture rule in room.ts:
   - capture the flag: you carry the other team's flag, and your cap spot is your own flag's home tile;
   - neutral flag: you carry the neutral flag, and your cap spot is the end zone you score in (`goalZoneTeam`).
   Gravity, Rally and Eggball maps don't get one. */
import { TEAM_BLUE, TEAM_RED } from './constants';
import { charAt, goalZoneTeam, isDiagChar, isSolidChar, type ParsedMap } from './map';
import { BF_ALIVE } from './protocol';

export const SHOWBOAT = {
  /* ms before a run is measured from: none, it starts the moment you park (the clock over the ball waits for `show`) */
  grace: 0,
  show: 3000,
  /* ms the clock takes to fade in once it shows */
  showFade: 150,
  /* ms parked before it counts as a showboat: the center call, SHOWBOAT CAP and DENIED (a carrier rolling straight
     in to cap passes through the cap area and shouldn't set those off) */
  counts: 3000,
  /* tiles: an enemy this close is "near" */
  enemyRange: 6,
  /* ms an enemy must stay near to end it, so one grazing the edge doesn't blink it off */
  enemyHold: 500,
  /* tiles from the cap spot: start within `capNear`, end past `capLeave` */
  capNear: 3,
  capLeave: 3.5,
  /* ms an ended showboat is remembered for the cap or return that follows it */
  keep: 5000,
  /* ms a remembered one survives after its player stops carrying (a cap event and the snapshot can come in either order) */
  afterCarry: 1000,
};

export interface ShowboatWorld {
  now: number;
  map: ParsedMap | null;
  /* the game is live and the clock is on */
  live: boolean;
  balls: readonly { id: number; x: number; y: number; flags: number }[];
  /* flag feature index → carrier id */
  carriers: ReadonlyMap<number, number>;
  teamOf: (id: number) => number;
}

interface Run {
  flag: number;
  since: number;
  /* when an enemy came near (0 = none near) */
  enemyAt: number;
}

interface Ended {
  flag: number;
  ms: number;
  at: number;
  /* when they stopped carrying (0 = still carrying) */
  lostAt: number;
}

type Spot = { x0: number; y0: number; x1: number; y1: number };

export const showboatApplies = (m: ParsedMap | null) => !!m && (m.def.mode === 'ctf' || m.def.mode === 'nf') && !(m.gravity > 0);

/* where a team caps, as boxes in tiles: CTF the own flag's tile (its center), neutral flag every goal end zone tile */
export function capSpots(m: ParsedMap, team: number): Spot[] {
  if (m.def.mode === 'nf') {
    const goal = goalZoneTeam(m.def, team as 1 | 2);
    return m.features.filter((f) => f.type === 'endzone' && f.team === goal).map((f) => ({ x0: f.x, y0: f.y, x1: f.x + 1, y1: f.y + 1 }));
  }
  return m.flags.filter((f) => f.team === team).map((f) => ({ x0: f.cx, y0: f.cy, x1: f.cx, y1: f.cy }));
}

const distTo = (s: Spot, x: number, y: number) => Math.hypot(Math.max(s.x0 - x, 0, x - s.x1), Math.max(s.y0 - y, 0, y - s.y1));

const WALK_MAX = 6;
function walkField(m: ParsedMap, spots: Spot[]): Float32Array {
  const W = m.w, H = m.h, d = new Float32Array(W * H).fill(Infinity);
  const open = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && (() => { const c = charAt(m, x, y); return c !== ' ' && !isSolidChar(c) && !isDiagChar(c); })();
  const q: number[] = [];
  for (const s of spots) for (let y = Math.floor(s.y0); y <= Math.floor(Math.max(s.y0, s.y1 - 1e-6)); y++) for (let x = Math.floor(s.x0); x <= Math.floor(Math.max(s.x0, s.x1 - 1e-6)); x++) {
    if (!open(x, y)) continue;
    d[y * W + x] = 0;
    q.push(y * W + x);
  }
  /* small radius, so a simple relax-until-settled pass over a queue is plenty */
  for (let i = 0; i < q.length; i++) {
    const k = q[i], x = k % W, y = (k / W) | 0, dk = d[k];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = x + dx, ny = y + dy;
      if (!open(nx, ny) || (dx && dy && (!open(x + dx, y) || !open(x, y + dy)))) continue;
      const nd = dk + (dx && dy ? Math.SQRT2 : 1);
      const nk = ny * W + nx;
      if (nd < d[nk] && nd <= WALK_MAX) {
        d[nk] = nd;
        q.push(nk);
      }
    }
  }
  return d;
}

export const fmtShowboat = (ms: number) => {
  const t = Math.max(0, Math.floor(ms)), s = Math.floor(t / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}.${String(t % 1000).padStart(3, '0')}`;
};

export class Showboats {
  private runs = new Map<number, Run>();
  private ended = new Map<number, Ended>();
  private spotsFor: ParsedMap | null = null;
  private spots = new Map<number, Spot[]>();
  private walks = new Map<number, Float32Array>();

  private spotsOf(m: ParsedMap, team: number) {
    if (this.spotsFor !== m) {
      this.spotsFor = m;
      this.spots.clear();
      this.walks.clear();
    }
    let s = this.spots.get(team);
    if (!s) this.spots.set(team, (s = capSpots(m, team)));
    return s;
  }

  /* rolling distance from (x, y) to the team's cap spot: the walk field's tile, plus how far into that tile the
     straight line still is (so it agrees with the old straight distance where nothing is in the way) */
  private walkTo(m: ParsedMap, team: number, x: number, y: number) {
    const spots = this.spotsOf(m, team);
    let f = this.walks.get(team);
    if (!f) this.walks.set(team, (f = walkField(m, spots)));
    const tx = Math.floor(x), ty = Math.floor(y);
    if (tx < 0 || ty < 0 || tx >= m.w || ty >= m.h) return Infinity;
    const w = f[ty * m.w + tx];
    if (!Number.isFinite(w)) return Infinity;
    let straight = Infinity;
    for (const s of spots) straight = Math.min(straight, distTo(s, x, y));
    return Math.max(w, straight);
  }

  /* ms this run has been parked when it is showing, else -1 */
  private shownMs(r: Run, now: number) {
    const ms = now - r.since;
    return ms >= SHOWBOAT.grace ? ms : -1;
  }

  private end(id: number, now: number, carrying: boolean) {
    const r = this.runs.get(id);
    if (!r) return;
    this.runs.delete(id);
    const ms = this.shownMs(r, now);
    if (ms >= SHOWBOAT.counts) this.ended.set(id, { flag: r.flag, ms, at: now, lostAt: carrying ? 0 : now });
  }

  update(w: ShowboatWorld) {
    const { now, map } = w;
    if (!w.live || !showboatApplies(map)) {
      for (const id of [...this.runs.keys()]) this.end(id, now, false);
      this.forget(now, w.carriers);
      return;
    }
    const m = map!;
    const nf = m.def.mode === 'nf';
    const ball = new Map<number, (typeof w.balls)[number]>();
    const present = new Set<number>();
    for (const b of w.balls) {
      present.add(b.id);
      if (b.flags & BF_ALIVE) ball.set(b.id, b);
    }
    const carrying = new Map<number, number>();
    for (const [flag, id] of w.carriers) carrying.set(id, flag);
    /* a carrier whose ball isn't in the snapshot at all is cloaked and hidden from us (a popped ball is still sent):
       their run carries on untouched until we see them again */
    const hidden = (id: number) => !present.has(id);
    /* runs whose player dropped, capped or popped */
    for (const [id, r] of this.runs) if (carrying.get(id) !== r.flag || (!ball.has(id) && !hidden(id))) this.end(id, now, false);
    for (const [id, flag] of carrying) {
      if (hidden(id)) continue;
      const b = ball.get(id);
      const team = w.teamOf(id);
      const ft = m.features[flag]?.team ?? -1;
      /* capture the flag: you can only cap with your own flag home, so waiting while it's out isn't showboating */
      const ownOut = !nf && m.features.some((f, i) => f.type === 'flag' && f.team === team && w.carriers.has(i));
      const fits = !!b && (team === TEAM_RED || team === TEAM_BLUE) && (nf ? ft === 0 : ft !== 0 && ft !== team) && !ownOut;
      if (!fits) {
        this.end(id, now, true);
        continue;
      }
      /* by rolling distance: the other side of a wall from the cap spot doesn't count */
      const near = this.walkTo(m, team, b!.x, b!.y);
      let enemy = false;
      for (const o of ball.values()) {
        const ot = w.teamOf(o.id);
        if ((ot === TEAM_RED || ot === TEAM_BLUE) && ot !== team && Math.hypot(o.x - b!.x, o.y - b!.y) <= SHOWBOAT.enemyRange) {
          enemy = true;
          break;
        }
      }
      const r = this.runs.get(id);
      if (!r) {
        if (near <= SHOWBOAT.capNear && !enemy) {
          this.runs.set(id, { flag, since: now, enemyAt: 0 });
          this.ended.delete(id);
        }
        continue;
      }
      if (near > SHOWBOAT.capLeave) {
        this.end(id, now, true);
        continue;
      }
      if (!enemy) r.enemyAt = 0;
      else if (!r.enemyAt) r.enemyAt = now;
      else if (now - r.enemyAt >= SHOWBOAT.enemyHold) this.end(id, now, true);
    }
    this.forget(now, w.carriers);
  }

  private forget(now: number, carriers: ReadonlyMap<number, number>) {
    for (const [id, e] of this.ended) {
      if (carriers.get(e.flag) !== id) e.lostAt ||= now;
      if (now - e.at > SHOWBOAT.keep || (e.lostAt && now - e.lostAt > SHOWBOAT.afterCarry)) this.ended.delete(id);
    }
  }

  /* the clocks showing now: player id → ms parked */
  view(now: number) {
    const out = new Map<number, number>();
    for (const [id, r] of this.runs) {
      const ms = this.shownMs(r, now);
      if (ms >= 0) out.set(id, ms);
    }
    return out;
  }

  /* `id` just capped: how long they showboated first (ms), once, or null */
  capped(id: number, now: number): number | null {
    const r = this.runs.get(id);
    const live = r ? this.shownMs(r, now) : -1;
    this.runs.delete(id);
    const e = this.ended.get(id);
    this.ended.delete(id);
    /* under SHOWBOAT.counts it was a carrier rolling in to cap, not a showboat */
    if (live >= 0) return live >= SHOWBOAT.counts ? live : null;
    return e && now - e.at <= SHOWBOAT.keep ? e.ms : null;
  }

  /* `flag` was returned or taken: whose showboat that ended and how long it ran, once, or null */
  lost(flag: number, now: number): { id: number; ms: number } | null {
    for (const [id, r] of this.runs) {
      if (r.flag !== flag) continue;
      const ms = this.shownMs(r, now);
      this.runs.delete(id);
      if (ms >= SHOWBOAT.counts) return { id, ms };
    }
    for (const [id, e] of this.ended) {
      if (e.flag !== flag) continue;
      this.ended.delete(id);
      if (now - e.at <= SHOWBOAT.keep) return { id, ms: e.ms };
    }
    return null;
  }

  /* nothing running or remembered: an update with no carriers would do nothing */
  idle() {
    return !this.runs.size && !this.ended.size;
  }

  clear() {
    this.runs.clear();
    this.ended.clear();
  }
}
