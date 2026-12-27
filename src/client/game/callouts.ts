/* Center-screen callouts: DOUBLE POP and friends, the showboat calls (SHOWBOATING, then louder the longer it runs,
   SHOWBOAT CAP or SHOWBOAT DENIED when it ends), the cap names (BRACE, HATTY, HAUL, GLUT, DOUBLE HAT TRICK: capNames.ts),
   SPLIT (DOUBLE, TRIPLE) and Eggball's BANK SHOT. One shows at a time, near the top
   middle; the biggest moment wins and a few more wait their turn. Pure logic here (scripts/callouts-test.ts); Play.tsx
   feeds it events and draws what `tick` returns. */

export const CALLOUT = {
  /* ms allowed between two pops (or returns) by the same player for them to count as a streak */
  streakGap: 4000,
  /* ms a one-off callout stays up before it fades */
  hold: 1700,
  /* ms it takes to fade out */
  fade: 1200,
  /* how many wait their turn; the smallest goes when it's full */
  queueMax: 3,
  /* ms one may wait before it's old news */
  queueWait: 2500,
  /* ms: a pop and the return it caused, by the same player, come as one callout (the bigger) */
  merge: 400,
  /* the smallest streak shown when it's the other team's */
  enemyMin: 3,
  /* priority bonus when it's yours, so your own moment beats others' */
  mine: 30,
};

/* a streak of n pops or returns (index = n; 5 and up use the last) */
const POP_STREAK = ['', '', '', 'TRIPLE POP', 'QUAD POP', 'POP PARTY'];
const RETURN_STREAK = ['', '', '', 'TRIPLE RETURN', 'QUAD RETURN', 'LOCKDOWN'];
export const streakText = (kind: 'pop' | 'ret', n: number) => (kind === 'pop' ? POP_STREAK : RETURN_STREAK)[Math.min(n, 5)] ?? '';

/* the showboat call, louder the longer it runs (ms parked, counted from the start like the clock over the ball) */
export const SHOWBOAT_TIERS: readonly { at: number; text: string }[] = [
  { at: 0, text: 'SHOWBOATING' },
  { at: 10000, text: 'STILL SHOWBOATING' },
  { at: 15000, text: 'ARE YOU SERIOUS' },
  { at: 20000, text: 'UNBELIEVABLE' },
  { at: 30000, text: 'ABSOLUTE MENACE' },
  { at: 45000, text: 'SOMEBODY STOP THEM' },
  { at: 60000, text: 'THEY LIVE THERE NOW' },
];
export function showboatTier(ms: number) {
  let i = 0;
  while (i + 1 < SHOWBOAT_TIERS.length && ms >= SHOWBOAT_TIERS[i + 1].at) i++;
  return i;
}

/* priorities: the bigger number wins the spot */
export const pri = {
  streak: (kind: 'pop' | 'ret', n: number) => Math.min(n, 5) * 10 + (kind === 'ret' ? 5 : 0),
  /* (7 a step: even the top live tier, 57, stays under any showboat cap or deny, 55 and up) */
  showboat: (ms: number) => 15 + showboatTier(ms) * 7,
  showboatCap: (ms: number) => 60 + showboatTier(ms) * 5,
  showboatDenied: (ms: number) => 55 + showboatTier(ms) * 5,
  /* a player's caps this game (capNames.ts): BRACE is common, under a quad pop; HATTY 55; each one more a step up */
  caps: (n: number) => (n <= 2 ? 35 : 55 + (Math.min(n, 6) - 3) * 3),
  egg: 45,
  /* SPLIT, DOUBLE SPLIT, TRIPLE SPLIT (splitMove.ts): from a triple pop's level, each one a step up, all under a quad */
  split: (n: number) => 35 + (Math.min(n, 3) - 1) * 2,
};

/* Pops and returns in a row, per player: `hit` counts this one and says how long the streak is now. */
export class Streaks {
  private runs = new Map<string, { last: number; n: number }>();
  hit(kind: 'pop' | 'ret', id: number, now: number) {
    const k = `${kind}:${id}`;
    const r = this.runs.get(k);
    const n = r && now - r.last <= CALLOUT.streakGap ? r.n + 1 : 1;
    this.runs.set(k, { last: now, n });
    return n;
  }
  /* popped: their streaks are over */
  end(id: number) {
    this.runs.delete(`pop:${id}`);
    this.runs.delete(`ret:${id}`);
  }
  clear() {
    this.runs.clear();
  }
}

type CalloutSize = 'big' | 'small' | 'boat';
export interface CalloutItem {
  /* unique per moment; a live showboat keeps its id while its clock runs (and gets a new one each tier) */
  id: string;
  text: string;
  /* whose moment it was (shown on their team's color) */
  name: string;
  /* after the name: the clock */
  sub?: string;
  team: number;
  size: CalloutSize;
  pri: number;
  /* the player, so a pop and its return merge */
  who?: number;
  /* one at a time per group: a new one replaces the one up or waiting (a player's BRACE, then HATTY) */
  group?: string;
  /* played the first time it shows */
  sting?: () => void;
}
export interface CalloutShown {
  key: string;
  text: string;
  name: string;
  sub?: string;
  team: number;
  size: CalloutSize;
  /* fading out */
  out: boolean;
}

interface Slot {
  item: CalloutItem;
  at: number;
  live: boolean;
  /* when it started fading (0 = not yet) */
  outAt: number;
}

export class Callouts {
  private cur: Slot | null = null;
  private queue: { item: CalloutItem; at: number }[] = [];
  /* ids that have played their sting */
  private sounded = new Set<string>();

  private show(item: CalloutItem, now: number, live: boolean) {
    this.cur = { item, at: now, live, outAt: 0 };
    if (!this.sounded.has(item.id)) {
      this.sounded.add(item.id);
      if (this.sounded.size > 64) this.sounded.delete(this.sounded.values().next().value!);
      item.sting?.();
    }
  }

  /* a one-off moment */
  push(item: CalloutItem, now: number) {
    const c = this.cur;
    /* the same group's newer moment takes the place of the older one, up or waiting: never two in a row */
    if (item.group !== undefined) {
      this.queue = this.queue.filter((x) => x.item.group !== item.group);
      if (c && !c.live && !c.outAt && c.item.group === item.group) {
        this.show(item, now, false);
        return;
      }
    }
    /* the same player's pop and return, a moment apart: one callout, the bigger */
    if (item.who !== undefined) {
      if (c && !c.live && !c.outAt && c.item.who === item.who && now - c.at <= CALLOUT.merge) {
        /* one sting is enough */
        if (item.pri > c.item.pri) {
          this.sounded.add(item.id);
          this.show(item, c.at, false);
        }
        return;
      }
      const q = this.queue.find((x) => x.item.who === item.who && now - x.at <= CALLOUT.merge);
      if (q) {
        if (item.pri > q.item.pri) q.item = item;
        return;
      }
    }
    if (!c || c.outAt || (c.live ? item.pri >= c.item.pri : item.pri > c.item.pri)) {
      this.show(item, now, false);
      return;
    }
    this.queue.push({ item, at: now });
    this.queue.sort((a, b) => b.item.pri - a.item.pri);
    if (this.queue.length > CALLOUT.queueMax) this.queue.length = CALLOUT.queueMax;
  }

  /* each frame: `live` is the showboat going on now (the longest), or null. Returns what to draw. */
  tick(now: number, live: CalloutItem | null): CalloutShown | null {
    this.queue = this.queue.filter((x) => now - x.at <= CALLOUT.queueWait);
    const c = this.cur;
    const oneOffUp = c && !c.live && !c.outAt && now - c.at < CALLOUT.hold;
    if (!oneOffUp) {
      const next = this.queue[0];
      if (next && (!live || next.item.pri > live.pri)) {
        this.queue.shift();
        this.show(next.item, now, false);
      } else if (live) {
        if (c?.live && c.item.id === live.id && !c.outAt) c.item = live;
        else this.show(live, now, true);
      } else if (c && !c.outAt) c.outAt = now;
      else if (c && now - c.outAt >= CALLOUT.fade) this.cur = null;
    }
    const s = this.cur;
    if (!s) return null;
    const { item } = s;
    return { key: item.id, text: item.text, name: item.name, sub: item.sub, team: item.team, size: item.size, out: !!s.outAt };
  }

  clear() {
    this.cur = null;
    this.queue = [];
    this.sounded.clear();
  }
}

/* nothing to redraw: the same callout, same clock, same fade */
export const sameShown = (a: CalloutShown | null, b: CalloutShown | null) =>
  a === b || (!!a && !!b && a.key === b.key && a.text === b.text && a.sub === b.sub && a.name === b.name && a.team === b.team && a.out === b.out);
