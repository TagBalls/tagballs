/* The proof for room-wasm (W1): recorded games played on the Rust room's module in Node, through the boundary only.
   Usage: node room-wasm/tools/replay.mjs <room.wasm> <out dir> <game>...   (each <game> with its <game>.shapes.json)
   For each recording, as `FROM_MAP=1 tb-rooms compare` drives tb-rooms (compare.rs, harness without BRAIN_RS): the room
   from its map and base, then tick by tick the recording's joins, leaves, votes and messages, the people's keys, the
   recorded brain's keys before and after the step (the bots on the TypeScript room's brain, as recorded), the step.
   Checked here: each snapshot body against the TypeScript room's (kind 1, byte for byte) and the brain's messages
   against the TypeScript room's (roster as JSON, states byte for byte). Written to <out dir>: <name>.calls (every
   boundary call, for the native twin) and <name>.digests (each tick's digest: snapshot, messages, brain messages).
   Then `room-native <name>.calls <name>.digests` plays the same calls natively and says where they differ.
   A `.inp` (tb-rooms golden inputs: a recording's inputs only, no TypeScript outputs) is played the same way with
   nothing to check against but the native twin (room-wasm/tools/corpus.sh: wasm against native on the golden corpus).
   One process, one recording after another; it starts nothing. */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, join } from 'node:path';
import { RsRoom } from '../js/room.mjs';

const [wasmPath, outDir, ...games] = process.argv.slice(2);
if (!wasmPath || !outDir || games.length === 0) {
  console.error('usage: node room-wasm/tools/replay.mjs <room.wasm> <out dir> <game>...');
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });
const mod = new WebAssembly.Module(readFileSync(wasmPath));
const dec = new TextDecoder();
const FF = Uint8Array.of(0xff);
let failed = 0;

/* the room's messages for the brain at room_brain_out: [kind (1 text), bytes] */
function brainMsgs(raw) {
  const out = [];
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  for (let o = 0; o < raw.length; ) {
    const k = raw[o], n = dv.getUint32(o + 1, true);
    out.push([k, raw.subarray(o + 5, o + 5 + n)]);
    o += 5 + n;
  }
  return out;
}
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const jsonEq = (a, b) => {
  try {
    return JSON.stringify(JSON.parse(dec.decode(a))) === JSON.stringify(JSON.parse(dec.decode(b)));
  } catch {
    return false;
  }
};

for (const game of games) {
  /* (REPLAY_PATH_NAMES=1: the whole path as the name, for a corpus whose games share names across folders) */
  const name = (process.env.REPLAY_PATH_NAMES === '1' ? game.replace(/[^A-Za-z0-9.-]/g, '_') : basename(game)).replace(/\.(game|inp)$/, '');
  const inputsOnly = game.endsWith('.inp');
  const js = JSON.parse(readFileSync(`${game}.shapes.json`, 'utf8'));
  const g = readFileSync(game);
  const dv = new DataView(g.buffer, g.byteOffset, g.byteLength);
  const room = new RsRoom(mod, { log: true });
  const teams = js.players.map((p) => p.team0 ?? p.team);
  const t0 = typeof js.t0 === 'number' ? js.t0 : 1_794_830_400_000;
  /* what the driver can't give the room through the boundary (compare.rs sets these on the room directly) */
  const unsupported = [];
  if (js.wjOff === true) unsupported.push('wjOff');
  if (js.saved && typeof js.saved === 'object') unsupported.push('saved rotation');
  if (js.defaultEmotes == null) unsupported.push('old emotes');
  if (typeof js.guestChat === 'string') unsupported.push('guestChat');
  if (js.kudos === true) unsupported.push('kudos');
  if (js.challenge) unsupported.push('challenge');
  if (js.players.some((p) => p.ip || p.staff || p.role)) unsupported.push('players’ networks or staff');
  room.open({ map: js.map, base: js, teams }, 0, false);
  const digests = [];
  let snaps = 0, snapsSame = 0, brainMsgsN = 0, brainSame = 0, stepNs = 0n, steps = 0;
  let first = null;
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
      let want = null;
      const recs = [];
      for (let k = 0; k < m; k++) {
        const kind = g[o++];
        const l = u32();
        const d = g.subarray(o, o + l);
        o += l;
        if (kind === 1) want = d;
        else if (kind >= 2) recs.push([kind, d]);
      }
      const now = t0 + (Math.max(t, 1) - 1) * 1000 / 60;
      for (const [, d] of recs.filter((r) => r[0] === 5)) {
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
        } else if (v.host && !unsupported.includes('World’s host calls')) unsupported.push('World’s host calls');
      }
      for (const [id, sent] of keys) room.keys(id, sent);
      const stateTick = (d) => new DataView(d.buffer, d.byteOffset + 1, 4).getUint32(0, true);
      const tick0 = room.x.room_tick();
      for (const [, d] of recs.filter((r) => r[0] === 4 && r[1].length >= 5 && stateTick(r[1]) <= tick0)) room.brainHeard(d);
      room.day(t0 + (t * 1000) / 60);
      const a = process.hrtime.bigint();
      const tick = room.step();
      stepNs += process.hrtime.bigint() - a;
      steps++;
      const snap = room.snap(0), msgs = room.msgsRaw(0), bo = room.brainOutRaw();
      digests.push(`${tick} ${createHash('sha1').update(snap).update(FF).update(msgs).update(FF).update(bo).digest('hex')}`);
      if (want) {
        snaps++;
        if (same(snap, want)) snapsSame++;
        else first ??= `tick ${t}: the snapshot body differs from the TypeScript room's (${snap.length} bytes, theirs ${want.length})`;
      }
      const mine = brainMsgs(bo), theirs = recs.filter((r) => r[0] === 2 || r[0] === 3);
      brainMsgsN += Math.max(mine.length, theirs.length);
      for (let k = 0; k < Math.min(mine.length, theirs.length); k++) {
        const ok = mine[k][0] === 1 ? theirs[k][0] === 2 && jsonEq(mine[k][1], theirs[k][1]) : theirs[k][0] === 3 && same(mine[k][1], theirs[k][1]);
        if (ok) brainSame++;
        else if (!inputsOnly) first ??= `tick ${t}: a brain message differs from the TypeScript room's`;
      }
      if (!inputsOnly && mine.length !== theirs.length) first ??= `tick ${t}: the room sent the brain ${mine.length} messages, the TypeScript room ${theirs.length}`;
      for (const [, d] of recs.filter((r) => r[0] === 4 && r[1].length >= 5 && stateTick(r[1]) >= tick)) room.brainHeard(d);
    }
    room.close();
  } catch (e) {
    first = `stopped: ${room.panic || e.message}`;
    failed++;
  }
  writeFileSync(join(outDir, `${name}.calls`), room.calls());
  writeFileSync(join(outDir, `${name}.digests`), digests.join('\n') + '\n');
  const ms = Number(stepNs) / 1e6 / Math.max(steps, 1);
  const ok = (inputsOnly || (snaps > 0 && snapsSame === snaps && brainSame === brainMsgsN)) && !first;
  if (!ok) failed++;
  if (inputsOnly) console.log(`${name}: ${steps} steps (inputs only: the native twin checks)${unsupported.length ? `; not given to the room: ${unsupported.join(', ')}` : ''}${first ? `; first: ${first}` : ''}; wasm step ${ms.toFixed(4)} ms a tick`);
  else console.log(`${name}: ${steps} steps; snapshots ${snapsSame} of ${snaps} identical to the TypeScript room's, brain messages ${brainSame} of ${brainMsgsN}${unsupported.length ? `; not given to the room: ${unsupported.join(', ')}` : ''}${first ? `; first: ${first}` : ''}; wasm step ${ms.toFixed(4)} ms a tick`);
}
process.exit(failed ? 1 : 0);
