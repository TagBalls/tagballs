/* What a page can see of packet loss on its own link (shared/adaptiveLive.ts).
   - StallDetector, on a WebSocket: TCP hides loss as lateness. A lost segment holds every snapshot behind it until
     the retransmit lands (head-of-line blocking), so the page sees a gap, then the held snapshots at once. It measures
     three things a snapshot: (1) the gap since the last one against what the room sent (ticks apart times the tick:
     `over` = gap - sent), (2) ticks that never came (`missing`: none on TCP unless the room skipped them; counted and
     shown, never evidence by itself), (3) the input echo (adapt-04, shared/adaptiveLive.ts STALE_MS): how long the
     oldest input the room had not heard has been out, over the round trip. It says whose fault a gap is: a room that
     stopped sends fresh snapshots when it runs again, a link that held them delivers old ones; and it is the way up's
     own signal (an up stall), with its own bar.
     A stall (adapt-03): the gap is at least STALL_INTERVALS send intervals and over STALL_MS, AND `over` is more than
     JITTER_K times the link's own smoothed jitter (the running median of |over|), AND the page's own frames were not
     late across it (beat: a hitch here, or a hidden tab, is not the link). So one late packet is not a stall, and a
     link that only jitters, however much, has no stalls: its late packets are its ordinary lateness. (adapt-04) It counts only
     when the echo says the snapshot came old (STALE_MS); else it is the room's (roomStalls). An up stall: a snapshot on
     time whose echo is over ACK_MS (or ACK_K times the jitter).
     Sustained: a second holds one mark (MARK_APART_MS); it fires at FIRE_MARKS marks inside FIRE_WINDOW_MS (stalls in 5
     different seconds of 10), or SLOW_MARKS inside SLOW_WINDOW_MS (bursts of loss with quiet seconds between).
   - SeqLoss, on WebTransport: snapshots are datagrams, so loss shows directly as ticks that never came; it counts one
     stretch, judged by lib/netPath.ts endStretch. */
import type { Tally } from '../lib/netPath';
import { ACK_K, ACK_MS, ECHO_WINDOW_MS, FIRE_MARKS, FIRE_WINDOW_MS, JITTER_K, MARK_APART_MS, OWN_HITCH_MS, SLOW_MARKS, SLOW_WINDOW_MS, STALE_K, STALE_MS, STALL_INTERVALS, STALL_MS } from '../../shared/adaptiveLive';

const TICK_MS = 1000 / 60;
/* inputs in flight kept at most (two seconds of one a tick; older ones are dropped, never a slow scan) */
const SENDS_KEPT = 120;
/* the running median of a stream: a step up when the sample is over it, down when under (a sign tracker: no window kept,
   and a stall's own huge sample moves it one step like any other, so loss does not raise the bar it must clear) */
const toward = (m: number, x: number) => (x > m ? m + Math.max(0.05, m / 24) : x < m ? Math.max(0, m - Math.max(0.05, m / 24)) : m);

export class StallDetector {
  private lastSnap = 0;
  private lastTick = 0;
  private lastBeat = 0;
  /* the newest gap between two frames over OWN_HITCH_MS */
  private hitchFrom = 0;
  private hitchTo = 0;
  /* ticks between two snapshots when none is skipped: the smallest step seen (1 at 60 a second, 2 at 30) */
  private step = 0;
  private marks: number[] = [];
  /* the link's smoothed jitter, ms: the running median of |gap - sent| */
  jitter = 2;
  /* (adapt-04) inputs sent and not yet heard: seq, send time, ... in order; the least echo of this and the last half
     window, and when this half began */
  private sends: number[] = [];
  private rttNow = Infinity;
  private rttOld = Infinity;
  private rttAt = 0;
  /* gaps that met the gap rule but whose snapshot came fresh (the room, not the link); the most `stale` seen */
  roomStalls = 0;
  staleMost = 0;
  stalls = 0;
  ackStalls = 0;
  missing = 0;
  fired = false;
  constructor(private need = FIRE_MARKS, private windowMs = FIRE_WINDOW_MS, private apartMs = MARK_APART_MS) {}
  /* a frame drawn (never called in a hidden tab: every gap is the page's own then) */
  beat(now: number) {
    if (this.lastBeat && now - this.lastBeat > OWN_HITCH_MS) {
      this.hitchFrom = this.lastBeat;
      this.hitchTo = now;
    }
    this.lastBeat = now;
  }
  /* (adapt-04) an input went out (its seq, when): the echo's other end */
  sent(seq: number, at: number) {
    const n = this.sends.length;
    if (n && seq <= this.sends[n - 2]) return;
    this.sends.push(seq, at);
    if (n > 2 * SENDS_KEPT) this.sends.splice(0, n - 2 * SENDS_KEPT);
  }
  /* (adapt-04) whether the detector is reading snapshots now (the page's heartbeat goes every ECHO_EVERY ticks then) */
  get armed() {
    return this.lastSnap > 0 && !this.fired;
  }
  /* (adapt-04) the input echo at a snapshot that says the room had heard up to `heard`: the least echo of the window is
     the round trip; `stale` (ms) how much later than that the oldest input not yet heard has been out, or NaN when every
     input sent was heard */
  private echo(now: number, heard: number): number {
    const s = this.sends;
    let k = 0;
    while (k < s.length && s[k] <= heard) k += 2;
    /* (the newest heard: a round trip sample, its send to this arrival) */
    if (k) {
      const e = now - s[k - 1];
      if (now - this.rttAt > ECHO_WINDOW_MS / 2) {
        this.rttOld = this.rttNow;
        this.rttNow = Infinity;
        this.rttAt = now;
      }
      if (e < this.rttNow) this.rttNow = e;
      s.splice(0, k);
    }
    const rtt = Math.min(this.rttNow, this.rttOld);
    if (!s.length || rtt === Infinity) return NaN;
    return now - s[1] - rtt;
  }
  /* a snapshot arrived (its tick; the newest input the room had heard at it, ack + queued, when known); true once,
     when the link is judged lossy */
  snap(now: number, tick = 0, heard = -1): boolean {
    const from = this.lastSnap;
    const was = this.lastTick;
    this.lastSnap = now;
    this.lastTick = tick;
    const stale = heard >= 0 ? this.echo(now, heard) : NaN;
    if (stale === stale && stale > this.staleMost) this.staleMost = stale;
    if (!from || this.fired) return false;
    const gap = now - from;
    let sent = (this.step || 1) * TICK_MS;
    if (tick && was) {
      const d = tick - was;
      /* (a tick going back: a new game) */
      if (d <= 0) return false;
      if (!this.step || d < this.step) this.step = d;
      sent = d * TICK_MS;
      this.missing += Math.max(0, Math.round(d / this.step) - 1);
    }
    /* (the page's own: a late frame over the gap, or no frame since before it) */
    if (!this.lastBeat || now - this.lastBeat > OWN_HITCH_MS || (this.hitchTo > from && this.hitchFrom < now)) return false;
    const over = gap - sent;
    const bar = JITTER_K * this.jitter;
    let seen = false;
    const gapStall = gap > STALL_MS && gap >= STALL_INTERVALS * (this.step || 1) * TICK_MS - 0.01 && over > bar;
    if (gapStall) {
      /* (adapt-04: and the echo says the snapshot was old when it came: the room had made it and the link held it) */
      if (stale > Math.max(STALE_MS, STALE_K * this.jitter)) {
        this.stalls++;
        seen = true;
      } else this.roomStalls++;
    } else if (stale > Math.max(ACK_MS, ACK_K * this.jitter)) {
      /* (on time, but an input has been on its way up too long: the way up holds it) */
      this.ackStalls++;
      seen = true;
    }
    this.jitter = toward(this.jitter, Math.abs(over));
    if (!seen) return false;
    if (this.marks.length && now - this.marks[this.marks.length - 1] < this.apartMs) return false;
    this.marks.push(now);
    while (this.marks.length && this.marks[0] <= now - SLOW_WINDOW_MS) this.marks.shift();
    let fast = 0;
    for (const m of this.marks) if (m > now - this.windowMs) fast++;
    if (fast < this.need && (!SLOW_MARKS || this.marks.length < SLOW_MARKS)) return false;
    this.fired = true;
    return true;
  }
  /* a new connection, or the game stopped sending (a pause, the end): the next gap is not a stall */
  rest() {
    this.lastSnap = 0;
    this.lastTick = 0;
  }
  reset() {
    this.lastSnap = 0;
    this.lastTick = 0;
    this.marks = [];
    this.stalls = this.ackStalls = this.roomStalls = this.missing = this.staleMost = 0;
    this.jitter = 2;
    this.sends = [];
    this.rttNow = this.rttOld = Infinity;
    this.rttAt = 0;
    this.step = 0;
    this.fired = false;
  }
}

export class SeqLoss {
  private last = 0;
  private lastAt = 0;
  /* ticks between two snapshots when none is lost: the smallest step seen (1 at 60 a second, 2 at 30) */
  private step = 0;
  got = 0;
  missing = 0;
  ms = 0;
  snap(tick: number, now: number) {
    const d = tick - this.last;
    const dt = now - this.lastAt;
    const first = !this.last;
    this.last = tick;
    this.lastAt = now;
    /* (the first, a tick going back (a new game), or a long silence (a pause, a redial): nothing to count across) */
    if (first || d <= 0 || dt > 2000) return;
    if (!this.step || d < this.step) this.step = d;
    this.got++;
    this.ms += dt;
    this.missing += Math.max(0, Math.round(d / this.step) - 1);
  }
  get rate() {
    return this.got + this.missing ? this.missing / (this.got + this.missing) : 0;
  }
  get tally(): Tally {
    return { ms: this.ms, got: this.got, miss: this.missing };
  }
  reset() {
    this.last = this.lastAt = this.step = this.got = this.missing = this.ms = 0;
  }
}
