import { TEAM_BLUE, TEAM_RED, TEAM_SPEC, type Team } from '../../shared/constants';
import { teamIds } from '../../shared/fourTeams';

/* the count, in ms */
const SPOT_COUNT_MS = 5000;
/* the room answers a join in well under this; no seat by then: it said no (an error line), try the next spot */
const SPOT_JOIN_WAIT_MS = 4000;
/* after a refused join, the next count waits this long (no count every 5 s against a rule that keeps saying no) */
const SPOT_RETRY_MS = 8000;
/* "Spot taken" / "Couldn't join" show this long */
const SPOT_NOTE_MS = 5000;
/* While waiting, the page tells the room it's still here this often: a spectator with no message for 15 minutes is
   sent out of the game (room.ts IDLE_OUT_S), and someone waiting in another tab sends none. The message is
   {t:'queue', on:false}, which changes nothing for a page that isn't in the room's line. */
const SPOT_KEEP_MS = 60_000;

interface SpotView {
  phase: string;
  teamSize: number;
  /* how many teams play (GameState.teams; missing: 2) */
  teams?: number;
  /* a ranked game being played (ui/ratedBadge.tsx rankedSeatsLocked): no seat for spectators */
  ranked: boolean;
  players: Iterable<{ team: number; bot: boolean; spare?: boolean }>;
}

/* The team a spectator would join now, or null: the room's rule for its join line (room.ts fillFromQueue), people
   only (a bot's seat is open: joining replaces it). */
export function openSpot(v: SpotView): Team | null {
  if (v.ranked || v.phase === 'ended' || !(v.teamSize > 0)) return null;
  const n = new Map<number, number>();
  for (const p of v.players) if (!p.bot && !p.spare && p.team !== TEAM_SPEC) n.set(p.team, (n.get(p.team) ?? 0) + 1);
  const size = v.teamSize;
  if ((v.teams ?? 2) > 2) {
    let best: Team | null = null;
    for (const t of teamIds(v.teams ?? 2)) if ((n.get(t) ?? 0) < size && (best === null || (n.get(t) ?? 0) < (n.get(best) ?? 0))) best = t;
    return best;
  }
  const r = n.get(TEAM_RED) ?? 0, b = n.get(TEAM_BLUE) ?? 0;
  return r < size && (r <= b || b >= size) ? TEAM_RED : b < size ? TEAM_BLUE : null;
}

export type SpotState = 'off' | 'waiting' | 'counting' | 'joining';
export type SpotNote = 'taken' | 'refused' | null;
export type SpotEvent =
  | { k: 'start' }
  /* the number to say and show (5 to 1), once each, newest only when a late step skipped some */
  | { k: 'count'; n: number }
  | { k: 'join'; team: Team }
  | { k: 'taken' }
  | { k: 'refused' }
  /* seated: on a team (by this, or the room's own seating) */
  | { k: 'joined' }
  /* tell the room we're still here (SPOT_KEEP_MS) */
  | { k: 'keep' };

export class SpotClock {
  state: SpotState = 'off';
  /* when the count reaches zero (counting) */
  endsAt = 0;
  /* the number last said (counting) */
  said = 0;
  note: SpotNote = null;
  noteUntil = 0;
  private joinAt = 0;
  private retryAt = 0;
  private keptAt = 0;
  private team: Team | null = null;

  start(now: number) {
    if (this.state !== 'off') return;
    this.state = 'waiting';
    this.note = null;
    this.retryAt = 0;
    this.keptAt = now;
  }
  cancel() {
    this.state = 'off';
    this.note = null;
  }
  /* seconds left on the count (5 to 1), or 0 */
  secs(now: number) {
    return this.state === 'counting' ? Math.max(1, Math.ceil((this.endsAt - now) / 1000)) : 0;
  }
  noteNow(now: number): SpotNote {
    return this.note && now < this.noteUntil ? this.note : null;
  }

  /* spot: openSpot now; seated: you're on a team */
  step(now: number, spot: Team | null, seated: boolean): SpotEvent[] {
    if (this.state === 'off') return [];
    if (seated) {
      this.state = 'off';
      this.note = null;
      return [{ k: 'joined' }];
    }
    const out: SpotEvent[] = [];
    if (now - this.keptAt >= SPOT_KEEP_MS) {
      this.keptAt = now;
      out.push({ k: 'keep' });
    }
    if (this.state === 'joining' && now - this.joinAt >= SPOT_JOIN_WAIT_MS) {
      this.state = 'waiting';
      this.retryAt = now + SPOT_RETRY_MS;
      this.setNote('refused', now);
      out.push({ k: 'refused' });
    }
    if (this.state === 'counting' && spot === null) {
      this.state = 'waiting';
      this.setNote('taken', now);
      out.push({ k: 'taken' });
    }
    if (this.state === 'waiting' && spot !== null && now >= this.retryAt) {
      this.state = 'counting';
      this.endsAt = now + SPOT_COUNT_MS;
      this.said = 0;
      this.note = null;
      out.push({ k: 'start' });
    }
    if (this.state === 'counting' && spot !== null) {
      this.team = spot;
      if (now >= this.endsAt) {
        this.state = 'joining';
        this.joinAt = now;
        this.keptAt = now;
        out.push({ k: 'join', team: this.team });
      } else {
        const n = this.secs(now);
        if (this.said === 0 || n < this.said) {
          this.said = n;
          out.push({ k: 'count', n });
        }
      }
    }
    return out;
  }
  private setNote(n: SpotNote, now: number) {
    this.note = n;
    this.noteUntil = now + SPOT_NOTE_MS;
  }
}
