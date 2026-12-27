
/* (END_WAIT_MS: a cap sure to end the game; MAYBE_MS: the server's cap whose score may not be in the state yet, its
   event a frame or two ahead of it: a short wait, so a cap that doesn't end it is barely held) */
export const CAP_MOMENT = { CONFIRM_MS: 1600, LATE_MS: 6000, END_WAIT_MS: 1200, MAYBE_MS: 350 };

interface CapMomentIo {
  now(): number;
  later(fn: () => void, ms: number): void;
  /* run after the end hit (or after ms with none), then afterEnd's wait */
  afterEndHit(fn: () => void, ms: number): void;
}

interface CapCall {
  id: number;
  guess: boolean;
  /* the cap jingle (with the celebration's sting when it's ours), the scorer's celebration drawn (only when
     capCheer.ts says so: the caller passes null otherwise), the crowd */
  jingle: () => void;
  celebrate: (() => void) | null;
  crowd: () => void;
  /* the cap may end the game (capMayEnd), or the game already ended: wait up to END_WAIT_MS for the end hit, or up to
     this many ms */
  mayEnd: boolean | number;
}

export class CapMoment {
  /* a guess's crowd waiting for the server's word, by ball */
  /* (jingle: a guessed cap that may end the game holds its jingle too, for the server's word) */
  private held = new Map<number, { at: number; play: () => void; jingle?: () => void }>();
  /* guesses the server didn't confirm in time, by ball: when (the crowd it still owes) */
  private owed = new Map<number, { at: number; play: () => void; jingle?: () => void }>();
  constructor(private io: CapMomentIo) {}

  private seq(fn: () => void, mayEnd: boolean | number) {
    if (mayEnd) this.io.afterEndHit(fn, typeof mayEnd === 'number' ? mayEnd : CAP_MOMENT.END_WAIT_MS);
    else fn();
  }

  cap(c: CapCall) {
    const now = this.io.now();
    const crowd = c.crowd;
    /* a ball whose guess went unconfirmed a moment ago (or is still waiting): the server's cap plays the crowd it owes,
       a fresh guess holds it again; neither plays the jingle again */
    const o = this.owed.get(c.id) ?? this.held.get(c.id);
    const again = !!o && now - o.at < CAP_MOMENT.LATE_MS;
    if (again && !c.guess) {
      this.owed.delete(c.id);
      this.held.delete(c.id);
      /* (a held winning guess's jingle comes with it) */
      if (o?.jingle) this.seq(c.jingle, c.mayEnd);
      this.seq(crowd, c.mayEnd);
      return;
    }
    /* A guessed cap that may end the game holds its jingle as well as its crowd for the server's word (sure, or its own
       cap a moment later), then plays both after the end hit; a guess the server never makes plays nothing. On a busy
       link the end can come seconds after the guess: the jingle used to play at END_WAIT_MS, before the end hit, and
       again if the guess had been wrong. */
    const hold = c.guess && !!c.mayEnd;
    if (!again) {
      c.celebrate?.();
      if (!hold) this.seq(c.jingle, c.mayEnd);
    }
    this.owed.delete(c.id);
    if (!c.guess) {
      this.seq(crowd, c.mayEnd);
      return;
    }
    const jingle = again ? o?.jingle : hold ? c.jingle : undefined;
    this.held.set(c.id, { at: now, play: crowd, jingle });
    this.io.later(() => {
      const h = this.held.get(c.id);
      if (!h || h.at !== now) return;
      this.held.delete(c.id);
      /* (a winning guess never confirmed: no cap, nothing owed) */
      if (!h.jingle) this.owed.set(c.id, { at: now, play: crowd });
    }, jingle ? CAP_MOMENT.LATE_MS : CAP_MOMENT.CONFIRM_MS);
  }

  /* the server's cap for a guess shown already (client.ts onCapSure): its crowd now; mayEnd as for the cap */
  sure(id: number, mayEnd: boolean | number) {
    const h = this.held.get(id) ?? this.owed.get(id);
    if (!h) return;
    this.held.delete(id);
    this.owed.delete(id);
    if (h.jingle) this.seq(h.jingle, mayEnd);
    this.seq(h.play, mayEnd);
  }

  clear() {
    this.held.clear();
    this.owed.clear();
  }
}

/* Whether a cap by `team` may end a two-team game: overtime's next cap, the cap limit, or the mercy lead (the room's
   rule, server/room.ts after a score). `counted`: the state's score already has this cap (the server's event; a guess
   is ahead of it). */
export function capMayEnd(o: { phase: string; score: readonly number[]; team: number; capLimit: number; mercy: number; counted: boolean }) {
  if (o.phase === 'ended' || o.phase === 'overtime') return true;
  if (o.team !== 1 && o.team !== 2) return false;
  const i = o.team - 1, add = o.counted ? 0 : 1;
  const mine = (o.score[i] ?? 0) + add, theirs = o.score[1 - i] ?? 0;
  return (o.capLimit > 0 && mine >= o.capLimit) || (o.mercy > 0 && mine - theirs >= o.mercy);
}
