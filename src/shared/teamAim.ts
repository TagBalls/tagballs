
/* the page's hello asks for teammates' aims (off: none asked, none sent, none drawn) */
export const TEAM_AIM = true;
/* the snapshot's tagged block: (id u8, angle u8) pairs */
export const SNAP_TEAM_AIM_MARK = 0xb0;
/* an aim message: this byte, then the angle byte */
const BIN_AIM = 0x24;
/* the most often an aim goes out, ms: holding the egg, and not */
const AIM_GAP_CARRIER_MS = 100;
const AIM_GAP_OTHER_MS = 250;
/* the most teammates read from one block (a team is at most 16 in custom games; anything past that is dropped) */
const TEAM_AIM_MOST = 16;

const TURN = Math.PI * 2;

/* a direction (any length) as the wire's byte: a 256th of a turn, 0 along +x, growing toward +y; -1 for none */
export function quantAim(dx: number, dy: number): number {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0)) return -1;
  return Math.round((Math.atan2(dy, dx) / TURN) * 256) & 255;
}
/* the byte's angle, radians (-pi to pi) */
export function aimAngle(b: number): number {
  const a = ((b & 255) / 256) * TURN;
  return a > Math.PI ? a - TURN : a;
}
/* the message for the room */
export function encodeAim(b: number): Uint8Array {
  return Uint8Array.of(BIN_AIM, b & 255);
}
/* the block's aims by ball id (empty without one); an odd last byte and anything past TEAM_AIM_MOST are dropped, a
   repeated id keeps its first */
export function readTeamAims(b: Uint8Array | undefined): Map<number, number> {
  const m = new Map<number, number>();
  if (!b) return m;
  for (let k = 0; k + 1 < b.length && m.size < TEAM_AIM_MOST; k += 2) if (!m.has(b[k])) m.set(b[k], b[k + 1]);
  return m;
}

/* what goes out: the newest byte, on change, no more often than its gap (the carrier's while you hold the egg); a
   change held back by the gap goes when the gap is up */
export class AimSender {
  sent = -1;
  at = -Infinity;
  /* the byte to send now, or -1 (a few ms early is in time: the page asks once a frame, and 6 frames at 60 a second
     are 100 ms give or take a rounding) */
  want(b: number, carrier: boolean, now: number): number {
    if (b < 0 || b === this.sent) return -1;
    if (now - this.at < (carrier ? AIM_GAP_CARRIER_MS : AIM_GAP_OTHER_MS) - 4) return -1;
    this.sent = b;
    this.at = now;
    return b;
  }
  reset() {
    this.sent = -1;
    this.at = -Infinity;
  }
}

/* the angle a step closer to `to` along the shorter way round, by k (0 to 1) */
function turnToward(from: number, to: number, k: number): number {
  let d = (to - from) % TURN;
  if (d > Math.PI) d -= TURN;
  if (d < -Math.PI) d += TURN;
  const a = from + d * k;
  return a > Math.PI ? a - TURN : a < -Math.PI ? a + TURN : a;
}

/* how fast the drawn aim follows a new one and fades in or out, ms */
const AIM_EASE_MS = 60;
const AIM_FADE_MS = 160;

/* each teammate's drawn aim between the room's updates (4 to 10 a second): eased toward the newest angle, faded in when
   it appears and out when it stops showing */
export class AimSmoother {
  private rows = new Map<number, { a: number; to: number; k: number; on: boolean }>();
  private last = -1;
  /* this frame: `now` ms, the aims showing by id (radians); the drawn ones as [id, angle, opacity 0 to 1] */
  step(now: number, showing: ReadonlyMap<number, number>): [number, number, number][] {
    const dt = this.last < 0 ? 16 : Math.max(0, Math.min(100, now - this.last));
    this.last = now;
    const ease = 1 - Math.exp(-dt / AIM_EASE_MS), fade = dt / AIM_FADE_MS;
    for (const [id, to] of showing) {
      const r = this.rows.get(id);
      if (!r) this.rows.set(id, { a: to, to, k: 0, on: true });
      else {
        r.to = to;
        r.on = true;
      }
    }
    const out: [number, number, number][] = [];
    for (const [id, r] of this.rows) {
      if (!showing.has(id)) r.on = false;
      r.a = turnToward(r.a, r.to, ease);
      r.k = Math.max(0, Math.min(1, r.k + (r.on ? fade : -fade)));
      if (!r.on && r.k === 0) {
        this.rows.delete(id);
        continue;
      }
      out.push([id, r.a, r.k]);
    }
    return out;
  }
  clear() {
    this.rows.clear();
    this.last = -1;
  }
  get size() {
    return this.rows.size;
  }
}
