/* The proof for the page's predictor's first part (W7, server-rs predict.rs and snapdec.rs, room-wasm pred_*).
   Usage: node room-wasm/tools/predproof.mjs <room.wasm> <game>...   (each <game> with its <game>.shapes.json)
   Each recording plays on the module's room as tools/replay.mjs drives it (the room from its map, the recorded joins,
   leaves, messages, keys and brain keys, tick by tick). After each step:
   1. the decoder: the tick's snapshot frame (room_snap, everyone's) decoded and written back by Rust is the same bytes;
   2. the predictor (a second instance, as a page has its own): set from the last tick's snapshot (pred_snap: each ball
      made as the page makes it, its flags and keys), given the keys this tick's snapshot says each ball held, stepped
      once (pred_step with the room's tick and phase), must give each ball the place and speed this tick's snapshot says,
      to the float32 the wire carries. Balls whose tick had an event the predictor doesn't play (a pop, a respawn, a
      grab or cap changing what it carries, a ball new or gone) are left out and counted. The predictor's first step on
      each ball has no warm-start history (the room's world had the ball's contacts from the ticks before): counted
      apart.
   One process, recordings one after another; it starts nothing. */
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { RsRoom } from '../js/room.mjs';

const [wasmPath, ...games] = process.argv.slice(2);
if (!wasmPath || games.length === 0) {
  console.error('usage: node room-wasm/tools/predproof.mjs <room.wasm> <game>...');
  process.exit(2);
}
const mod = new WebAssembly.Module(readFileSync(wasmPath));
const enc = new TextEncoder();
const dec = new TextDecoder();

/* the predictor's instance, as the page holds one */
function predOf() {
  let panic = '';
  const imports = {};
  for (const i of WebAssembly.Module.imports(mod)) {
    if (i.kind !== 'function') continue;
    const m = (imports[i.module] ??= {});
    m[i.name] = i.module === 'env' ? (p, n) => void (panic = dec.decode(new Uint8Array(x.memory.buffer, p, n))) : i.module === 'wasi_snapshot_preview1' && i.name.startsWith('fd_') ? () => 8 : () => 52;
  }
  const x = new WebAssembly.Instance(mod, imports).exports;
  const put = (d) => {
    const at = x.room_buf(d.length);
    new Uint8Array(x.memory.buffer, at, d.length).set(d);
  };
  const rows = () => new Float64Array(x.memory.buffer, x.pred_rows(), x.pred_out_len() * x.pred_row());
  return { x, put, rows, panic: () => panic };
}

/* a snapshot frame's balls (protocol.ts decodeSnapshot's numbers): id, flags byte, x, y, vx, vy, keys, w */
function balls(f) {
  const v = new DataView(f.buffer, f.byteOffset, f.byteLength);
  const n = f[9], out = [];
  let o = 11;
  for (let i = 0; i < n; i++) {
    const b = { id: f[o], flags: f[o + 1], x: v.getFloat32(o + 2, true), y: v.getFloat32(o + 6, true), vx: v.getFloat32(o + 10, true), vy: v.getFloat32(o + 14, true), keys: f[o + 18], w: v.getFloat32(o + 19, true) };
    o += 23;
    if (b.flags & 128) o += 8;
    if (b.keys & 0x40) {
      b.ext = Array.from(f.subarray(o, o + 7));
      o += 7;
    }
    if (b.keys & 0x20) o += 7 + (f[o] & 0x80 ? 2 : 0);
    out.push(b);
  }
  return out;
}

let failed = 0;
const d0 = (rows, k, b) => (k < rows.length ? Math.max(...[[2, b.x], [3, b.y], [5, b.vx], [6, b.vy], [7, b.w]].map(([j, v]) => Math.abs(rows[k + j] - v))) : Infinity);
const tot = { frames: 0, same: 0, balls: 0, exact: 0, events: 0, fresh: 0, freshExact: 0 };
for (const game of games) {
  const name = basename(game).replace(/\.game$/, '');
  const js = JSON.parse(readFileSync(`${game}.shapes.json`, 'utf8'));
  const g = readFileSync(game);
  const dv = new DataView(g.buffer, g.byteOffset, g.byteLength);
  const room = new RsRoom(mod);
  const teams = js.players.map((p) => p.team0 ?? p.team);
  const t0 = typeof js.t0 === 'number' ? js.t0 : 1_794_830_400_000;
  room.open({ map: js.map, base: js, teams }, 0, false);
  const P = predOf();
  P.put(enc.encode(JSON.stringify({ map: js.map, base: js })));
  if (P.x.pred_open() !== 0) throw new Error(`${name}: pred_open refused`);
  const un = P.x.pred_unfit();
  const unfit = dec.decode(new Uint8Array(P.x.memory.buffer, P.x.room_out(), un).slice());
  const r = { frames: 0, same: 0, balls: 0, exact: 0, events: 0, fresh: 0, freshExact: 0 };
  let prev = null, first = '';
  /* a ball's ticks known to the predictor (0: just made) */
  const age = new Map();
  let o = 0;
  const u32 = () => ((o += 4), dv.getUint32(o - 4, true));
  try {
    while (o < g.length) {
      const t = u32();
      const n = g[o++];
      const keys = [];
      for (let k = 0; k < n; k++) {
        const id = g[o++];
        keys.push([id, u32()]);
      }
      const m = u32();
      const recs = [];
      for (let k = 0; k < m; k++) {
        const kind = g[o++];
        const l = u32();
        recs.push([kind, g.subarray(o, o + l)]);
        o += l;
      }
      const now = t0 + (Math.max(t, 1) - 1) * 1000 / 60;
      for (const [, d] of recs.filter((x) => x[0] === 5)) {
        const v = JSON.parse(dec.decode(d));
        if (v.join) {
          room.now(now);
          room.join(v.join);
        } else if (typeof v.leave === 'number') room.leave(v.leave);
        else if (typeof v.brain === 'string') room.brainReady(v.brain === 'up');
        else if (typeof v.drop === 'number') room.drop(v.drop);
        else if (typeof v.back === 'number') room.back(v.back);
        else if (v.vote) {
          room.now(now);
          room.msg(v.vote.id ?? 0, { t: 'vote', mapId: v.vote.mapId });
        } else if (v.msg) {
          room.now(now);
          room.msg(v.msg.id ?? 0, v.msg.m);
        }
      }
      for (const [id, sent] of keys) room.keys(id, sent);
      const stateTick = (d) => new DataView(d.buffer, d.byteOffset + 1, 4).getUint32(0, true);
      const tick0 = room.x.room_tick();
      for (const [, d] of recs.filter((x) => x[0] === 4 && x[1].length >= 5 && stateTick(x[1]) <= tick0)) room.brainHeard(d);
      room.day(t0 + (t * 1000) / 60);
      const tick = room.step();
      for (const [, d] of recs.filter((x) => x[0] === 4 && x[1].length >= 5 && stateTick(x[1]) >= tick)) room.brainHeard(d);
      const snap = room.snap(0);
      /* 1. the decoder */
      r.frames++;
      P.put(snap);
      const rt = P.x.pred_roundtrip();
      if (rt === 1) r.same++;
      else first ||= `tick ${tick}: the decoder ${rt < 0 ? 'refused' : 'wrote back other bytes for'} the snapshot`;
      /* 2. the predictor, from the last tick's snapshot */
      const peek = JSON.parse(dec.decode(room.got(room.x.room_peek())));
      const now2 = balls(snap);
      if (prev && !unfit) {
        for (const p of peek.players) if (prev.balls.some((b) => b.id === p.id)) P.x.pred_ball(p.id, p.team);
        P.put(prev.frame);
        P.x.pred_snap();
        for (const b of now2) {
          const was = prev.balls.find((x) => x.id === b.id);
          if (was) P.x.pred_keys(b.id, b.keys & 31, (was.flags & 14 ? 1 : 0) | (was.flags & 16 ? 2 : 0));
        }
        P.x.pred_step(tick, peek.phase);
        const rows = P.rows();
        for (const b of now2) {
          const was = prev.balls.find((x) => x.id === b.id);
          if (!was) continue;
          /* (an event the predictor doesn't play this tick: alive changed, what it carries changed, a powerup changed) */
          if ((was.flags & 31) !== (b.flags & 31) || !(b.flags & 1)) {
            r.events++;
            continue;
          }
          let k = 0;
          while (k < rows.length && rows[k] !== b.id) k += P.x.pred_row();
          const ok = k < rows.length && rows[k + 1] === 1 && Math.fround(rows[k + 2]) === b.x && Math.fround(rows[k + 3]) === b.y && Math.fround(rows[k + 5]) === b.vx && Math.fround(rows[k + 6]) === b.vy && Math.fround(rows[k + 7]) === b.w;
          const fresh = (age.get(b.id) ?? 0) < 2;
          if (fresh) {
            r.fresh++;
            if (ok) r.freshExact++;
          } else {
            r.balls++;
            if (ok) r.exact++;
            else {
              const d = k < rows.length ? Math.max(...[[2, b.x], [3, b.y], [5, b.vx], [6, b.vy], [7, b.w]].map(([j, v]) => Math.abs(rows[k + j] - v))) : Infinity;
              const sp = Math.hypot(b.vx, b.vy) - Math.hypot(was.vx, was.vy);
              if (d < 1e-4) {
                r.tiny = (r.tiny ?? 0) + 1;
                if (now2.some((c) => c.id !== b.id && (c.flags & 1) && Math.hypot(c.x - b.x, c.y - b.y) < 1.2)) r.tinyNear = (r.tinyNear ?? 0) + 1;
              }
              else if (sp > 1) r.kick = (r.kick ?? 0) + 1;
              else r.big = (r.big ?? 0) + 1;
            }
            if (!ok && process.env.SHOW2 && d0(rows, k, b) >= 1e-4 && Math.hypot(b.vx, b.vy) - Math.hypot(was.vx, was.vy) <= 1) console.log(`   ${name} tick ${tick} ball ${b.id}: predicted ${[2, 3, 5, 6, 7].map((j) => rows[k + j].toFixed(5)).join(' ')}; snapshot ${[b.x, b.y, b.vx, b.vy, b.w].map((v) => v.toFixed(5)).join(' ')} keys ${b.keys} ext ${b.ext ?? '-'}`);
          }
        }
        for (const b of now2) age.set(b.id, (age.get(b.id) ?? 0) + 1);
      }
      prev = { frame: snap, balls: now2 };
    }
  } catch (e) {
    first ||= `stopped: ${room.panic || P.panic() || e.message}`;
  }
  room.close();
  for (const k of Object.keys(tot)) tot[k] += r[k];
  const bad = r.same !== r.frames || !!first;
  if (bad) failed++;
  const pct = (a, b) => (b ? ((100 * a) / b).toFixed(2) : '-');
  console.log(`   misses: ${r.tiny ?? 0} under 1e-4 (${r.tinyNear ?? 0} touching another ball), ${r.kick ?? 0} sped up over 1 t/s (a pad, a bomb), ${r.big ?? 0} other`);
  console.log(`${name}: decoder ${r.same} of ${r.frames} frames the same bytes; predictor ${unfit ? `refuses it (${unfit})` : `${r.exact} of ${r.balls} ball-ticks exact (${pct(r.exact, r.balls)} %), first ticks ${r.freshExact} of ${r.fresh}, ${r.events} with events left out`}${first ? `; first: ${first}` : ''}`);
}
const pct = (a, b) => (b ? ((100 * a) / b).toFixed(3) : '-');
console.log(`all: decoder ${tot.same} of ${tot.frames}; predictor ${tot.exact} of ${tot.balls} ball-ticks exact (${pct(tot.exact, tot.balls)} %), first ticks ${tot.freshExact} of ${tot.fresh}, ${tot.events} with events left out`);
process.exit(failed ? 1 : 0);
