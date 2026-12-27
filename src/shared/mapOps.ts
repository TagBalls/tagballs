/* Live co-editing, the sync model (server: src/server/cowork.ts, editor: src/client/editor/collab.ts).

 Every edit is an op: a MapPatch (shared/mapPatch.ts) plus who made it (cid, a random id per editor tab), its number
 from that tab (n, 1, 2, 3...) and the server sequence it was made on top of (base). The server puts ops in one order
 and numbers them (seq); everyone applies them in that order, so every copy ends up the same.

 - Tiles and fields are last writer wins: two people setting the same tile at once both see the one the server
   ordered last. Fields (name, links, portals...) are replaced whole, so the same rule holds for them.
 - An op made on an older base is rebased by the server on the ops it missed (rebase): a tile edit moves with any
   resize in between (its shift), and a resize puts back other people's tile edits made meanwhile, moved with it.
 - Each tab keeps its unconfirmed ops (pending) and shows them on top of the server's copy (SyncDoc.view). When an op
   comes back from the server the server's version replaces it, so a rebased op ends up the same everywhere.
 - The server keeps the last LOG_KEEP ops. Reconnecting with a seq inside that window gets just the missed ops;
   older (or after a restart) gets the whole map. A tab resends its pending ops after reconnecting; the server skips
   any it already applied (by cid and n), so nothing is applied twice.
 - Undo is per person: history snapshots are rebased on everyone else's ops (rebaseSnapshot), so undoing only takes
   back your own changes. */
import type { MapDef } from './map';
import { applyPatch, diffMap, type MapPatch } from './mapPatch';

/* from a tab: its nth op, made on top of server seq `base` */
interface ClientOp { n: number; base: number; p: MapPatch }
/* from the server, in order: by is the member id in the session */
export interface SeqOp { seq: number; by: number; cid: string; n: number; p: MapPatch }

const LOG_KEEP = 1000;

export const isCid = (c: unknown): c is string => typeof c === 'string' && /^[a-z0-9]{4,24}$/.test(c);
export const newCid = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');

/* The same patch with its tiles moved by (dx, dy). Tiles that end up outside the map are skipped when applied. */
function shiftTiles(p: MapPatch, dx: number, dy: number): MapPatch {
  if ((!p.tiles && !p.lt) || (!dx && !dy)) return p;
  return {
    ...p,
    ...(p.tiles ? { tiles: p.tiles.map(([x, y, c]) => [x + dx, y + dy, c] as [number, number, string]) } : {}),
    /* (layer tiles move the same way) */
    ...(p.lt ? { lt: p.lt.map(([l, x, y, c]) => [l, x + dx, y + dy, c] as [number, number, number, string]) } : {}),
  };
}

/* An op made on top of an older copy, put over `since`: the other tabs' ops ordered after its base, in order. */
function rebase(p: MapPatch, since: SeqOp[]): MapPatch {
  if (!since.length) return p;
  if (p.rows) {
    /* a resize: their tile edits since go back on top, moved with the content. A resize of theirs in between
       wins over the tile edits before it (they were made on a shape this one never saw). */
    const [dx, dy] = p.shift ?? [0, 0];
    let tiles: [number, number, string][] = [];
    for (const o of since) {
      if (o.p.rows) tiles = [];
      else if (o.p.tiles) tiles = tiles.concat(o.p.tiles);
    }
    if (!tiles.length) return p;
    const merged = applyPatch({ tiles: p.rows } as MapDef, shiftTiles({ tiles }, dx, dy)).tiles;
    return { ...p, rows: merged };
  }
  if (p.tiles || p.lt) {
    let dx = 0, dy = 0;
    for (const o of since) {
      if (!o.p.rows) continue;
      dx += o.p.shift?.[0] ?? 0;
      dy += o.p.shift?.[1] ?? 0;
    }
    return shiftTiles(p, dx, dy);
  }
  return p;
}

/* The server's copy: the map, its sequence and the ops it can still hand to someone catching up. */
export class OpLog {
  seq = 0;
  log: SeqOp[] = [];
  /* the highest op number applied from each tab */
  applied = new Map<string, number>();
  constructor(public def: MapDef) {}

  /* Puts one op in order: null if it's a resend of one already applied. */
  submit(cid: string, by: number, op: ClientOp): SeqOp | null {
    if ((this.applied.get(cid) ?? 0) >= op.n) return null;
    let p = op.p;
    if (op.base < this.seq) {
      const missed = this.since(op.base);
      /* older than the log: applied as sent */
      if (missed) p = rebase(p, missed.filter((o) => o.cid !== cid));
    }
    this.def = applyPatch(this.def, p);
    const out: SeqOp = { seq: ++this.seq, by, cid, n: op.n, p };
    this.applied.set(cid, op.n);
    this.log.push(out);
    if (this.log.length > LOG_KEEP) this.log.splice(0, this.log.length - LOG_KEEP);
    return out;
  }

  /* The ops after `seq`, or null if the log no longer reaches back that far (send the whole map then). */
  since(seq: number): SeqOp[] | null {
    if (!Number.isInteger(seq) || seq < 0 || seq > this.seq) return null;
    if (seq === this.seq) return [];
    const first = this.log[0]?.seq;
    if (first === undefined || seq + 1 < first) return null;
    return this.log.filter((o) => o.seq > seq);
  }
}

/* One tab's copy: what the server confirmed, plus its own ops on their way. */
export class SyncDoc {
  pending: ClientOp[] = [];
  /* other tabs' ops since the oldest pending op's base, to rebase pending ops on for the view */
  private recent: SeqOp[] = [];
  private n = 0;
  constructor(readonly cid: string, public confirmed: MapDef, public seq = 0) {}

  /* Your edit: queued as pending; send what this returns. */
  local(p: MapPatch): ClientOp {
    const op = { n: ++this.n, base: this.seq, p };
    this.pending.push(op);
    return op;
  }

  /* An op from the server. False if one is missing in between (ask for a catch-up). */
  remote(o: SeqOp): boolean {
    if (o.seq <= this.seq) return true;
    if (o.seq !== this.seq + 1) return false;
    this.confirmed = applyPatch(this.confirmed, o.p);
    this.seq = o.seq;
    if (o.cid === this.cid) this.pending = this.pending.filter((q) => q.n > o.n);
    else this.recent.push(o);
    const oldest = this.pending.length ? Math.min(...this.pending.map((q) => q.base)) : this.seq;
    if (this.recent.length && this.recent[0].seq <= oldest) this.recent = this.recent.filter((r) => r.seq > oldest);
    return true;
  }

  /* The whole map from the server (joining, or too far behind to catch up). `ack`: the last op of yours it applied. */
  reset(def: MapDef, seq: number, ack = 0) {
    this.confirmed = def;
    this.seq = seq;
    this.recent = [];
    this.pending = this.pending.filter((q) => q.n > ack);
  }

  /* What you see: the server's copy with your pending ops on top. */
  view(): MapDef {
    let d = this.confirmed;
    for (const q of this.pending) d = applyPatch(d, rebase(q.p, this.recent.filter((o) => o.seq > q.base)));
    return d;
  }
}

/* An undo snapshot, kept true after someone else's op: `before` and `after` are your view either side of it. Their
   edits go into it (so undo never takes them back); after a resize, your own differences move with the content. */
export function rebaseSnapshot(snap: MapDef, before: MapDef, after: MapDef, p: MapPatch): MapDef {
  if (!p.rows) return applyPatch(snap, p);
  const mine = diffMap(before, snap);
  if (!mine) return after;
  /* a snapshot of another shape (before your own resize) can't be lined up */
  if (mine.rows) return applyPatch(snap, p);
  const [dx, dy] = p.shift ?? [0, 0];
  return applyPatch(after, shiftTiles(mine, dx, dy));
}
