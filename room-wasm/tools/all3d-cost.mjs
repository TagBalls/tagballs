import { readFileSync } from 'node:fs';

const [wasmPath, tracePath, runsArg] = process.argv.slice(2);
const tr = JSON.parse(readFileSync(tracePath, 'utf8'));
const mod = await WebAssembly.compile(readFileSync(wasmPath));
const enc = new TextEncoder();
const PLAYING = 2, BACK = 22, RUNS = Number(runsArg || 5);

async function open(all3d) {
  const imports = {};
  let x;
  for (const i of WebAssembly.Module.imports(mod)) {
    if (i.kind !== 'function') continue;
    (imports[i.module] ??= {})[i.name] = i.module === 'env' ? () => { throw new Error('panic'); } : i.module === 'wasi_snapshot_preview1' && i.name.startsWith('fd_') ? () => 0 : () => 0;
  }
  x = (await WebAssembly.instantiate(mod, imports)).exports;
  x.pred_all3d(all3d);
  const d = enc.encode(JSON.stringify({ map: tr.map, base: tr.base }));
  const at = x.room_buf(d.length);
  new Uint8Array(x.memory.buffer, at, d.length).set(d);
  if (x.pred_open() !== 0) throw new Error('pred_open');
  x.pred_jump3d(1);
  tr.ids.forEach((id, j) => x.pred_ball(id, tr.teams[j]));
  return x;
}
const pct = (a, q) => { const s = [...a].sort((u, v) => u - v); return s[Math.round((s.length - 1) * q)]; };
/* (all3d-trial-2) mode 0 today, 2 lock; samples pooled over the runs: one tick (pred_step forward from the first row, the
   page's own tick) and one rewind-and-replay of 22 ticks; wasm linear memory after 600 ticks */
for (const mode of [0, 2]) {
  const ticks = [], reps = [];
  let mem = 0;
  for (let run = 0; run < RUNS; run++) {
    const x = await open(mode);
    const T = tr.keys.length, n = tr.ids.length;
    for (let j = 0; j < n; j++) { const q = tr.rows[0][j]; x.pred_set(tr.ids[j], 1, q[0], q[1], q[2], q[3], q[4], q[5]); }
    for (let k = 0; k < T; k++) {
      for (let j = 0; j < n; j++) x.pred_keys(tr.ids[j], tr.keys[k][j], 0);
      const t0 = process.hrtime.bigint();
      x.pred_step(tr.t0 + 1 + k, PLAYING);
      ticks.push(Number(process.hrtime.bigint() - t0) / 1e3);
    }
    mem = x.memory.buffer.byteLength;
    for (let s = 0; s + BACK <= T; s++) {
      const t0 = process.hrtime.bigint();
      for (let j = 0; j < n; j++) { const q = tr.rows[s][j]; x.pred_set(tr.ids[j], 1, q[0], q[1], q[2], q[3], q[4], q[5]); }
      for (let k = s; k < s + BACK; k++) {
        for (let j = 0; j < n; j++) x.pred_keys(tr.ids[j], tr.keys[k][j], 0);
        x.pred_step(tr.t0 + 1 + k, PLAYING);
      }
      reps.push(Number(process.hrtime.bigint() - t0) / 1e3);
    }
  }
  const f = (a) => `med ${(pct(a, 0.5) / 1e3).toFixed(3)} p99 ${(pct(a, 0.99) / 1e3).toFixed(3)} max ${(pct(a, 1) / 1e3).toFixed(3)} n ${a.length}`;
  console.log(`a3wasm ${tracePath.split('/').pop()} ${['today', 'all3d', 'lock'][mode]} tick ms ${f(ticks)} | replay22 ms ${f(reps)} | memory after ${tr.keys.length} ticks + replays ${mem} bytes`);
}
