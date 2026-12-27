import { limit } from './limits';
import type { Sql } from './db';

const RELAY_BURST = limit('voiceRelay.RELAY_BURST');
const RELAY_REFILL_MS = limit('voiceRelay.RELAY_REFILL_MS');
const RELAY_ACCOUNT_DAILY = limit('voiceRelay.RELAY_ACCOUNT_DAILY');
/* The guest listening switch (VOICE_GUESTS, a Worker variable or the Node server's environment, read on every ask like
   SITE_BANNER, so it changes without a deploy): on unless it says off ("off", "0", "false" or "no", any case). Off,
   a guest's /api/voice/ice is 401 again and a guest sees "Sign in to use voice."; guests already listening keep their
   credentials until their game's voice ends (at most TURN_TTL, voiceIce.ts). */
export const guestVoiceOn = (v: string | undefined | null) => !/^\s*(off|0|false|no)\s*$/i.test(v ?? '');
const GUEST_RELAY_BURST = limit('voiceRelay.GUEST_RELAY_BURST');
const GUEST_RELAY_REFILL_MS = limit('voiceRelay.GUEST_RELAY_REFILL_MS');
const GUEST_NET_DAILY = limit('voiceRelay.GUEST_NET_DAILY');
/* the site's daily budget from VOICE_RELAY_DAILY (wrangler.jsonc vars: 5000 on the site, 500 on staging,
   scripts/staging-deploy.mjs; the Node server's environment): a whole number over 0, else no limit */
export const relayDailyOf = (v: unknown): number => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const FLUSH_EVERY = limit('voiceRelay.FLUSH_EVERY');
const KEEP_DAYS = limit('voiceRelay.KEEP_DAYS');

const utcDay = (t: number) => new Date(t).toISOString().slice(0, 10);
/* ms from t to the next UTC day (when the day counts clear) */
export const msToUtcDay = (t: number) => {
  const d = new Date(t);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) - t;
};

interface RelayView {
  day: string;
  /* relay credentials handed out today (UTC) */
  n: number;
  /* the daily budget, null with none */
  budget: number | null;
  /* refused today: past the budget, and accounts past their hourly limit */
  overBudget: number;
  overAccount: number;
  /* of n, handed to guests (listen only), and guest networks refused today past their hourly limit */
  guests: number;
  overGuest: number;
}

/* budget: the site's daily budget; account: this account's or network's bucket; day: its daily count */
type RelayRefusal = 'budget' | 'account' | 'day' | null;

/* the plain reason a player sees in voice when the relay is held back (client lib/relayNote.ts), and when to ask again
   (s); nothing to do but wait, it clears by itself. 'down': the relay didn't answer (guests only: an account still
   reaches friends). 'net': a guest network's bucket or day is used up: shared by every guest there, so it never
   blames the guest */
export function relayNote(why: Exclude<RelayRefusal, null> | 'down' | 'net', retryMs: number, guest = false): { note: string; retry: number } {
  const rest = guest ? '' : ' Friends and your group still connect.';
  if (why === 'down') return { note: 'The voice relay isn’t answering. Try again in a minute.', retry: 60 };
  if (why === 'net') return { note: GUEST_NET_NOTE, retry: Math.max(60, Math.ceil(retryMs / 1000)) };
  if (why === 'budget' || why === 'day') {
    const t = new Date(), next = Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() + 1);
    return { note: `${why === 'budget' ? 'The voice relay is full for today.' : 'You’ve used the voice relay a lot today.'}${rest}`, retry: Math.max(60, Math.ceil((next - t.getTime()) / 1000)) };
  }
  const min = Math.max(1, Math.ceil(retryMs / 60_000));
  return { note: `Voice restarted too often: the relay is back in ${min === 1 ? 'a minute' : `${min} minutes`}.${rest}`, retry: Math.max(1, Math.ceil(retryMs / 1000)) };
}
const GUEST_NET_NOTE = 'Voice is busy on this network. Try again later.';

interface Bucket {
  tokens: number;
  at: number;
}
const tokensOf = (u: Bucket, now: number, burst: number, refillMs: number) => Math.min(burst, u.tokens + Math.max(0, now - u.at) / refillMs);
const waitOf = (u: Bucket | undefined, now: number, burst: number, refillMs: number) => {
  if (!u) return 0;
  const t = tokensOf(u, now, burst, refillMs);
  return t >= 1 ? 0 : Math.ceil((1 - t) * refillMs);
};

export class RelayCount {
  private day = '';
  private n = 0;
  private g = 0;
  private stored = 0;
  private storedG = 0;
  private overBudget = 0;
  private overAccount = 0;
  private overGuest = 0;
  private users = new Map<number, Bucket>();
  private nets = new Map<string, Bucket>();
  /* credentials taken today, per account and per guest network (cleared at the UTC day's change, with the buckets) */
  private usersDay = new Map<number, number>();
  private netsDay = new Map<string, number>();
  private loaded = false;

  constructor(
    private sql: Sql | null,
    /* VOICE_RELAY_DAILY: 0 or less, or not a number, is no limit */
    private daily = 0,
    private now: () => number = Date.now,
    private burst = RELAY_BURST,
    private refillMs = RELAY_REFILL_MS,
    private guestBurst = GUEST_RELAY_BURST,
    private guestRefillMs = GUEST_RELAY_REFILL_MS,
    private accountDaily = RELAY_ACCOUNT_DAILY,
    private guestDaily = GUEST_NET_DAILY,
  ) {
    if (!Number.isFinite(this.daily) || this.daily < 0) this.daily = 0;
  }

  private ready() {
    const today = utcDay(this.now());
    if (!this.loaded) {
      this.loaded = true;
      if (this.sql) {
        this.sql.exec('CREATE TABLE IF NOT EXISTS voice_relay_days (day TEXT PRIMARY KEY, n INTEGER NOT NULL)');
        /* (g: of n, to guests; rows from before it say 0) */
        try {
          this.sql.exec('ALTER TABLE voice_relay_days ADD COLUMN g INTEGER NOT NULL DEFAULT 0');
        } catch {
          /* already there */
        }
        const row = this.sql.get<{ n: number; g: number }>('SELECT n, g FROM voice_relay_days WHERE day = ?', today);
        this.n = this.stored = Number(row?.n ?? 0);
        this.g = this.storedG = Number(row?.g ?? 0);
      }
      this.day = today;
    }
    if (today !== this.day) {
      this.flush();
      this.day = today;
      this.n = this.stored = this.g = this.storedG = 0;
      this.overBudget = this.overAccount = this.overGuest = 0;
      this.users.clear();
      this.nets.clear();
      this.usersDay.clear();
      this.netsDay.clear();
      this.sql?.run('DELETE FROM voice_relay_days WHERE day < ?', utcDay(this.now() - KEEP_DAYS * 864e5));
    }
  }

  /* may this account have a relay credential now? null: yes (then add() once it's made) */
  check(user: number): RelayRefusal {
    this.ready();
    if ((this.usersDay.get(user) ?? 0) >= this.accountDaily) return (this.overAccount++, 'day');
    if (!this.take(this.users, user, this.burst, this.refillMs)) return (this.overAccount++, 'account');
    const no = this.budgetLeft();
    if (!no) this.usersDay.set(user, (this.usersDay.get(user) ?? 0) + 1);
    return no;
  }
  /* may a guest on this network (networkOf) have one now? null: yes (then add(true) once it's made); an empty bucket
     says 'account', a used-up day 'day' (both shown to the guest as the network's, relayNote 'net') */
  checkGuest(net: string): RelayRefusal {
    this.ready();
    if ((this.netsDay.get(net) ?? 0) >= this.guestDaily) return (this.overGuest++, 'day');
    if (!this.take(this.nets, net, this.guestBurst, this.guestRefillMs)) return (this.overGuest++, 'account');
    const no = this.budgetLeft();
    if (!no) this.netsDay.set(net, (this.netsDay.get(net) ?? 0) + 1);
    return no;
  }
  /* (then the day's budget, when one is set) */
  private budgetLeft(): RelayRefusal {
    if (this.daily > 0 && this.n >= this.daily) {
      this.overBudget++;
      return 'budget';
    }
    return null;
  }
  /* a token from this key's bucket, or false when it's empty (past a set daily budget nothing is taken: the ask is
     refused by budgetLeft and costs the bucket nothing, as before) */
  private take<K>(m: Map<K, Bucket>, key: K, burst: number, refillMs: number): boolean {
    this.ready();
    const now = this.now();
    /* (full buckets are forgotten: a bucket refills in burst * refillMs) */
    if (m.size > 20_000) for (const [k, v] of m) if (tokensOf(v, now, burst, refillMs) >= burst) m.delete(k);
    const u = m.get(key) ?? { tokens: burst, at: now };
    u.tokens = tokensOf(u, now, burst, refillMs);
    u.at = now;
    m.set(key, u);
    if (u.tokens < 1) return false;
    if (!(this.daily > 0 && this.n >= this.daily)) u.tokens -= 1;
    return true;
  }
  /* ms until this account may ask again (0: now) */
  retryIn(user: number): number {
    return waitOf(this.users.get(user), this.now(), this.burst, this.refillMs);
  }
  /* ms until a guest on this network may ask again (0: now) */
  retryInGuest(net: string): number {
    return waitOf(this.nets.get(net), this.now(), this.guestBurst, this.guestRefillMs);
  }

  /* a relay credential handed out (guest: to a guest) */
  add(guest = false) {
    this.ready();
    this.n++;
    if (guest) this.g++;
    if (this.n - this.stored >= FLUSH_EVERY) this.flush();
  }

  flush() {
    if (!this.sql || !this.day || (this.n === this.stored && this.g === this.storedG)) return;
    this.sql.run('INSERT INTO voice_relay_days (day, n, g) VALUES (?, ?, ?) ON CONFLICT(day) DO UPDATE SET n = excluded.n, g = excluded.g', this.day, this.n, this.g);
    this.stored = this.n;
    this.storedG = this.g;
  }

  /* relay credentials this calendar month (UTC), today's counted in memory too */
  month(): number {
    return this.monthBoth().n;
  }
  /* the same, and of them those to guests (g) */
  monthBoth(): { n: number; g: number } {
    this.ready();
    const first = `${this.day.slice(0, 7)}-01`;
    const rows = this.sql?.all<{ day: string; n: number; g: number }>('SELECT day, n, g FROM voice_relay_days WHERE day >= ? AND day < ?', first, this.day) ?? [];
    return { n: rows.reduce((t, r) => t + Number(r.n), 0) + this.n, g: rows.reduce((t, r) => t + Number(r.g ?? 0), 0) + this.g };
  }

  view(): RelayView {
    this.ready();
    return { day: this.day, n: this.n, budget: this.daily > 0 ? this.daily : null, overBudget: this.overBudget, overAccount: this.overAccount, guests: this.g, overGuest: this.overGuest };
  }
}
