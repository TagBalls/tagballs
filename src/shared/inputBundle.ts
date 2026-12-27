/* Redundant inputs (shared/lossyLive.ts INPUT_REDUNDANT): one packet carries the newest input and the last few key
   changes before it, each with its tick, so a lost packet's change still reaches the room at its own tick with the next
   one. The room applies each tick once (server/inputDedupe.ts).

   BIN_INPUT_R: type u8 (0x20 | 1 when an ack follows), count u8 (1 to 8), [ack u16: the low 16 bits of the newest
   snapshot tick the page expanded, shared/wireAcked.ts], then the entries newest first: the first with its seq (u32),
   each later one with how many ticks before the one ahead of it (u8, 1 to 255); each then a byte of what follows
   (1: keys from KEY_BOOST up, 2: an aim), the keys' low byte, [the high byte], [the aim u16]. A plain bundle of the
   newest input and three changes is 19 bytes.
   BIN_ACK: 0x22, ack u16: a page on a lossy link with nothing else to send this tick (redundant inputs off). */
const BIN_INPUT_R = 0x20;
const BIN_ACK = 0x22;
export type InputEntry = { seq: number; keys: number; aim: number };
const MAX = 8;

/* `list` oldest first, the newest last; ack < 0: none */
export function encodeBundle(list: InputEntry[], ack = -1): Uint8Array {
  const n = Math.min(MAX, list.length);
  let size = 2 + (ack >= 0 ? 2 : 0) + 4;
  for (let i = 0; i < n; i++) {
    const e = list[list.length - 1 - i];
    size += (i ? 1 : 0) + 2 + ((e.keys >>> 8) & 0xff ? 1 : 0) + (e.aim ? 2 : 0);
  }
  const b = new Uint8Array(size);
  b[0] = BIN_INPUT_R | (ack >= 0 ? 1 : 0);
  let o = 2;
  if (ack >= 0) {
    b[o++] = ack & 0xff;
    b[o++] = (ack >>> 8) & 0xff;
  }
  let count = 0;
  for (let i = 0; i < n; i++) {
    const e = list[list.length - 1 - i];
    if (i === 0) {
      b[o++] = e.seq & 0xff;
      b[o++] = (e.seq >>> 8) & 0xff;
      b[o++] = (e.seq >>> 16) & 0xff;
      b[o++] = (e.seq >>> 24) & 0xff;
    } else {
      const d = list[list.length - i].seq - e.seq;
      /* (too far back for a byte, or out of order: the rest stays out) */
      if (d < 1 || d > 255) break;
      b[o++] = d;
    }
    const hi = (e.keys >>> 8) & 0xff;
    b[o++] = (hi ? 1 : 0) | (e.aim ? 2 : 0);
    b[o++] = e.keys & 0xff;
    if (hi) b[o++] = hi;
    if (e.aim) {
      b[o++] = e.aim & 0xff;
      b[o++] = (e.aim >>> 8) & 0xff;
    }
    count++;
  }
  b[1] = count;
  return o === size ? b : b.slice(0, o);
}

export function encodeAck(ack: number) {
  return new Uint8Array([BIN_ACK, ack & 0xff, (ack >>> 8) & 0xff]);
}
