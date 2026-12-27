/* The Space's 10,000-tick hash scene (server-rs/src/space/scene.rs) in the wasm32 module built with room-wasm's `space`
   feature: every tick's hash as the native test's SPACE_HASH_OUT writes it ("<tick> <16 hex>"), and the step cost.
   Usage: node room-wasm/tools/space-hash.mjs <room.wasm> <out.txt> [--cost] [--browser <out.txt>]
   --browser: the same in Playwright's default headless chromium (never a window). One process; it starts nothing
   else but that browser, closed before it ends. */
import { readFileSync, writeFileSync } from 'node:fs';

const [wasmPath, outPath, ...rest] = process.argv.slice(2);
const bytes = readFileSync(wasmPath);
const TICKS = 10000;

/* the whole run, as a string, so the page runs the same text */
async function runScene(bytes, TICKS, cost) {
  /* (async compile and instance: a page may not do either for a module over 8 MB on its main thread, and the feature-on module is over) */
  const mod = await WebAssembly.compile(bytes);
  /* the imports as the page answers them (src/server/rsRoom.ts importsOf): the C's wasi libc runs its constructors
     before every export and asks for preopened folders from fd 3 up; EBADF (8) says there are none. Any other answer
     (ENOSYS, 52, as this runner gave first) makes it _Exit(71): proc_exit, then `unreachable` (space-03) */
  const EBADF = 8, ENOSYS = 52;
  const imp = {};
  for (const i of WebAssembly.Module.imports(mod)) {
    if (i.kind !== 'function') continue;
    (imp[i.module] ??= {})[i.name] =
      i.module === 'env' && (i.name === 'room_panic' || i.name === 'brain_panic')
        ? (p, n) => { throw new Error(`panic: ${new TextDecoder().decode(new Uint8Array(x.memory.buffer, p, n))}`); }
        : i.module === 'wasi_snapshot_preview1' && i.name.startsWith('fd_')
          ? () => EBADF
          : i.module === 'wasi_snapshot_preview1' && i.name === 'random_get'
            ? () => ENOSYS
            : () => { throw new Error(`${i.module}.${i.name} is not here`); };
  }
  let x;
  x = (await WebAssembly.instantiate(mod, imp)).exports;

  x.space_scene_new();
  const lines = [];
  for (let t = 1; t <= TICKS; t++) lines.push(`${t} ${BigInt.asUintN(64, x.space_scene_step()).toString(16).padStart(16, '0')}\n`);
  const out = { hashes: lines.join('') };
  if (cost) {
    out.cost = {};
    for (const [name, n] of [['28-body scene, 1,000 steps', 1000], ['28-body scene, first 60 steps', 60]]) {
      const us = [];
      for (let r = 0; r < 5; r++) {
        x.space_scene_new();
        const t0 = performance.now();
        for (let i = 0; i < n; i++) x.space_scene_step();
        us.push(((performance.now() - t0) * 1000) / n);
      }
      out.cost[name] = { median: [...us].sort((a, b) => a - b)[2], runs: us };
    }
    /* the ring (U4): the scene's first 1,000 ticks with a save after each step into a ring of 96 */
    const us = [];
    for (let r = 0; r < 5; r++) {
      x.space_scene_new();
      let save = 0;
      for (let i = 0; i < 1000; i++) {
        x.space_scene_step();
        const t0 = performance.now();
        x.space_scene_save();
        save += performance.now() - t0;
      }
      us.push((save * 1000) / 1000);
    }
    out.cost['save into the ring of 96, per tick'] = { median: [...us].sort((a, b) => a - b)[2], runs: us };
    out.memBytes = x.memory.buffer.byteLength;
  }
  return out;
}

const r = await runScene(bytes, TICKS, rest.includes('--cost'));
writeFileSync(outPath, r.hashes);
console.log(`space-hash node: tick ${TICKS} ${r.hashes.trimEnd().split('\n').pop().split(' ')[1]}`);
if (r.cost) for (const [k, v] of Object.entries(r.cost)) console.log(`space-hash node cost ${k}: median ${v.median.toFixed(2)} us/step, runs ${v.runs.map((u) => u.toFixed(2)).join(' ')}`);
if (r.memBytes) console.log(`space-hash node memory after the ring: ${r.memBytes} bytes`);

const bi = rest.indexOf('--browser');
if (bi >= 0) {
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const fn = `(${runScene.toString()})`;
    const res = await page.evaluate(([b64, src, ticks]) => {
      const b = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      return (0, eval)(src)(b, ticks, true); // (a promise: evaluate awaits it)
    }, [bytes.toString('base64'), fn, TICKS]);
    writeFileSync(rest[bi + 1], res.hashes);
    console.log(`space-hash chromium ${browser.version()}: tick ${TICKS} ${res.hashes.trimEnd().split('\n').pop().split(' ')[1]}`);
    for (const [k, v] of Object.entries(res.cost)) console.log(`space-hash chromium cost ${k}: median ${v.median.toFixed(2)} us/step`);
  } finally {
    await browser.close();
  }
}
