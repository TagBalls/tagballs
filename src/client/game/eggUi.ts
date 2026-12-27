/* Eggball helpers on the game page: the lineup card's rows before kickoff, the call for
   a pass, and the aim line. Plain logic, no drawing (eggUiArt.ts draws, eggLineup.tsx is the card), so the tests
   (scripts/egg-ui-test.ts) run it in Node.

   The call travels as team chat with one fixed English line (CALL_TEXT): the room sends team chat to the sender's team
   only (server-rs chat.rs: never opponents, never spectators), every server today relays it, and a page without this
   code shows it as an ordinary team chat line. This page shows a marker instead of the line. */
import { TEAM_BLUE, TEAM_RED, TEAM_SPEC } from '../../shared/constants';
import type { PlayerInfo } from '../../shared/protocol';

type Pos = { x: number; y: number };

/* ---------- the lineup card ---------- */

/* the rows the card shows a side: 6 a side in public games; custom games go to 8, past that "+N" */
const LINEUP_MAX = 8;
/* (user: the account name, a person's only: the ranked matchup's rows are put on theirs by it) */
/* (level: a registered person's degree, absent when they hide it; tt: their team tag, as the scoreboard shows them) */
export interface LineupRow { id: number; name: string; flair: string | null; skin: string; bot: boolean; botLevel?: PlayerInfo['botLevel']; you: boolean; team: number; title?: string; standFor?: string; user?: string; level?: number; tt?: PlayerInfo['tt'] }
interface Lineup { red: LineupRow[]; blue: LineupRow[]; more: [number, number]; compact: boolean }

/* both sides in join order (the room's ids), people before bots, your row marked; spectators and queued players left out */
export function lineupRows(players: Iterable<PlayerInfo>, you: number): Lineup {
  const list = [...players];
  const side = (t: number) => {
    const all = list.filter((p) => p.team === t && !p.queued).sort((a, b) => Number(a.bot) - Number(b.bot) || a.id - b.id);
    return { rows: all.slice(0, LINEUP_MAX).map((p): LineupRow => ({ id: p.id, name: p.name, flair: p.flair, skin: p.skin, bot: p.bot, botLevel: p.botLevel, you: p.id === you, team: t, title: p.title, standFor: p.standFor, ...(p.user && !p.bot ? { user: p.user } : {}), ...(!p.bot && p.registered && !p.hideLevel && p.level > 0 ? { level: p.level } : {}), ...(!p.bot && p.tt ? { tt: p.tt } : {}) })), more: Math.max(0, all.length - LINEUP_MAX) };
  };
  const r = side(TEAM_RED), b = side(TEAM_BLUE);
  return { red: r.rows, blue: b.rows, more: [r.more, b.more], compact: Math.max(r.rows.length, b.rows.length) > 6 };
}

/* the matchup panel (eggLineup.tsx) shows while the start countdown runs in the team modes: Capture (both flag modes)
   and Eggball (both lines); nothing for a late joiner (the countdown is over). Other modes keep their own cards
   (a mini-game's rule card) or none. Play.tsx also leaves it out of Endless runs and Party rounds. */
export const MATCHUP_MODES: readonly string[] = ['ctf', 'nf', 'egg', 'egg6'];
export const lineupShows = (mode: string | undefined, phase: string | undefined) => !!mode && MATCHUP_MODES.includes(mode) && phase === 'countdown';

/* ---------- the call for a pass ---------- */

/* the line on the wire (never translated: every page and the room read it as is) */
export const CALL_TEXT = 'Pass to me';
/* one call per player each CALL_GAP_MS; a guest in a public game each CALL_GUEST_MS (the room's guest chat limit,
   chat.rs GUEST_SLOW_MS) */
const CALL_GAP_MS = 2000;
const CALL_GUEST_MS = 3000;
/* how long a marker shows */
export const CALL_SHOW_MS = 1600;

/* the egg as the call needs it */
type EggLike = { holder: number; phase: string } | undefined | null;

/* you may call now: Eggball in play, you on a team, a teammate (not you) holding the egg */
export function canCall(mode: string | undefined, phase: string | undefined, egg: EggLike, you: number, myTeam: number | undefined, teamOf: (id: number) => number) {
  if (mode !== 'egg' || !egg || egg.phase !== 'play' || (phase !== 'playing' && phase !== 'overtime')) return false;
  if (myTeam === undefined || myTeam === TEAM_SPEC || !egg.holder || egg.holder === you) return false;
  return teamOf(egg.holder) === myTeam;
}

/* a chat line is a call: team chat with the call's text from a player on your team, in Eggball */
export function isCall(msg: { text: string; toTeam: boolean; team: number; system?: boolean; spec?: boolean }, mode: string | undefined, myTeam: number | undefined) {
  return mode === 'egg' && msg.toTeam && !msg.system && !msg.spec && msg.text === CALL_TEXT && myTeam !== undefined && myTeam !== TEAM_SPEC && msg.team === myTeam;
}

interface CallMark { id: number; at: number }

/* the calls: your own send limit, and the markers heard (each player's newest, each shown CALL_SHOW_MS) */
export class PassCalls {
  private sentAt = -Infinity;
  private heardAt = new Map<number, number>();
  /* (a counter the renderer reads: nothing to draw while it's 0) */
  live = 0;
  /* true when a call may go now (and counts it as sent) */
  trySend(now: number, guestPublic: boolean) {
    if (now - this.sentAt < (guestPublic ? CALL_GUEST_MS : CALL_GAP_MS)) return false;
    this.sentAt = now;
    return true;
  }
  /* a call heard (a teammate's, or your own echoed back): a second from the same player inside the gap is ignored */
  heard(id: number, now: number) {
    const was = this.heardAt.get(id);
    if (was !== undefined && now - was < CALL_GAP_MS - 250) return false;
    this.heardAt.set(id, now);
    this.live = this.heardAt.size;
    return true;
  }
  /* the markers showing now, newest last; `team`: only players still on it (a switch drops theirs) */
  marks(now: number, onTeam: (id: number) => boolean): CallMark[] {
    if (!this.live) return [];
    const out: CallMark[] = [];
    for (const [id, at] of this.heardAt) {
      if (now - at >= CALL_SHOW_MS || now < at) this.heardAt.delete(id);
      else if (onTeam(id)) out.push({ id, at });
    }
    this.live = this.heardAt.size;
    return out.sort((a, b) => a.at - b.at);
  }
  clear() {
    this.heardAt.clear();
    this.live = 0;
  }
}

/* ---------- the aim line ---------- */

/* the throw's flight as the line shows it: from where the throw starts along the egg's own path to its first wall touch
   (or where it is after AIM_TICKS), then the bounce until the next touch or BOUNCE_TICKS after the first (a bank shot
   needs the catch inside EGG.bankTicks from the throw; the line shows the bounce either way). Points where the path runs straight are left out (it bends only where the floor or a
   wall moves it). */
export const AIM_TICKS = 150;
const BOUNCE_TICKS = 45;
/* pts: every tick's point, from the start to the line's end (who the pass reaches, eggAim.ts) */
export interface AimPath { line: Pos[]; hit: Pos | null; hitAt: number; bounce: Pos[]; pts: Pos[] }

/* keeps a point only where the path turns (more than about half a degree), and the last */
function bends(pts: Pos[]): Pos[] {
  if (pts.length < 3) return pts;
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = out[out.length - 1], b = pts[i], c = pts[i + 1];
    const ux = b.x - a.x, uy = b.y - a.y, vx = c.x - b.x, vy = c.y - b.y;
    const cross = Math.abs(ux * vy - uy * vx), dot = ux * vx + uy * vy;
    if (dot <= 0 || cross > 0.009 * Math.hypot(ux, uy) * Math.hypot(vx, vy)) out.push(b);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/* the flight's rows (one per tick, x, y and the touches begun that tick) into the line */
export function aimFrom(start: Pos, rows: Float64Array, rowLen: number, at: { x: number; y: number; begun: number }): AimPath {
  let hitAt = -1;
  const line: Pos[] = [start], bounce: Pos[] = [], pts: Pos[] = [start];
  for (let k = 0, i = 0; i + rowLen <= rows.length; i += rowLen, k++) {
    const p = { x: rows[i + at.x], y: rows[i + at.y] };
    if (hitAt < 0 || k + 1 <= hitAt + BOUNCE_TICKS) pts.push(p);
    if (hitAt < 0) {
      line.push(p);
      if (rows[i + at.begun] > 0) {
        hitAt = k + 1;
        bounce.push(p);
      }
      continue;
    }
    if (k + 1 > hitAt + BOUNCE_TICKS) break;
    bounce.push(p);
    if (rows[i + at.begun] > 0) break;
  }
  return { line: bends(line), hit: hitAt > 0 ? line[line.length - 1] : null, hitAt, bounce: bends(bounce), pts };
}

/* the line drawn up to where a ball catches it (tick `k` of pts, eggAim.ts aimReach): it ends there, the bounce too */
export function aimUntil(a: AimPath, k: number): AimPath {
  if (k < 0 || k >= a.pts.length - 1) return a;
  if (a.hitAt < 0 || k < a.hitAt) return { line: bends(a.pts.slice(0, k + 1)), hit: null, hitAt: -1, bounce: [], pts: a.pts };
  return { ...a, bounce: bends(a.pts.slice(a.hitAt, k + 1)) };
}

/* the line is worked out again only when the throw would change: your ball moved 0.03 tiles or the aim turned half a
   degree; otherwise last frame's. `gapMs` (Low quality: AIM_LOW_GAP_MS): at most once in that time while it changes
   (a flight is about 0.15 ms on a fast computer, measured in scripts/egg-ui-e2e.mjs MEASURE=1) */
export const AIM_LOW_GAP_MS = 50;
export class AimCache {
  private key = { x: NaN, y: NaN, a: NaN, at: -Infinity };
  path: AimPath | null = null;
  runs = 0;
  get(from: Pos, d: [number, number], fly: () => AimPath | null, now = 0, gapMs = 0) {
    const a = Math.atan2(d[1], d[0]);
    const k = this.key;
    let da = Math.abs(a - k.a);
    if (da > Math.PI) da = 2 * Math.PI - da;
    if (this.path && ((Math.abs(from.x - k.x) < 0.03 && Math.abs(from.y - k.y) < 0.03 && da < 0.0087) || now - k.at < gapMs)) return this.path;
    this.key = { x: from.x, y: from.y, a, at: now };
    this.runs++;
    this.path = fly();
    return this.path;
  }
  reset() {
    this.path = null;
    this.key = { x: NaN, y: NaN, a: NaN, at: -Infinity };
  }
}

/* the direction a throw goes now: toward the mouse pointer (a click throws there), else as the Throw key would send it */
export function aimDir(me: Pos, pointer: Pos | null, keyDir: [number, number] | null): [number, number] | null {
  if (pointer) {
    const dx = pointer.x - me.x, dy = pointer.y - me.y, l = Math.hypot(dx, dy);
    if (l > 1e-6) return [dx / l, dy / l];
  }
  return keyDir;
}
