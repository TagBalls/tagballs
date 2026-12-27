/* Two or more builds of the Rust room's module on the same call logs (tools/replay.mjs and smoke.mjs write them):
   whether they compute the same, and what a step costs on each. For each log, every module plays it ROUNDS times
   (default 3), interleaved (the order turns each round), after one warm-up play each. Per module: the median ms of a
   room_step, the median ms of the whole log, and one digest of every step's snapshot, messages and brain messages and
   every room_take; the modules must have one digest each and all the same (else it says DIFFERENT and exits 1).
   Timings only count on a quiet machine (1-minute load under 20); the digests count at any load.
   Usage: node room-wasm/tools/modbench.mjs <a.wasm> <b.wasm> [<c.wasm> ...] -- <log.calls>...   env ROUNDS=3.
   One process, the logs one after another; it starts nothing. */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename } from 'node:path';

const args = process.argv.slice(2);
const cut = args.indexOf('--');
const mods = cut > 0 ? args.slice(0, cut) : [];
const logs = cut > 0 ? args.slice(cut + 1) : [];
if (mods.length < 2 || logs.length === 0) {
  console.error('usage: node room-wasm/tools/modbench.mjs <a.wasm> <b.wasm> [...] -- <log.calls>...');
  process.exit(2);
}
const ROUNDS = Math.max(1, Number(process.env.ROUNDS ?? 3));
const EBADF = 8, ENOSYS = 52;
const dec = new TextDecoder();

/* the module's imports as js/room.mjs gives them: the panic's message, the C's stdio (EBADF) and entropy (ENOSYS) */
function imports(mod, st) {
  const out = {};
  for (const i of WebAssembly.Module.imports(mod)) {
    if (i.kind !== 'function') continue;
    const m = (out[i.module] ??= {});
    m[i.name] = i.module === 'env' ? (p, n) => void (st.panic = dec.decode(new Uint8Array(st.x.memory.buffer, p, n))) : i.name.startsWith('fd_') ? () => EBADF : i.name === 'random_get' ? () => ENOSYS : () => { throw new Error(`${i.module}.${i.name}`); };
  }
  return out;
}

/* one play of a call log (the format js/room.mjs Log writes) */
function play(mod, calls) {
  const dv = new DataView(calls.buffer, calls.byteOffset, calls.byteLength);
  const st = {};
  const x = (st.x = new WebAssembly.Instance(mod, imports(mod, st)).exports);
  let o = 0;
  const u8 = () => calls[o++];
  const u32 = () => ((o += 4), dv.getUint32(o - 4, true));
  const f64 = () => ((o += 8), dv.getFloat64(o - 8, true));
  const bytes = () => { const n = u32(); o += n; return calls.subarray(o - n, o); };
  const put = (d) => { const p = x.room_buf(d.length); new Uint8Array(x.memory.buffer, p, d.length).set(d); };
  const got = (n) => new Uint8Array(x.memory.buffer, x.room_out(), n);
  const h = createHash('sha1');
  let stepNs = 0n, steps = 0;
  const t0 = process.hrtime.bigint();
  while (o < calls.length) {
    const c = u8();
    switch (c) {
      case 1: { const seed = u32(), bots = u32(); put(bytes()); x.room_open(seed, bots); break; }
      case 2: x.room_now(f64()); break;
      case 14: x.room_day(f64()); break;
      case 3: put(bytes()); u32(); x.room_join(); break;
      case 4: { const t = u32(); put(bytes()); u32(); x.room_add_bot(t); break; }
      case 5: x.room_leave(u32()); break;
      case 6: x.room_drop(u32()); break;
      case 7: x.room_back(u32()); break;
      case 8: { const id = u32(), s = u32(); x.room_keys(id, s); break; }
      case 9: { const id = u32(); put(bytes()); x.room_msg(id); break; }
      case 10: x.room_brain_ready(u32()); break;
      case 11: put(bytes()); x.room_brain_heard(); break;
      case 12: {
        const a = process.hrtime.bigint();
        x.room_step();
        stepNs += process.hrtime.bigint() - a;
        steps++;
        h.update(got(x.room_snap(0)));
        h.update(got(x.room_msgs(0)));
        h.update(got(x.room_brain_out()));
        break;
      }
      case 13: x.room_close(); break;
      case 15: put(bytes()); u32(); x.room_connect(); break;
      case 16: { const cn = u32(), op = u32(); put(bytes()); x.room_in(cn, op); break; }
      case 17: h.update(got(x.room_take(u32()))); break;
      case 18: x.room_disconnect(u32()); break;
      default: throw new Error(`call ${c} at byte ${o - 1}`);
    }
  }
  if (st.panic) h.update(`panic ${st.panic}`);
  return { step: Number(stepNs) / 1e6 / Math.max(1, steps), all: Number(process.hrtime.bigint() - t0) / 1e6, digest: h.digest('hex').slice(0, 16), steps };
}

const compiled = mods.map((m) => new WebAssembly.Module(readFileSync(m)));
const med = (a) => [...a].sort((p, q) => p - q)[Math.floor(a.length / 2)];
let differ = 0;
for (const log of logs) {
  const calls = readFileSync(log);
  const res = mods.map(() => []);
  /* (a warm-up play each: the process's and each module's tier-up) */
  for (const m of compiled) play(m, calls);
  for (let r = 0; r < ROUNDS; r++) {
    const order = r % 2 ? [...compiled.keys()].reverse() : [...compiled.keys()];
    for (const k of order) res[k].push(play(compiled[k], calls));
  }
  const digests = new Set(res.flat().map((x) => x.digest));
  if (digests.size !== 1) differ++;
  for (const [k, m] of mods.entries()) {
    const d = [...new Set(res[k].map((x) => x.digest))].join('/');
    console.log(`${basename(log)} ${basename(m)}: step ${med(res[k].map((x) => x.step)).toFixed(4)} ms, log ${med(res[k].map((x) => x.all)).toFixed(0)} ms, ${res[k][0].steps} steps, digest ${d}`);
  }
  console.log(`${basename(log)}: ${digests.size === 1 ? 'same' : 'DIFFERENT'} on ${mods.length} modules`);
}
console.log(`${logs.length - differ} of ${logs.length} logs the same on every module`);
process.exit(differ ? 1 : 0);
