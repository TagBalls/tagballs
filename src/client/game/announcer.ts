import { ANNOUNCER_SPRITE, type AnnouncerPart } from './announcerSprite';

interface AnnLine {
  parts: AnnouncerPart[];
  /* 3 the end, 2 a capture, 1 the minute */
  pri: number;
  /* earliest start and latest start, seconds on the caller's clock */
  at: number;
  until: number;
}

/* a capture's line waits this long (the crowd first, and a winning cap's end has time to arrive) */
const CAP_DELAY = 0.6;
/* a line not started this long after it was asked is stale */
const STALE_S = 4;
/* silence between two lines, and between the parts of one */
const GAP = 0.35;
const JOIN = 0.06;
const RED = 0 as const, BLUE = 1 as const;
const TEAM = [{ scores: 'red_scores', lead: 'red_lead', wins: 'red_wins' }, { scores: 'blue_scores', lead: 'blue_lead', wins: 'blue_wins' }] as const;
const num = (n: number): AnnouncerPart[] => (n >= 0 && n <= 20 && Number.isInteger(n) ? [`n${n}` as AnnouncerPart] : []);
/* the score, your team's first (a spectator's: red's); both numbers or neither */
function scoreParts(score: readonly [number, number], side: number): AnnouncerPart[] {
  const first = side === BLUE ? BLUE : RED;
  const a = num(score[first]), b = num(score[first === RED ? BLUE : RED]);
  return a.length && b.length ? [...a, ...b] : [];
}

/* where each part starts within a line, and the line's length */
export function schedule(parts: readonly AnnouncerPart[]): { segs: { at: number; from: number; len: number }[]; len: number } {
  let t = 0;
  const segs = parts.map((p, i) => {
    const [from, len] = ANNOUNCER_SPRITE[p];
    if (i) t += JOIN;
    const s = { at: t, from, len };
    t += len;
    return s;
  });
  return { segs, len: t };
}

interface ScoreSeen {
  phase: string;
  score: readonly [number, number];
  /* 0: none */
  capLimit: number;
  /* the room's word that a capture by team (0 red, 1 blue) with this score may end the game (Play.tsx capMayEndHere) */
  mayEnd: (team: number) => boolean;
  /* false: the announcer is off here; the score is still followed so turning it on says nothing old */
  on: boolean;
  /* the listener's team, 0 red, 1 blue; anything else (watching): red first */
  side: number;
}

/* What to say: follows the score frame by frame. */
export class AnnouncerCalls {
  private seen: [number, number] | null = null;
  private minuteSaid = false;
  private endSaid = false;

  /* a new game (its countdown): from 0 to 0 */
  reset() {
    this.seen = null;
    this.minuteSaid = false;
    this.endSaid = false;
  }

  score(i: ScoreSeen, now: number): AnnLine | null {
    if (i.phase !== 'playing' && i.phase !== 'overtime') {
      /* (a new game: its score is the start, and the minute and the end are to come) */
      if (i.phase === 'countdown' || i.phase === 'warmup') {
        this.reset();
        this.seen = [i.score[0], i.score[1]];
      }
      return null;
    }
    const was = this.seen;
    const s: [number, number] = [i.score[0], i.score[1]];
    this.seen = s;
    if (!was || (was[0] === s[0] && was[1] === s[1])) return null;
    const red = s[0] - was[0] === 1 && s[1] === was[1], blue = s[1] - was[1] === 1 && s[0] === was[0];
    if (!red && !blue) return null;
    const up = red ? RED : BLUE;
    if (!i.on || i.mayEnd(up)) return null;
    const mine = s[up], other = s[up === RED ? BLUE : RED];
    const parts: AnnouncerPart[] = [];
    if (mine === other) parts.push(TEAM[up].scores, 'tied');
    else if (was[0] === was[1] && was[0] > 0) parts.push(TEAM[up].lead);
    else parts.push(TEAM[up].scores);
    parts.push(...scoreParts(s, i.side));
    if (i.capLimit > 0 && i.phase === 'playing' && mine === i.capLimit - 1) parts.push('matchpoint');
    return { parts, pri: 2, at: now + CAP_DELAY, until: now + STALE_S };
  }

  /* the clock reached a minute left (Play.tsx: startCue.ts minuteCalled) */
  minute(now: number): AnnLine | null {
    if (this.minuteSaid) return null;
    this.minuteSaid = true;
    return { parts: ['minute'], pri: 1, at: now, until: now + 2 };
  }

  /* the game is over with this score; `at`: when the result line is due */
  end(score: readonly [number, number], at: number): AnnLine | null {
    if (this.endSaid) return null;
    this.endSaid = true;
    const [r, b] = score;
    return { parts: [r === b ? 'draw' : TEAM[r > b ? RED : BLUE].wins], pri: 3, at, until: at + 3 };
  }
}

interface QueueHost {
  /* seconds */
  now(): number;
  later(fn: () => void, ms: number): void;
  /* seconds until the capture jingle or the Voice is done (0: free) */
  busy(): number;
  /* say it now; false: it could not (not loaded yet) */
  play(line: AnnLine, len: number): boolean;
}

/* One line at a time, at most one waiting. */
export class AnnouncerQueue {
  private wait: AnnLine | null = null;
  private freeAt = -Infinity;
  private token = 0;
  constructor(private host: QueueHost) {}

  offer(line: AnnLine): boolean {
    if (this.wait && this.wait.pri > line.pri) return false;
    this.wait = line;
    this.arm();
    return true;
  }

  /* leaving, or a new game */
  clear() {
    this.wait = null;
    this.token++;
  }

  get waiting() {
    return this.wait;
  }

  private arm() {
    const w = this.wait;
    if (!w) return;
    const k = ++this.token;
    const now = this.host.now();
    const start = Math.max(w.at, this.freeAt, now + this.host.busy());
    this.host.later(() => this.tick(k), Math.max(0, (start - now) * 1000));
  }

  private tick(k: number) {
    const w = this.wait;
    if (k !== this.token || !w) return;
    const now = this.host.now();
    if (now > w.until) {
      this.wait = null;
      return;
    }
    const start = Math.max(w.at, this.freeAt, now + this.host.busy());
    if (start > now + 0.005) return this.arm();
    this.wait = null;
    const { len } = schedule(w.parts);
    if (this.host.play(w, len)) this.freeAt = now + len + GAP;
  }
}
