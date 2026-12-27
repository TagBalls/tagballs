/* The page's predictor with the Jump 3D rule (handover-01), in the module built with room-wasm's `space` feature,
   against the server's room: the native test (server-rs/src/predict_j3_test.rs, TB_J3_TRACE=<trace.json>) wrote the
   room's run (map, start, keys, each tick's x y angle vx vy w height vz as f64 bits). Here the module's predictor plays
   the same keys: every tick's bits compared (the first differing tick named), then a 22-tick replay after every tick
   (across the jump, the landing and the edge fall), then the costs: one step, and a 22-tick replay, microseconds
   (5 runs, the median).
   Usage: node room-wasm/tools/j3-pred.mjs <room.wasm> <trace.json> [--cost]
   One process, nothing started. The module compiles and instances asynchronously (over 8 MB with the feature). */
import { readFileSync } from 'node:fs';

const [wasmPath, tracePath, ...rest] = process.argv.slice(2);
const tr = JSON.parse(readFileSync(tracePath, 'utf8'));
const mod = await WebAssembly.compile(readFileSync(wasmPath));
const dec = new TextDecoder(), enc = new TextEncoder();
const PLAYING = 2;

async function predOf() {
  let panic = '';
  const imports = {};
  for (const i of WebAssembly.Module.imports(mod)) {
    if (i.kind !== 'function') continue;
    const m = (imports[i.module] ??= {});
    m[i.name] = i.module === 'env' ? (p, n) => { panic = dec.decode(new Uint8Array(x.memory.buffer, p, n)); throw new Error(`panic: ${panic}`); } : i.module === 'wasi_snapshot_preview1' && i.name.startsWith('fd_') ? () => 8 : () => 52;
  }
  const x = (await WebAssembly.instantiate(mod, imports)).exports;
  const d = enc.encode(JSON.stringify({ map: tr.map, base: tr.base }));
  /* (the pointer first: room_buf may grow the memory, which detaches a buffer read before it) */
  const at = x.room_buf(d.length);
  new Uint8Array(x.memory.buffer, at, d.length).set(d);
  if (x.pred_open() !== 0) throw new Error('pred_open');
  x.pred_jump3d(1);
  x.pred_ball(tr.id, 1);
  const set = (r) => x.pred_set(tr.id, 1, r[0], r[1], r[2], r[3], r[4], r[5]);
  const row = () => {
    const n = Math.min(64, x.pred_j3_row(tr.id));
    const o = x.room_out();
    return [...new BigUint64Array(x.memory.buffer.slice(o, o + n))].map((b) => b.toString(16).padStart(16, '0'));
  };
  const step = (k) => {
    x.pred_keys(tr.id, tr.keys[k], 0);
    x.pred_step(tr.t0 + 1 + k, PLAYING);
  };
  return { x, set, row, step };
}
const f64 = (h) => new Float64Array(new BigUint64Array([BigInt('0x' + h)]).buffer)[0];
const want = tr.rows, want64 = want.map((r) => r.map(f64)), N = want.length - 1, BACK = 22;
const FIELDS = ['x', 'y', 'angle', 'vx', 'vy', 'w', 'z', 'vz'];
const diff = (a, b) => a.findIndex((v, j) => v !== b[j]);

/* straight */
let p = await predOf();
p.set(want64[0]);
let first = null;
for (let k = 0; k < N; k++) {
  p.step(k);
  const g = p.row(), j = diff(g, want[k + 1]);
  if (j >= 0 && !first) first = `tick ${k + 1} ${FIELDS[j]}: module ${f64(g[j])} room ${want64[k + 1][j]}`;
}
const up = want64.findIndex((r) => r[6] > 0), down = want64.findIndex((r, k) => k > up && r[6] === 0), off = want64.findIndex((r, k) => k > down && r[6] > 0);
console.log(`straight: ${N} ticks (up ${up}, landed ${down}, off the edge ${off}): ${first ? 'FIRST DIFFERENCE ' + first : 'all bits equal'}`);

/* a 22-tick replay after every tick, corrected as the page corrects (server-rs j3_page_test.rs page_fix,
   rustPredictMaps.ts push): the place always, the height row only where the page's world differs from the
   predictor's newest row (no row means "the server's height is the page's newest", wire rule 4). A trace without
   `air` (an older native test) cannot be corrected so: that run says so. `bare` is the old harness (the place only,
   never a height row): not what any page does since cb80b747d8, kept as a printed control only */
const srvAir = tr.air?.map((a) => [f64(a[0]), f64(a[1]), a[2], a[3], f64(a[4]), a[5]]);
function newest(q) {
  const n = q.x.pred_air_rows(), R = q.x.pred_air_row(), o = q.x.room_out();
  const r = new Float64Array(q.x.memory.buffer.slice(o, o + n * 8));
  for (let i = 0; i + R <= n; i += R) if (r[i] === tr.id) return [r[i + 1], r[i + 2], r[i + 3], r[i + 4], r[i + 5], r[i + 6]];
  return null;
}
const same = (a, b) => a.every((v, j) => Object.is(v, b[j]));
function pageFix(q, k0, had) {
  const srv = srvAir[k0], s = want64[k0];
  const world = srv[0] > 0 || srv[3] ? srv : had[0] > 0 || had[3] ? [0, 0, srv[2], 0, srv[4], srv[5]] : [had[0], had[1], had[2], had[3], srv[4], srv[5]];
  q.x.pred_set(tr.id, 1, s[0], s[1], s[2], s[3], s[4], s[5]);
  if (!same(world, had)) q.x.pred_air(tr.id, world[0], world[1], world[2], world[3], world[4], world[5], -1);
}
async function replay(bare) {
  const q = await predOf();
  q.set(want64[0]);
  let bad = null;
  for (let k = 0; k < N; k++) {
    q.step(k);
    const n = k + 1;
    if (n > BACK) {
      if (bare) q.set(want64[n - BACK]);
      else pageFix(q, n - BACK, newest(q) ?? [0, 0, 0, 0, NaN, 0]);
      for (let i = n - BACK; i < n; i++) q.step(i);
    }
    const j = diff(q.row(), want[n]);
    if (j >= 0 && !bad) bad = `tick ${n} ${FIELDS[j]}: module ${f64(q.row()[j])} room ${want64[n][j]}`;
  }
  return bad;
}
if (srvAir) {
  const bad = await replay(false);
  console.log(`replay ${BACK} after each tick (page's correction): ${bad ? 'FIRST DIFFERENCE ' + bad : 'all bits equal'}`);
} else console.log(`replay ${BACK} after each tick: NOT RUN (the trace has no height rows; rerun the native test of this tree)`);
const bare = await replay(true);
console.log(`control, place only (no page does this): ${bare ? 'first difference ' + bare : 'all bits equal'}`);

if (rest.includes('--cost')) {
  const med = (a) => a.sort((u, v) => u - v)[a.length >> 1];
  const steps = [], backs = [];
  for (let run = 0; run < 5; run++) {
    const q = await predOf();
    q.set(want64[0]);
    let t0 = process.hrtime.bigint();
    for (let k = 0; k < N; k++) q.step(k);
    steps.push(Number(process.hrtime.bigint() - t0) / 1e3 / N);
    /* replays ending at each tick from the jump to the end (the ball in the air or just landed or falling) */
    const q2 = await predOf();
    q2.set(want64[0]);
    for (let k = 0; k < BACK + up; k++) q2.step(k);
    let n = 0;
    t0 = process.hrtime.bigint();
    for (let e = BACK + up; e <= N; e++, n++) {
      q2.set(want64[e - BACK]);
      for (let k = e - BACK; k < e; k++) q2.step(k);
    }
    backs.push(Number(process.hrtime.bigint() - t0) / 1e3 / n);
  }
  console.log(`cost (5 runs, median): step ${med(steps).toFixed(1)} us; ${BACK}-tick replay ${med(backs).toFixed(0)} us; runs step ${steps.map((v) => v.toFixed(1)).join(' ')}; replay ${backs.map((v) => v.toFixed(0)).join(' ')}`);
}
