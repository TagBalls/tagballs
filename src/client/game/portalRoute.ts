import { teamCountFor } from '../../shared/fourTeams';
import { PORTAL_ROUTE_MAX, type Feature, type ParsedMap } from '../../shared/map';
import type { Rules } from '../../shared/rules';

/* Team's exit for a team index (1 to 4) at a portal of n exits: team - 1 wrapping past the exits, none or past 4 the
   first (portalroute.rs team_exit) */
function teamExit(team: number, n: number): number {
  return Number.isInteger(team) && team >= 1 && team <= 4 ? (team - 1) % n : 0;
}

export function routeExit(f: Feature, team: number, c: number, slot = 0): number | null {
  const n = f.exits?.length ?? 0;
  if (!f.route || n < 2 || n > PORTAL_ROUTE_MAX) return null;
  if (f.route === 'team') return teamExit(team, n);
  if (f.route === 'player') return (Number.isInteger(slot) && slot >= 0 ? slot : 0) % n;
  return (Number.isInteger(c) && c >= 0 ? c : 0) % n;
}

/* Team and Player route by the ball's ROUTING team and slot, set only when the ball is placed or reset (join, new game,
   respawn, team switch, takeover): a tag that moves a live ball to another team (Infection, freeze tag) changes neither,
   so no other ball can change your exit while your ball is alive (portalroute.rs routing_team). The players list says
   it: `team` (public) and `sl` [slot] (the ball's slot in its routing team; Player maps only), and `rt` while a
   tagged live ball still routes by the team it was placed with. A slot changes only with its own ball's reset or
   takeover, which restarts what the page predicts of it, so the latest list is the one to read (the slot-by-tick book is
   gone: it served a slot that changed under a live ball) */
/* portalroute.rs SLOT_CAP: slots are 0 to 63 in room, restore and page alike (a team holds at most 48 balls) */
const SLOT_CAP = 64;
export class RouteBook {
  private slot = new Map<number, number>();
  private rt = new Map<number, number>();
  /* a players list (or an init's): each ball's `sl` and `rt` */
  heard(players: readonly { id: number; sl?: unknown; rt?: unknown }[]) {
    for (const p of players) {
      const v = p.sl;
      if (Array.isArray(v) && Number.isInteger(v[0]) && v[0] >= 0 && v[0] < SLOT_CAP) this.slot.set(p.id, v[0] as number);
      else this.slot.delete(p.id);
      if (typeof p.rt === 'number' && Number.isInteger(p.rt)) this.rt.set(p.id, p.rt);
      else this.rt.delete(p.id);
    }
  }
  slotOf(id: number): number {
    return this.slot.get(id) ?? 0;
  }
  /* the team ball `id` routes by: `rt` while a tag keeps it, else `team` */
  teamOf(id: number, team: number): number {
    return this.rt.get(id) ?? team;
  }
  clear() {
    this.slot.clear();
    this.rt.clear();
  }
}

export class TurnCounts {
  private said = new Map<string, { t: number; c: number; b: number }[]>();
  private ahead = new Map<number, { id: number; seq: number; k: number }>();
  /* the tick of the snapshot prediction last restarted from (none yet: the earliest count) */
  private from = -Infinity;
  /* the init's feature states at its tick (welcome, rejoin, a spectator's join, a restore's welcome): every count from
     these */
  init(feats: readonly { c?: unknown }[], tick = -Infinity) {
    this.said.clear();
    this.ahead.clear();
    this.from = -Infinity;
    feats.forEach((f, i) => {
      if (!Array.isArray(f.c)) return;
      for (const e of f.c.slice(0, 256)) {
        if (Array.isArray(e) && Number.isInteger(e[0]) && Number.isInteger(e[1]) && e[1] > 0) this.said.set(`${i},${e[0]}`, [{ t: tick, c: e[1], b: e[1] }]);
      }
    });
  }
  /* a routed portal event from the room at `tick` (the first snapshot with the ball out has that tick): ball `id` at
     portal `from` took exit x, its count past it from that tick on */
  heard(from: number, id: number, x: number | undefined, tick: number) {
    if (typeof x !== 'number' || !Number.isInteger(x) || x < 0 || !Number.isFinite(tick)) return;
    const key = `${from},${id}`, h = this.said.get(key) ?? [];
    const last = h[h.length - 1];
    /* (an event older than one heard is never sent: kept in tick order anyway) */
    if (last && tick < last.t) return;
    h.push({ t: tick, c: x + 1, b: last ? last.c : 0 });
    if (h.length > 16) h.shift();
    this.said.set(key, h);
  }
  /* the room's count for ball `id` at portal fi as of tick t */
  private asOf(fi: number, id: number, t: number): number {
    const h = this.said.get(`${fi},${id}`);
    if (!h) return 0;
    let c = h[0].b;
    for (const e of h) {
      if (e.t > t) break;
      c = e.c;
    }
    return c;
  }
  /* prediction restarts from the snapshot of `tick`: counts as of it, every trip made ahead dropped (the replay finds
     each again) */
  rewind(tick: number) {
    this.from = tick;
    this.ahead.clear();
  }
  /* a snapshot prediction already matched (no replay) of `tick`, acking step `ack`: counts as of it, your trips at or
     before `ack` are in it (the room's own word on them heard first), later ones kept */
  seen(tick: number, ack: number) {
    this.from = tick;
    for (const [fi, a] of this.ahead) if (a.seq <= ack) this.ahead.delete(fi);
  }
  /* ball `id`'s count for a trip at step `seq`: your own trip made ahead at an earlier step since the last rewind, else
     the room's count as of the snapshot prediction runs from (a replay of a step that took a trip takes the same exit) */
  at(fi: number, id: number, seq: number): number {
    const a = this.ahead.get(fi);
    return a && a.id === id && a.seq < seq ? a.k + 1 : this.asOf(fi, id, this.from);
  }
  /* your ball `id`'s trip at step `seq` took exit k (made ahead of the room) */
  took(fi: number, id: number, seq: number, k: number) {
    this.ahead.set(fi, { id, seq, k });
  }
  swap(a: number, b: number, tick: number) {
    if (a === b || !Number.isFinite(tick)) return;
    const fis = new Set<string>();
    for (const k of this.said.keys()) {
      const [fi, id] = k.split(',');
      if (Number(id) === a || Number(id) === b) fis.add(fi);
    }
    for (const fi of fis) {
      const ca = this.asOf(Number(fi), a, tick), cb = this.asOf(Number(fi), b, tick);
      for (const [id, c, was] of [[a, cb, ca], [b, ca, cb]] as const) {
        const key = `${fi},${id}`, h = (this.said.get(key) ?? []).filter((e) => e.t < tick);
        h.push({ t: tick, c, b: was });
        this.said.set(key, h.slice(-16));
      }
    }
  }
  /* a new game: every count at 0 (the room's reset_game) */
  clear() {
    this.said.clear();
    this.ahead.clear();
  }
}

/* the renderer's portal picks input (render.ts DrawInput.routeHint): the teams the game plays, and your own ball's next
   exit index at a Turn or Player portal fi (missing: a spectator or a replay, none lit) */
export type RouteHint = { teams: number; next?: (fi: number) => number | null | undefined };

/* DrawInput.routeHint for the map shown, for the live page and the replay viewer alike: none on a map without a routed
   portal (looked at once a map), else the teams the game plays (its map and rules, read each frame) and `next`, your
   ball's next Turn exit (none for a spectator or a replay) */
export function routeHinter() {
  let at: ParsedMap | null | undefined = null;
  let now: RouteHint | undefined;
  return (m: ParsedMap | null | undefined, rules: Rules | undefined, next?: (fi: number) => number | null | undefined): RouteHint | undefined => {
    if (m !== at) {
      at = m;
      now = m?.features.some((f) => f.route) ? { teams: 2 } : undefined;
    }
    if (now && m) {
      now.teams = teamCountFor(m.def, rules);
      now.next = next;
    }
    return now;
  };
}
