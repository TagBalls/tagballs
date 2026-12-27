import { limit } from './limits';
import { cleanSignal, PUBLIC_STUN, sdpSends, VOICE_MSG, type RtcSignal } from '../shared/voice';
import { CALL_MAX, CALL_MSG, CALL_RING_MS, CALL_STALE_MS, type CallAnswer, type CallIce, type CallLink, type CallMark, type CallMember, type CallRing, type CallView } from '../shared/calls';
import { KID_MSG } from '../shared/age';
import type { Sql, UserRow } from './db';
import { isKid } from './privacy';
import { isBanned } from './moderation';
import { IN_JSON, jsonList } from './sqlChunks';
import { socialChanged } from './socialBump';

interface CallPerson {
  uid: number;
  name: string;
  kid?: boolean;
  mutedUntil?: number;
}

/* what the book asks the database: friendship rows (a lists b) and block rows (a blocked b) among some accounts */
interface CallFacts {
  friendRows(ids: number[]): [number, number][];
  blockRows(ids: number[]): [number, number][];
  /* these accounts as stored now: under 13 (privacy.ts isKid) and a moderator's mute */
  people(ids: number[]): { uid: number; kid: boolean; mutedUntil: number }[];
}

interface Member {
  id: number;
  uid: number;
  name: string;
  state: 'ring' | 'in';
  /* a silent ring: shown to the call as ringing, never to the person (design section 2) */
  ghost?: boolean;
  /* declined: shown to the call as ringing until the ring runs out */
  declined?: boolean;
  /* who rang them (the ring says so: someone added by Bo reads "Bo is calling", not the call's first person) */
  by?: string;
  ringUntil: number;
  seen: number;
  k: number;
  r: boolean;
  mutedUntil: number;
  inbox: { from: number; k: number; d: RtcSignal; at: number }[];
}
interface Call {
  id: string;
  at: number;
  rev: number;
  next: number;
  members: Member[];
  rp?: string[];
}
interface CallStore {
  save(id: string, data: string, at: number): void;
  drop(id: string): void;
  load(): { id: string; data: string }[];
}

type CallResult = { call: CallView } | { error: string; status: number };

const INBOX_MS = limit('calls.INBOX_MS');
const ENDED_MS = limit('calls.ENDED_MS');
const INBOX_MAX = limit('calls.INBOX_MAX');
/* limits (design section 6): calls started, people rung (a minute, an hour), rings received, setup messages, asks */
const LIMITS = {
  starts: [6, 60_000],
  ringsMin: [10, 60_000],
  ringsHour: [20, 3_600_000],
  rung: [30, 3_600_000],
  /* rings from one caller to one callee: a ring past it is silent, so a few accounts can't use up a person's rung */
  pair: [5, 3_600_000],
  sig: [120, 10_000],
  asks: [90, 60_000],
  voice: [30, 60_000],
  ice: [10, 60_000],
} as const satisfies Record<string, readonly [number, number]>;
type CallLimit = keyof typeof LIMITS;

const newId = () => {
  const b = new Uint8Array(9);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
};

class CallBook {
  private calls = new Map<string, Call>();
  /* account to the call it's in */
  private inCall = new Map<number, string>();
  /* account to the calls ringing it (ghost rings included: they're only never shown) */
  private ringing = new Map<number, Set<string>>();
  private hits = new Map<string, number[]>();
  /* account to when a call of two ended because the other page couldn't connect directly (leave why direct): its next
     answers say so for ENDED_MS (CallAnswer.ended) */
  private endedWhy = new Map<number, number>();
  private nextK = 0;
  private loaded = false;
  private swept = 0;
  /* the relay switch (VOICE_CALL_RELAY; set by the route on every ask): off takes the relay from every call */
  relay = true;
  /* VOICE_CALLS off (callSwitch) */
  off = false;

  constructor(
    private facts: CallFacts,
    private store: CallStore | null = null,
    private bump: (uids: number[]) => void = (u) => socialChanged(...u),
  ) {}

  /* ---------- limits ---------- */

  /* true when over (the try counts only when it isn't) */
  over(kind: CallLimit, key: number | string, now: number, n = 1): boolean {
    const [max, ms] = LIMITS[kind];
    const k = `${kind}:${key}`;
    const list = (this.hits.get(k) ?? []).filter((t) => now - t < ms);
    if (list.length + n > max) {
      this.hits.set(k, list);
      return true;
    }
    for (let i = 0; i < n; i++) list.push(now);
    this.hits.set(k, list);
    if (this.hits.size > 20_000) for (const [hk, v] of this.hits) if (!v.length || now - v[v.length - 1] > 3_600_000) this.hits.delete(hk);
    return false;
  }

  /* ---------- the book ---------- */

  private ready(now: number) {
    if (this.loaded) return;
    this.loaded = true;
    for (const row of this.store?.load() ?? []) {
      try {
        const c = JSON.parse(row.data) as Call;
        if (!c || typeof c.id !== 'string' || !Array.isArray(c.members)) continue;
        /* (a restart: everyone's page has CALL_STALE_MS to come back, voice sessions start again) */
        for (const m of c.members) Object.assign(m, { seen: now, k: 0, r: false, inbox: [] });
        this.calls.set(c.id, c);
        this.index(c);
      } catch {
        /* a row that doesn't read is dropped */
      }
    }
    for (const c of [...this.calls.values()]) this.settle(c, now);
  }

  private index(c: Call) {
    for (const m of c.members) {
      if (m.state === 'in') this.inCall.set(m.uid, c.id);
      else {
        let s = this.ringing.get(m.uid);
        if (!s) this.ringing.set(m.uid, (s = new Set()));
        s.add(c.id);
      }
    }
  }
  private unRing(uid: number, id: string) {
    const s = this.ringing.get(uid);
    if (!s) return;
    s.delete(id);
    if (!s.size) this.ringing.delete(uid);
  }
  private remove(c: Call, m: Member) {
    c.members = c.members.filter((x) => x !== m);
    if (m.state === 'in') {
      if (this.inCall.get(m.uid) === c.id) this.inCall.delete(m.uid);
    } else this.unRing(m.uid, c.id);
  }

  private save(c: Call) {
    this.store?.save(c.id, JSON.stringify({ id: c.id, at: c.at, rev: c.rev, next: c.next, members: c.members.map(({ inbox: _i, k: _k, r: _r, seen: _s, ...m }) => m), ...(c.rp?.length ? { rp: c.rp } : {}) }), Date.now());
  }
  /* a change to the people: rev moves, the row is written, everyone in it (and every real ring) hears at their next poll */
  private changed(c: Call, also: number[] = []) {
    this.grant(c);
    c.rev++;
    if (this.calls.has(c.id)) this.save(c);
    this.bump([...new Set([...c.members.filter((m) => !m.ghost).map((m) => m.uid), ...also])]);
  }

  /* rings run out, closed pages drop off, and a call with one person and no ring (or nobody) ends; true when it changed */
  private settle(c: Call, now: number): boolean {
    let moved = false;
    const gone: number[] = [];
    for (const m of [...c.members]) {
      const out = m.state === 'ring' ? now >= m.ringUntil : now - m.seen > CALL_STALE_MS;
      if (!out) continue;
      this.remove(c, m);
      gone.push(m.uid);
      moved = true;
    }
    const ins = c.members.filter((m) => m.state === 'in');
    if (ins.length === 0 || (ins.length === 1 && !c.members.some((m) => m.state === 'ring'))) {
      for (const m of [...c.members]) {
        this.remove(c, m);
        if (!m.ghost) gone.push(m.uid);
      }
      this.calls.delete(c.id);
      this.store?.drop(c.id);
      this.bump([...new Set(gone)]);
      return true;
    }
    if (moved) this.changed(c, gone);
    return moved;
  }
  /* every call now and then (a ring that ran out with nobody asking) */
  sweep(now: number) {
    this.ready(now);
    if (now - this.swept < 5000) return;
    this.swept = now;
    for (const c of [...this.calls.values()]) this.settle(c, now);
  }
  private live(id: string, now: number): Call | null {
    this.ready(now);
    const c = this.calls.get(id);
    if (!c) return null;
    this.settle(c, now);
    if (this.calls.get(id) === c) this.fresh(c, now);
    return this.calls.get(id) ?? null;
  }
  /* each person as stored now (one indexed read of at most CALL_MAX rows): a moderator's mute holds from now, whether or
     not the muted page asks (its setup messages, everyone's view of it: tx), and an account marked under 13 leaves the
     call (a ring to it goes silent), as group voice drops it at its next poll; true when the people changed */
  private fresh(c: Call, now: number): boolean {
    const rows = new Map(this.facts.people(c.members.map((m) => m.uid)).map((r) => [r.uid, r]));
    let moved = false;
    const gone: number[] = [];
    for (const m of [...c.members]) {
      const r = rows.get(m.uid);
      if (!r) continue;
      if (m.state === 'in' && m.mutedUntil > now !== r.mutedUntil > now) moved = true;
      m.mutedUntil = r.mutedUntil;
      if (!r.kid) continue;
      if (m.state === 'in') {
        this.remove(c, m);
        gone.push(m.uid);
        moved = true;
      } else if (!m.ghost) {
        m.ghost = true;
        gone.push(m.uid);
        this.save(c);
      }
    }
    if (moved && this.settle(c, now)) return true;
    if (moved) this.changed(c, gone);
    else if (gone.length) this.bump(gone);
    return moved;
  }
  /* an account under 13 (the route refuses every call action of theirs): out of its call, its rings silent */
  forget(uid: number, now = Date.now()) {
    this.ready(now);
    this.leaveAny(uid, now);
    for (const id of [...(this.ringing.get(uid) ?? [])]) {
      const c = this.calls.get(id);
      const m = c?.members.find((x) => x.uid === uid && x.state === 'ring');
      if (c && m && !m.ghost) {
        m.ghost = true;
        this.save(c);
      }
    }
  }
  /* VOICE_CALLS off (callSwitch): every call ends, its row goes and its people hear at their next poll */
  endAll() {
    const uids: number[] = [];
    for (const c of this.calls.values()) {
      for (const m of c.members) if (!m.ghost) uids.push(m.uid);
      this.store?.drop(c.id);
    }
    this.calls.clear();
    this.inCall.clear();
    this.ringing.clear();
    if (uids.length) this.bump([...new Set(uids)]);
  }

  /* ---------- pairs ---------- */

  /* 3 or more in, the relay on: every pair of them gets the relay; down to two, nobody has it (the pair's pages make
     their connection again without it: game/voiceMesh.ts direct); true when the pairs changed */
  private grant(c: Call): boolean {
    const ins = c.members.filter((m) => m.state === 'in');
    if (ins.length < 3) {
      if (!c.rp) return false;
      delete c.rp;
      return true;
    }
    if (!this.relay) return false;
    const have = new Set(c.rp ?? []);
    let added = false;
    for (let i = 0; i < ins.length; i++)
      for (let j = i + 1; j < ins.length; j++) {
        const k = pairKey(ins[i].id, ins[j].id);
        if (have.has(k)) continue;
        have.add(k);
        added = true;
      }
    if (added) c.rp = [...have];
    return added;
  }
  /* this pair may use the relay now */
  private relayed(c: Call, a: Member, b: Member) {
    return this.relay && !!c.rp?.includes(pairKey(a.id, b.id));
  }
  /* a pair of yours with someone in the call now may */
  private relayAny(c: Call, me: Member) {
    return this.relay && c.members.some((o) => o !== me && o.state === 'in' && this.relayed(c, me, o));
  }

  private pairs(c: Call) {
    const ids = c.members.map((m) => m.uid);
    const f = new Set(this.facts.friendRows(ids).map(([a, b]) => `${a}:${b}`));
    const b = new Set(this.facts.blockRows(ids).map(([a, x]) => `${a}:${x}`));
    return {
      mutual: (x: number, y: number) => f.has(`${x}:${y}`) && f.has(`${y}:${x}`),
      blocked: (x: number, y: number) => b.has(`${x}:${y}`),
    };
  }
  private linkOf(c: Call, p: ReturnType<CallBook['pairs']>, me: Member, o: Member): CallLink {
    if (o === me) return 'self';
    if (p.blocked(me.uid, o.uid)) return 'blocked';
    if (p.blocked(o.uid, me.uid)) return 'none';
    if (p.mutual(me.uid, o.uid)) return 'direct';
    return me.r && o.r && this.relayed(c, me, o) ? 'relay' : 'none';
  }

  /* ---------- actions ---------- */

  /* ring `to` into c from `by`: silent (a ghost) when the person may not be rung; null when they're already in it */
  private ring(c: Call, by: Member, to: CallPerson, now: number, p: ReturnType<CallBook['pairs']>) {
    if (c.members.some((m) => m.uid === to.uid)) return null;
    const blocked = c.members.some((m) => p.blocked(m.uid, to.uid) || p.blocked(to.uid, m.uid));
    /* (one caller's rings to one person first, so a few accounts ringing someone can't use up their rung for everyone) */
    const ghost = !!to.kid || blocked || this.over('pair', `${by.uid}:${to.uid}`, now) || this.over('rung', to.uid, now);
    const m: Member = { id: ++c.next, uid: to.uid, name: to.name, state: 'ring', by: by.name, ...(ghost ? { ghost: true } : {}), ringUntil: now + CALL_RING_MS, seen: now, k: 0, r: false, mutedUntil: to.mutedUntil ?? 0, inbox: [] };
    c.members.push(m);
    let s = this.ringing.get(to.uid);
    if (!s) this.ringing.set(to.uid, (s = new Set()));
    s.add(c.id);
    return m;
  }

  /* the people `me` may ring: friends both ways (CALL_MSG.friends otherwise: the caller knows who their friends are) */
  private checkTo(me: CallPerson, to: CallPerson[]): string | null {
    if (!to.length || to.some((t) => t.uid === me.uid)) return CALL_MSG.friends;
    const ids = [me.uid, ...to.map((t) => t.uid)];
    const f = new Set(this.facts.friendRows(ids).map(([a, b]) => `${a}:${b}`));
    return to.every((t) => f.has(`${me.uid}:${t.uid}`) && f.has(`${t.uid}:${me.uid}`)) ? null : CALL_MSG.friends;
  }

  start(me: CallPerson, to: CallPerson[], now = Date.now()): CallResult {
    this.ready(now);
    if (me.kid) return { error: KID_MSG.voice, status: 403 };
    const uniq = [...new Map(to.map((t) => [t.uid, t])).values()];
    const bad = this.checkTo(me, uniq);
    if (bad) return { error: bad, status: 403 };
    if (uniq.length + 1 > CALL_MAX) return { error: CALL_MSG.full, status: 400 };
    /* glare: the one friend you call is ringing you in a call of just the two of you: that's an accept (never into a
       call with anyone else in it or ringing: you called one person) */
    if (uniq.length === 1) {
      for (const id of this.ringing.get(me.uid) ?? []) {
        const c = this.live(id, now);
        const mine = c?.members.find((m) => m.uid === me.uid && m.state === 'ring');
        if (c && mine && !mine.ghost && !mine.declined && c.members.length === 2 && c.members.some((m) => m.uid === uniq[0].uid && m.state === 'in')) return this.answer(me, id, true, now);
      }
    }
    if (this.over('starts', me.uid, now) || this.over('ringsMin', me.uid, now, uniq.length) || this.over('ringsHour', me.uid, now, uniq.length)) return { error: CALL_MSG.slow, status: 429 };
    this.leaveAny(me.uid, now);
    const c: Call = { id: newId(), at: now, rev: 0, next: 0, members: [] };
    const self: Member = { id: ++c.next, uid: me.uid, name: me.name, state: 'in', ringUntil: 0, seen: now, k: 0, r: false, mutedUntil: me.mutedUntil ?? 0, inbox: [] };
    c.members.push(self);
    this.calls.set(c.id, c);
    this.inCall.set(me.uid, c.id);
    const p = this.pairs({ ...c, members: [...c.members, ...uniq.map((t) => ({ uid: t.uid }) as Member)] });
    for (const t of uniq) this.ring(c, self, t, now, p);
    this.changed(c);
    return { call: this.view(me, c.id, now)! };
  }

  add(me: CallPerson, id: string, to: CallPerson[], now = Date.now()): CallResult {
    const c = this.live(id, now);
    const self = c?.members.find((m) => m.uid === me.uid && m.state === 'in');
    if (!c || !self) return { error: CALL_MSG.gone, status: 404 };
    const uniq = [...new Map(to.map((t) => [t.uid, t])).values()].filter((t) => !c.members.some((m) => m.uid === t.uid));
    if (!uniq.length) return { call: this.view(me, id, now)! };
    const bad = this.checkTo(me, uniq);
    if (bad) return { error: bad, status: 403 };
    if (c.members.length + uniq.length > CALL_MAX) return { error: CALL_MSG.full, status: 400 };
    if (this.over('ringsMin', me.uid, now, uniq.length) || this.over('ringsHour', me.uid, now, uniq.length)) return { error: CALL_MSG.slow, status: 429 };
    const p = this.pairs({ ...c, members: [...c.members, ...uniq.map((t) => ({ uid: t.uid }) as Member)] });
    for (const t of uniq) this.ring(c, self, t, now, p);
    this.changed(c);
    return { call: this.view(me, id, now)! };
  }

  answer(me: CallPerson, id: string, yes: boolean, now = Date.now()): CallResult {
    const c = this.live(id, now);
    const m = c?.members.find((x) => x.uid === me.uid);
    /* (only a live, real ring: an accept after a decline, a leave, the ring's end or for a ghost ring is refused the
       same way, so a replayed accept gets nothing) */
    if (!c || !m || m.state !== 'ring' || m.ghost || m.declined || now >= m.ringUntil) return { error: CALL_MSG.gone, status: 404 };
    if (!yes) {
      /* (silent: the call goes on showing the ring until it runs out) */
      m.declined = true;
      this.unRing(me.uid, id);
      this.save(c);
      this.bump([me.uid]);
      return { error: CALL_MSG.gone, status: 200 };
    }
    if (me.kid) return { error: KID_MSG.voice, status: 403 };
    /* (a block made while it rang) */
    const p = this.pairs(c);
    if (c.members.some((o) => o !== m && (p.blocked(o.uid, me.uid) || p.blocked(me.uid, o.uid)))) {
      m.declined = true;
      this.unRing(me.uid, id);
      return { error: CALL_MSG.gone, status: 404 };
    }
    this.leaveAny(me.uid, now, id);
    this.unRing(me.uid, id);
    m.state = 'in';
    m.seen = now;
    m.mutedUntil = me.mutedUntil ?? 0;
    this.inCall.set(me.uid, id);
    this.changed(c);
    return { call: this.view(me, id, now)! };
  }

  private leaveAny(uid: number, now: number, except?: string) {
    const id = this.inCall.get(uid);
    if (id && id !== except) this.leave(uid, id, now);
  }

  /* why direct: a call of two whose connection failed for good (the page found no direct path): the other is told */
  leave(uid: number, id: string, now = Date.now(), why?: 'direct'): boolean {
    this.ready(now);
    const c = this.calls.get(id);
    const m = c?.members.find((x) => x.uid === uid && x.state === 'in');
    if (!c || !m) return false;
    const others = c.members.filter((x) => x !== m && x.state === 'in').map((x) => x.uid);
    const two = others.length === 1 && c.members.length === 2;
    this.remove(c, m);
    if (!this.settle(c, now)) this.changed(c, [uid]);
    else if (why === 'direct' && two) {
      if (this.endedWhy.size > 10_000) for (const [k, at] of this.endedWhy) if (now - at > ENDED_MS) this.endedWhy.delete(k);
      this.endedWhy.set(others[0], now);
    }
    return true;
  }

  /* your page's voice session: a fresh k on each on (a reload never inherits an old connection); its relay
     credentials, if any, are asked for again (ice) */
  voice(me: CallPerson, id: string, on: boolean, now = Date.now()): CallResult {
    const c = this.live(id, now);
    const m = c?.members.find((x) => x.uid === me.uid && x.state === 'in');
    if (!c || !m) return { error: CALL_MSG.gone, status: 404 };
    if (this.over('voice', me.uid, now)) return { error: VOICE_MSG.slow, status: 429 };
    m.k = on ? ++this.nextK : 0;
    m.r = false;
    m.seen = now;
    m.mutedUntil = me.mutedUntil ?? 0;
    m.inbox = [];
    this.changed(c);
    return { call: this.view(me, id, now)! };
  }

  /* may this person's page have relay credentials (a pair of theirs may use the relay) */
  mayRelay(me: CallPerson, id: string, now = Date.now()): boolean {
    const c = this.live(id, now);
    const m = c?.members.find((x) => x.uid === me.uid && x.state === 'in');
    if (!c || !m || !m.k) return false;
    if (this.grant(c)) this.save(c);
    return this.relayAny(c, m);
  }
  /* World handed this page relay credentials (the ice route): its non-friends may link through the relay now; false
     when it may not have them any more (the call ended or the relay went off meanwhile) */
  relayHeld(me: CallPerson, id: string, now = Date.now()): boolean {
    if (!this.mayRelay(me, id, now)) return false;
    const c = this.calls.get(id)!;
    const m = c.members.find((x) => x.uid === me.uid && x.state === 'in')!;
    if (!m.r) {
      m.r = true;
      this.changed(c);
    }
    return true;
  }

  /* a setup message: true when it was passed on */
  rtc(me: CallPerson, id: string, to: unknown, k: unknown, d: unknown, now = Date.now()): boolean {
    const c = this.live(id, now);
    const mine = c?.members.find((x) => x.uid === me.uid && x.state === 'in');
    if (!c || !mine || !mine.k) return false;
    const o = typeof to === 'number' ? c.members.find((x) => x.id === to && x.state === 'in') : undefined;
    if (!o || o === mine || !o.k || o.k !== k) return false;
    const link = this.linkOf(c, this.pairs(c), mine, o);
    if (link !== 'direct' && link !== 'relay') return false;
    /* (friends: their addresses, and the relay's only when the pair may use it; anyone else: the relay's only) */
    const sig = cleanSignal(d, link === 'relay', link === 'direct' && !this.relayed(c, mine, o));
    if (!sig) return false;
    if (sig.sdp && Math.max(mine.mutedUntil, me.mutedUntil ?? 0) > now && sdpSends(sig.sdp.sdp)) return false;
    if (this.over('sig', me.uid, now)) return false;
    mine.seen = now;
    o.inbox = o.inbox.filter((x) => now - x.at < INBOX_MS);
    if (o.inbox.length >= INBOX_MAX) o.inbox.shift();
    o.inbox.push({ from: mine.id, k: mine.k, d: sig, at: now });
    return true;
  }

  /* ---------- views ---------- */

  /* your call as you see it (the waiting setup messages handed over), or null */
  view(me: CallPerson, id: string, now = Date.now()): CallView | null {
    const c = this.calls.get(id);
    const m = c?.members.find((x) => x.uid === me.uid && x.state === 'in');
    if (!c || !m) return null;
    m.seen = now;
    if (me.mutedUntil !== undefined) m.mutedUntil = me.mutedUntil;
    if (this.grant(c)) this.save(c);
    const p = this.pairs(c);
    const tx = m.mutedUntil <= now;
    const members: CallMember[] = c.members.map((o) => ({ id: o.id, name: o.name, state: o.state === 'in' ? 'in' : 'ringing', link: this.linkOf(c, p, m, o), ...(o.state === 'in' && o.k ? { v: true as const } : {}) }));
    const peers: CallView['peers'] = [];
    if (m.k) {
      for (const o of c.members) {
        if (o === m || o.state !== 'in' || !o.k) continue;
        const link = this.linkOf(c, p, m, o);
        if (link !== 'direct' && link !== 'relay') continue;
        peers.push({ id: o.id, k: o.k, tx: o.mutedUntil <= now, name: o.name, user: o.name, ...(link === 'direct' ? { d: true as const } : {}), ...(this.relayed(c, m, o) ? { rl: true as const } : {}) });
      }
    }
    /* (each cleaned again for the pair as it is now: a friendship ended, the relay gone or a mute since it was sent) */
    const rtc: NonNullable<CallView['rtc']> = [];
    for (const x of m.inbox) {
      const q = peers.find((y) => y.id === x.from && y.k === x.k);
      const o = q && c.members.find((y) => y.id === x.from);
      if (!q || !o || now - x.at >= INBOX_MS) continue;
      const sig = cleanSignal(x.d, !q.d, !!q.d && !q.rl);
      if (!sig || (sig.sdp && o.mutedUntil > now && sdpSends(sig.sdp.sdp))) continue;
      rtc.push({ from: x.from, k: x.k, d: sig });
    }
    m.inbox = [];
    const ro = !this.relay && c.members.filter((x) => x.state === 'in').length >= 3;
    return { id: c.id, rev: c.rev, you: m.id, k: m.k, tx, ...(tx ? {} : { why: VOICE_MSG.muted }), members, peers, ...(rtc.length ? { rtc } : {}), ...(this.relayAny(c, m) ? { g: true as const } : {}), ...(ro ? { ro: true as const } : {}) };
  }

  /* the calls ringing you now (never a ghost or a declined one) */
  rings(uid: number, now = Date.now()): CallRing[] {
    this.ready(now);
    const out: CallRing[] = [];
    for (const id of [...(this.ringing.get(uid) ?? [])]) {
      const c = this.live(id, now);
      const m = c?.members.find((x) => x.uid === uid && x.state === 'ring');
      if (!c || !m || m.ghost || m.declined) continue;
      /* (the person who rang them, while still in; else the call's first) */
      const from = c.members.find((x) => x.state === 'in' && x.name === m.by) ?? c.members.find((x) => x.state === 'in');
      out.push({ id, from: from?.name ?? '', with: c.members.filter((x) => x !== m && x !== from).map((x) => x.name), left: Math.max(0, m.ringUntil - now) });
    }
    return out;
  }

  answerFor(me: CallPerson, now = Date.now()): CallAnswer {
    this.sweep(now);
    const id = this.inCall.get(me.uid);
    const c = id ? this.live(id, now) : null;
    const call = c ? this.view(me, c.id, now) : null;
    const e = this.endedWhy.get(me.uid);
    if (e !== undefined && (call || now - e > ENDED_MS)) this.endedWhy.delete(me.uid);
    return { call, rings: this.rings(me.uid, now), ...(!call && e !== undefined && now - e <= ENDED_MS ? { ended: 'direct' as const } : {}) };
  }

  /* the social poll's part (SocialPoll.vc): from memory, no SQL */
  mark(uid: number, now = Date.now()): CallMark | undefined {
    if (this.off) return undefined;
    if (!this.loaded && !this.store) return undefined;
    this.ready(now);
    const id = this.inCall.get(uid);
    const c = id ? this.calls.get(id) : undefined;
    let n = 0;
    for (const rid of this.ringing.get(uid) ?? []) {
      const m = this.calls.get(rid)?.members.find((x) => x.uid === uid && x.state === 'ring');
      if (m && !m.ghost && !m.declined && now < m.ringUntil) n++;
    }
    if (!c && !n) return undefined;
    return { ...(c ? { c: c.id, r: c.rev } : {}), ...(n ? { n } : {}) };
  }

  /* tests */
  size() {
    return this.calls.size;
  }
}

/* ---------- World: the database's facts, the row, the routes ---------- */

const pairKey = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`);
/* (each list as one parameter: sqlChunks.ts IN_JSON) */
function sqlCallFacts(sql: Sql): CallFacts {
  return {
    friendRows: (ids) => sql.all<{ a: number; b: number }>(`SELECT user_id a, friend_id b FROM friends WHERE user_id IN ${IN_JSON} AND friend_id IN ${IN_JSON}`, jsonList(ids), jsonList(ids)).map((r) => [Number(r.a), Number(r.b)]),
    blockRows: (ids) => sql.all<{ a: number; b: number }>(`SELECT user_id a, blocked_id b FROM blocks WHERE user_id IN ${IN_JSON} AND blocked_id IN ${IN_JSON}`, jsonList(ids), jsonList(ids)).map((r) => [Number(r.a), Number(r.b)]),
    people: (ids) => sql.all<UserRow>(`SELECT id, age_band, muted_until FROM users WHERE id IN ${IN_JSON}`, jsonList(ids)).map((u) => ({ uid: Number(u.id), kid: isKid(u), mutedUntil: Number(u.muted_until ?? 0) })),
  };
}
function sqlCallStore(sql: Sql): CallStore {
  sql.exec('CREATE TABLE IF NOT EXISTS vcalls (id TEXT PRIMARY KEY, data TEXT NOT NULL, at INTEGER NOT NULL)');
  return {
    save: (id, data, at) => sql.run('INSERT OR REPLACE INTO vcalls (id, data, at) VALUES (?, ?, ?)', id, data, at),
    drop: (id) => sql.run('DELETE FROM vcalls WHERE id = ?', id),
    /* (a row older than 12 hours is a call nobody came back to: gone) */
    load: () => {
      sql.run('DELETE FROM vcalls WHERE at < ?', Date.now() - 12 * 3_600_000);
      return sql.all<{ id: string; data: string }>('SELECT id, data FROM vcalls');
    },
  };
}

/* The off switches (design section 7): World variables VOICE_CALLS (calls) and VOICE_CALL_RELAY (the relay for group
   calls), each on unless it says off ("off", "0", "false", "no") */
export const callsOn = (v: string | undefined | null) => !/^\s*(off|0|false|no)\s*$/i.test(v ?? '');

const books = new WeakMap<Sql, CallBook>();
/* VOICE_CALLS as last read for this database (api.ts sets it on every request): off ends every call at once */
const switches = new WeakMap<Sql, boolean>();
function callBook(sql: Sql): CallBook {
  let b = books.get(sql);
  if (!b) books.set(sql, (b = new CallBook(sqlCallFacts(sql), sqlCallStore(sql))));
  b.off = switches.get(sql) === false;
  return b;
}
export function callSwitch(sql: Sql, on: boolean) {
  if ((switches.get(sql) !== false) === on) return;
  switches.set(sql, on);
  const b = books.get(sql);
  if (!b) return;
  b.off = !on;
  if (!on) b.endAll();
}
/* the social poll's part, only once a call book exists for this database (no table made for a poll); none while off */
export function callMark(sql: Sql, uid: number): CallMark | undefined {
  if (switches.get(sql) === false) return undefined;
  return books.get(sql)?.mark(uid);
}
/* calls are off (VOICE_CALLS): the social poll says so (SocialPoll.co), and pages hide Call */
export const callsOff = (sql: Sql) => switches.get(sql) === false;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const person = (u: UserRow): CallPerson => ({ uid: u.id, name: u.name, kid: isKid(u), mutedUntil: Number(u.muted_until ?? 0) });

interface CallCtx {
  sql: Sql;
  user: UserRow | null;
  userByName(name: string): UserRow | undefined;
  on: boolean;
  /* the relay switch (VOICE_CALL_RELAY): unset is on */
  relay?: boolean;
  /* relay credentials for this account (api.ts: the relay budget, then Cloudflare's), when World has a relay */
  ice?: (u: UserRow) => Promise<CallIce>;
}

/* names to people (at most CALL_MAX; an unknown name reads as not a friend) */
function peopleOf(ctx: CallCtx, to: unknown): CallPerson[] | null {
  if (!Array.isArray(to) || !to.length || to.length > CALL_MAX) return null;
  const out: CallPerson[] = [];
  for (const n of to) {
    if (typeof n !== 'string' || n.length > 40) return null;
    const u = ctx.userByName(n.trim());
    if (!u || isBanned(u)) return null;
    out.push(person(u));
  }
  return out;
}

/* (a decline answers ok and no call: the page keeps the call it is in, if any) */
const answerOf = (r: CallResult) => ('error' in r ? json(r.status, r.status === 200 ? { ok: true } : { error: r.error }) : json(200, { call: r.call }));

export async function callRoute(ctx: CallCtx, req: Request, path: string): Promise<Response | null> {
  if (path !== '/api/call' && !path.startsWith('/api/call/')) return null;
  callSwitch(ctx.sql, ctx.on);
  if (!ctx.on) return json(404, { error: 'Not found.' });
  const u = ctx.user;
  if (!u) return json(401, { error: CALL_MSG.guest });
  const book = callBook(ctx.sql);
  book.relay = ctx.relay !== false;
  const me = person(u);
  const now = Date.now();
  /* (an account under 13, marked before or during a call: no call, no ring, every action refused; KID_LIMITS_LIVE) */
  if (me.kid) {
    book.forget(u.id, now);
    return path === '/api/call' && req.method === 'GET' ? json(200, { call: null, rings: [] }) : json(403, { error: KID_MSG.voice });
  }
  if (path === '/api/call' && req.method === 'GET') {
    if (book.over('asks', u.id, now)) return json(429, { error: VOICE_MSG.slow });
    return json(200, book.answerFor(me, now));
  }
  if (req.method !== 'POST') return json(405, { error: 'Not allowed.' });
  let b: Record<string, unknown> = {};
  try {
    const t = await req.text();
    if (t.length > 40_000) return json(413, { error: 'Too big.' });
    b = t ? (JSON.parse(t) as Record<string, unknown>) : {};
    if (!b || typeof b !== 'object') b = {};
  } catch {
    return json(400, { error: 'Bad request.' });
  }
  if (path === '/api/call') {
    const to = peopleOf(ctx, b.to);
    if (!to) return json(403, { error: CALL_MSG.friends });
    return answerOf(book.start(me, to, now));
  }
  const m = /^\/api\/call\/([0-9a-f]{18})\/(answer|add|leave|voice|ice|rtc)$/.exec(path);
  if (!m) return json(404, { error: 'Not found.' });
  const [, id, action] = m;
  switch (action) {
    case 'answer':
      return answerOf(book.answer(me, id, b.yes === true, now));
    case 'add': {
      const to = peopleOf(ctx, b.to);
      if (!to) return json(403, { error: CALL_MSG.friends });
      return answerOf(book.add(me, id, to, now));
    }
    case 'leave':
      book.leave(u.id, id, now, b.why === 'direct' ? 'direct' : undefined);
      return json(200, { ok: true });
    case 'voice':
      return answerOf(book.voice(me, id, b.on === true, now));
    case 'ice': {
      const stun: CallIce = { iceServers: PUBLIC_STUN, turn: false };
      if (!ctx.ice || !book.mayRelay(me, id, now)) return json(200, stun);
      if (book.over('ice', u.id, now)) return json(429, { error: VOICE_MSG.slow });
      const ice = await ctx.ice(u);
      /* (asked again after the wait: the call may have ended or the relay gone off meanwhile) */
      if (ice.turn && !book.relayHeld(me, id, Date.now())) return json(200, stun);
      return json(200, ice);
    }
    case 'rtc':
      book.rtc(me, id, b.to, b.k, b.d, now);
      return json(200, { ok: true });
  }
  return json(404, { error: 'Not found.' });
}
