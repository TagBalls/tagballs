import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { buildC, cacheDir as brainCacheDir, readStamp, sourceHash, toolchain as brainToolchain, wasmHash } from './brain-rs-wasm.mjs';
import { wasmOpt, withWasmOpt } from './lib/wasmOpt.mjs';

const root = resolve(new URL('..', import.meta.url).pathname);
const crate = join(root, 'room-wasm');
export const WASM = join(root, 'src/server/room_rs.wasm');
const STAMP = join(root, 'src/server/room_rs.stamp');
export const TEST_WASM = join(root, 'src/server/room_rs_test.wasm');
const TEST_STAMP = join(root, 'src/server/room_rs_test.stamp');
const cargoHome = resolve(process.env.CARGO_HOME || join(homedir(), '.cargo'));
const remap = [`--remap-path-prefix=${cargoHome}=/cargo`, `--remap-path-prefix=${root}=/tagballs`];

const walk = (d, ok, out = []) => {
  for (const e of readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const p = join(d, e.name);
    if (e.isDirectory()) walk(p, ok, out);
    else if (ok(e.name)) out.push(p);
  }
  return out;
};
/* every file the build reads */
export function sourceFiles() {
  const out = [join(crate, 'Cargo.toml'), join(crate, 'Cargo.lock'), join(crate, 'build.rs')];
  walk(join(crate, 'src'), (n) => n.endsWith('.rs'), out);
  walk(join(root, 'server-rs/src'), (n) => n.endsWith('.rs'), out);
  walk(join(root, 'server-rs/maps'), (n) => n.endsWith('.json'), out);
  walk(join(root, 'server-rs/csrc'), (n) => /\.(c|h)$/.test(n), out);
  /* (tb.pathTo's boundary, taken by path from the brain's crate: lib.rs mod path_to) */
  out.push(join(root, 'brain-wasm/src/path_to.rs'));
  for (const f of ['server-rs/build.rs', 'server-rs/tests/room-base.json', 'native/box2d/tb2.c', 'native/box2d/patch-box2d.sh', 'native/box2d/onepoint.patch', 'scripts/brain-rs-wasm.mjs', 'scripts/room-wasm.mjs', 'scripts/lib/wasmOpt.mjs']) out.push(join(root, f));
  return out;
}
/* the brain's toolchain and wasm-opt (the shipped module's last step; the test build and plant don't need it) */
export const toolchain = (test = false) => withWasmOpt(brainToolchain(), !test);
export const treeKey = (tc = toolchain()) => sourceHash(sourceFiles(), tc.text);
export const cacheDir = () => (process.env.ROOM_RS_CACHE ? resolve(process.env.ROOM_RS_CACHE) : join(dirname(brainCacheDir()), 'room-rs'));

export const ensureTarget = (kind = '') => process.env.ROOM_RS_SHARED_TARGET === '1' ? join(cacheDir(), kind ? `target-${kind}` : 'target') : join(crate, 'target', kind ? `ensure-${kind}` : 'ensure');

/* this tree's own crates (Cargo.lock packages with no source): the ones whose fingerprints a stale entry can name */
export function localCrates(lock = join(crate, 'Cargo.lock')) {
  const out = [];
  for (const b of readFileSync(lock, 'utf8').split(/\n\[\[package\]\]\n/).slice(1)) {
    const n = /^name = "([^"]+)"/m.exec(b);
    if (n && !/^source = /m.test(b)) out.push(n[1]);
  }
  return out;
}

/* removes the fingerprints and build-script folders of `names` in every profile folder of `target`; returns the count */
export function clearFingerprints(target, names) {
  let n = 0;
  const dirs = [join(target, 'release')];
  if (existsSync(target)) for (const t of readdirSync(target)) if (existsSync(join(target, t, 'release'))) dirs.push(join(target, t, 'release'));
  for (const d of dirs) for (const sub of ['.fingerprint', 'build']) {
    const f = join(d, sub);
    if (!existsSync(f)) continue;
    for (const e of readdirSync(f)) if (names.some((m) => e.startsWith(`${m}-`) || e.startsWith(`${m.replace(/-/g, '_')}-`))) { rmSync(join(f, e), { recursive: true, force: true }); n++; }
  }
  return n;
}

/* the real error: from its first error or panic line, 20 lines (else the last 20) */
export function errorHead(text, lines = 20) {
  const l = text.split('\n').filter((x) => x.trim());
  const i = l.findIndex((x) => /^error|panicked|^\s*Caused by/.test(x));
  return (i >= 0 ? l.slice(i, i + lines) : l.slice(-lines)).join('\n');
}

/* a failure with a compiler diagnostic is the code's; one inside RETRY_S seconds without one is the cache's */
export const compilerError = (text) => /^error\[E\d+\]|^error: could not compile|^error: aborting due to/m.test(text);
const RETRY_S = Number(process.env.ROOM_RS_RETRY_S || 5);

/* cargo, its stderr shown and kept; a quick failure with no compiler error retries once with this tree's fingerprints
   cleared in `target`; a failure throws with the first 20 lines of the real error. Capped at ROOM_RS_CARGO_CAP s (3600) */
export function cargoBuild(args, target, env, run = (a, e) => spawnSync('cargo', a, { cwd: crate, env: e, stdio: ['ignore', 'inherit', 'pipe'], encoding: 'utf8', maxBuffer: 256 << 20, timeout: Number(process.env.ROOM_RS_CARGO_CAP || 3600) * 1000, killSignal: 'SIGKILL' }), retryS = RETRY_S) {
  for (let attempt = 0; ; attempt++) {
    const t0 = Date.now();
    const r = run(args, env);
    const err = `${r.stderr || ''}`;
    if (err) process.stderr.write(err);
    if (r.status === 0) return;
    const s = (Date.now() - t0) / 1000;
    const why = r.error ? `${r.error.message}\n` : r.signal ? `cargo ended by ${r.signal}\n` : '';
    if (attempt === 0 && !r.error && !r.signal && s < retryS && !compilerError(err)) {
      const n = clearFingerprints(target, localCrates());
      console.error(`room-wasm.mjs: cargo failed in ${s.toFixed(1)} s with no compiler error (a stale cache entry?): retrying once with ${n} entries of this tree's crates cleared in ${target}`);
      continue;
    }
    throw new Error(`cargo ${args.join(' ')} failed (exit ${r.status ?? r.signal}, ${s.toFixed(1)} s${attempt ? ', after the one retry' : ''}); the error:\n${errorHead(why + err)}`);
  }
}

/* cargo's build of the crate for wasm32 into `target`; returns the built file. `test`: the test build (ensureTest) */
export function build(target, test = false, quick = false, features = process.env.ROOM_WASM_FEATURES || '') {
  mkdirSync(target, { recursive: true });
  const flags = [...remap, ...(test ? ['--cfg', 'tb_test_acts'] : [])];
  for (const a of buildC(target)) flags.push(`-Clink-arg=${a}`);
  /* (quick: a control's build, `plant`: no LTO, many codegen units, incremental; the same Rust and the same C, so the
     same play, built in seconds after the first) */
  const q = quick ? { CARGO_PROFILE_RELEASE_LTO: 'false', CARGO_PROFILE_RELEASE_CODEGEN_UNITS: '16', CARGO_PROFILE_RELEASE_INCREMENTAL: 'true' } : {};
  const lv = test ? { CARGO_PROFILE_RELEASE_OPT_LEVEL: 's' } : {};
  /* (the floor solver alone in every module since the switch, port M4: room-wasm/build.rs; the C's archive stays on the
     line and the linker takes only the trig from it) */
  /* (features: `space` for the Jump 3D build (ensure-space, cached under its own name); ROOM_WASM_FEATURES=space a
     measuring build) */
  const feats = features ? ['--features', features] : [];
  cargoBuild(['build', '--lib', '--release', '--locked', '--target', 'wasm32-unknown-unknown', ...feats], target,
    { ...process.env, ...q, ...lv, CARGO_TARGET_DIR: target, CARGO_ENCODED_RUSTFLAGS: flags.join('\x1f'), TB_BUILD: 'browser' });
  const built = join(target, 'wasm32-unknown-unknown/release/room_wasm.wasm');
  /* (the shipped module: wasm-opt -O3, scripts/lib/wasmOpt.mjs) */
  return test || quick ? built : wasmOpt(built, join(target, 'wasm32-unknown-unknown/release/room_wasm.opt.wasm'));
}

/* (handover-01) the Jump 3D build (cargo feature `space`), fetched by the page only for a room with jump3d on
   (server/rsRoomSource.ts roomRsWantSpace); the shipped room_rs.wasm is untouched by it */
export const SPACE_WASM = join(root, 'src/server/room_rs_space.wasm');
export const SPACE_STAMP = join(root, 'src/server/room_rs_space.stamp');

/* whether this tree has the 3D module's sources: room-wasm/Cargo.toml names the `space` feature. A tree
   from before the Rapier 3D room has none, and ensure-space then skips with one line instead of failing. Cargo itself
   is asked (spaceFeature), never a hand-written TOML reader. No room-wasm/Cargo.toml: no. A manifest whose text has no
   "space" and no backslash (a quoted key could spell it \u0073pace) cannot name the feature: no, without cargo. Else
   cargo metadata; when it cannot run or the manifest does not parse this throws, so a tree that cannot be told is never
   skipped silently. */
export function spaceFeature(manifest) {
  let out;
  try {
    out = execFileSync('cargo', ['metadata', '--no-deps', '--offline', '--format-version', '1', '--manifest-path', manifest],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26, timeout: 60000 });
  } catch (e) {
    const why = e.code === 'ENOENT' ? 'cargo is not installed' : String(e.stderr || e.message).trim().split('\n')[0].slice(0, 200);
    throw new Error(`cannot tell whether room-wasm/Cargo.toml names a \`space\` feature: ${why}`);
  }
  const pkg = JSON.parse(out).packages?.[0];
  if (!pkg) throw new Error('cannot tell whether room-wasm/Cargo.toml names a `space` feature: cargo metadata lists no package');
  return Object.prototype.hasOwnProperty.call(pkg.features ?? {}, 'space');
}
export function hasSpaceSources() {
  const f = join(crate, 'Cargo.toml');
  if (!existsSync(f)) return false;
  if (!/space|\\/.test(readFileSync(f, 'utf8'))) return false;
  return spaceFeature(f);
}
/* a 3D module left by an older build must not be served when this tree has no (or no fresh) one */
export function removeStaleSpace() {
  const had = [SPACE_WASM, SPACE_STAMP].filter((f) => existsSync(f));
  for (const f of had) unlinkSync(f);
  return had.length > 0;
}

export function ensure(test = false, space = false) {
  const tc = toolchain(test);
  const key = treeKey(tc);
  const dir = cacheDir();
  const cached = join(dir, `${key}${test ? '-test' : space ? '-space' : ''}.wasm`);
  const [wasm, stamp] = test ? [TEST_WASM, TEST_STAMP] : space ? [SPACE_WASM, SPACE_STAMP] : [WASM, STAMP];
  let from = 'cache';
  if (!existsSync(cached)) {
    /* (TB_ENSURE_CACHE_ONLY=1: the deploy chain's cache-first try, without a heavy lane: a miss exits 3 and builds nothing; tools/chain/steps.ts ensureRun) */
    if (process.env.TB_ENSURE_CACHE_ONLY === '1') { console.log(`NOT-CACHED: room_rs${test ? '_test' : space ? '_space' : ''}.wasm key ${key.slice(0, 12)}`); process.exit(3); }
    if (tc.missing.length) throw new Error(`the Rust room's module must be built (its sources changed since the cached build; key ${key.slice(0, 12)}) and the toolchain is missing: ${tc.missing.join('; ')}. See scripts/room-wasm.mjs.`);
    mkdirSync(dir, { recursive: true });
    const built = build(ensureTarget(test ? 'test' : space ? 'space' : ''), test, false, space ? 'space' : '');
    /* (whole or not at all: a build stopped halfway leaves no module under the key) */
    copyFileSync(built, `${cached}.part`);
    renameSync(`${cached}.part`, cached);
    from = 'built';
  }
  copyFileSync(cached, wasm);
  writeFileSync(stamp, `# ${stamp.slice(root.length + 1)}: written by scripts/room-wasm.mjs ${test ? 'ensure-test' : space ? 'ensure-space' : 'ensure'} (not in git)\nkey ${key}\nwasm ${wasmHash(wasm)}\n`);
  return { key, from, bytes: readFileSync(wasm).length };
}
/* why the test build isn't this tree's, '' when it is (scripts/lib/testRoom.ts asks before it loads it) */
export function staleTest() {
  const s = readStamp(TEST_STAMP);
  if (!s || !existsSync(TEST_WASM)) return 'no test build: node scripts/room-wasm.mjs ensure-test';
  if (s.key !== treeKey()) return 'src/server/room_rs_test.wasm was built from other sources: node scripts/room-wasm.mjs ensure-test';
  if (s.wasm !== wasmHash(TEST_WASM)) return 'src/server/room_rs_test.wasm is not the module its stamp names';
  return '';
}
/* why the module isn't this tree's, '' when it is; with `dist`, also that the built site holds its bytes */
export function stale(dist = null) {
  const s = readStamp(STAMP);
  if (!s || !existsSync(WASM)) return 'no module: node scripts/room-wasm.mjs ensure';
  if (s.dev) return 'src/server/room_rs.wasm is a dev build (room-wasm.mjs dev), never for the deploy: node scripts/room-wasm.mjs ensure';
  if (s.key !== treeKey()) return 'src/server/room_rs.wasm was built from other sources or another toolchain: node scripts/room-wasm.mjs ensure';
  if (s.wasm !== wasmHash(WASM)) return 'src/server/room_rs.wasm is not the module its stamp names';
  if (dist) {
    /* (this build's own files, vite.config.ts build-files.json: carry-assets.mjs may add the live build's older one) */
    const list = join(dist, 'build-files.json');
    const own = existsSync(list) ? JSON.parse(readFileSync(list, 'utf8')) : null;
    const files = (Array.isArray(own) ? own : own?.files ?? []).filter((f) => /(^|\/)room_rs-[\w-]+\.wasm$/.test(f));
    if (files.length !== 1) return `the built site (${dist}) lists ${files.length} room_rs modules of its own, not 1`;
    if (wasmHash(join(dist, files[0])) !== s.wasm) return `the built site's ${files[0]} is not the stamped module`;
  }
  return '';
}

/* (rapier-room) the 3D build's why-not, as stale's: a page in a 3D room refuses a module that fails to load, so a
   site shipped without it, or with another tree's, must stop here, not in a staff game */
export function staleSpace(dist = null) {
  if (!hasSpaceSources()) return ''; /* (a tree without the 3D sources has nothing to be stale) */
  const s = readStamp(SPACE_STAMP);
  if (!s || !existsSync(SPACE_WASM)) return 'no 3D module: node scripts/room-wasm.mjs ensure-space';
  if (s.key !== treeKey()) return 'src/server/room_rs_space.wasm was built from other sources or another toolchain: node scripts/room-wasm.mjs ensure-space';
  if (s.wasm !== wasmHash(SPACE_WASM)) return 'src/server/room_rs_space.wasm is not the module its stamp names';
  if (dist) {
    const list = join(dist, 'build-files.json');
    const own = existsSync(list) ? JSON.parse(readFileSync(list, 'utf8')) : null;
    const files = (Array.isArray(own) ? own : own?.files ?? []).filter((f) => /(^|\/)room_rs_space-[\w-]+\.wasm$/.test(f));
    if (files.length !== 1) return `the built site (${dist}) lists ${files.length} room_rs_space modules of its own, not 1`;
    if (wasmHash(join(dist, files[0])) !== s.wasm) return `the built site's ${files[0]} is not the stamped 3D module`;
  }
  return '';
}

const cmd = process.argv[2];
if (cmd === 'ensure' || cmd === 'ensure-test' || cmd === 'ensure-space') {
  try {
    if (cmd === 'ensure-space' && !hasSpaceSources()) {
      console.log('room_rs_space.wasm: skipped, this tree has no 3D module sources (no `space` feature in room-wasm/Cargo.toml)');
      if (removeStaleSpace()) console.log('room_rs_space.wasm: removed an old 3D module left in src/server');
      process.exit(0);
    }
    const t0 = Date.now();
    const r = ensure(cmd === 'ensure-test', cmd === 'ensure-space');
    console.log(`${cmd === 'ensure-test' ? 'room_rs_test.wasm' : cmd === 'ensure-space' ? 'room_rs_space.wasm' : 'room_rs.wasm'}: ${r.from === 'cache' ? 'from the cache' : 'built and cached'} (key ${r.key.slice(0, 12)}, ${r.bytes} bytes, ${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  } catch (e) {
    if (cmd === 'ensure-space' && removeStaleSpace()) console.error('room_rs_space.wasm: removed an old 3D module left in src/server');
    console.error(`ROOM-RS-FAILED: ${e.message}`);
    process.exit(1);
  }
} else if (cmd === 'check') {
  const at = process.argv.indexOf('--dist');
  const dist = at > 0 ? resolve(process.argv[at + 1]) : null;
  const why = stale(dist);
  console.log(why ? `ROOM-RS-STALE: ${why}` : 'room_rs.wasm is this tree’s build');
  /* (the 3D build checked where it is asked for: a built site, or --space) */
  const sw = dist || process.argv.includes('--space') ? staleSpace(dist) : '';
  if (dist || process.argv.includes('--space')) console.log(sw ? `ROOM-RS-STALE: ${sw}` : 'room_rs_space.wasm is this tree’s build');
  process.exit(why || sw ? 1 : 0);
} else if (cmd === 'key') console.log(treeKey());
else if (cmd === 'wasm') {
  const target = resolve(process.env.ROOM_WASM_TARGET || join(crate, 'target'));
  const out = resolve(process.argv[3] || join(target, 'room.wasm'));
  const tc = toolchain(false);
  if (tc.missing.length) {
    console.error(`ROOM-WASM-FAILED: the toolchain is missing: ${tc.missing.join('; ')}`);
    process.exit(1);
  }
  const built = build(target);
  mkdirSync(dirname(out), { recursive: true });
  copyFileSync(built, out);
  console.log(`${out}: ${statSync(out).size} bytes`);
} else if (cmd === 'plant') {
  /* a control's build of the test module (the tree as it is, planted edits and all), quick: never cached, never shipped */
  const target = resolve(process.env.ROOM_WASM_TARGET || join(cacheDir(), 'target-plant'));
  const out = resolve(process.argv[3] || join(target, 'room_plant.wasm'));
  const tc = toolchain(true);
  if (tc.missing.length) {
    console.error(`ROOM-WASM-FAILED: the toolchain is missing: ${tc.missing.join('; ')}`);
    process.exit(1);
  }
  const built = build(target, true, true);
  mkdirSync(dirname(out), { recursive: true });
  copyFileSync(built, out);
  console.log(`${out}: ${statSync(out).size} bytes (the test build, quick; TB_TEST_WASM=${out})`);
} else if (cmd === 'dev' || cmd === 'dev-test') {
  const test = cmd === 'dev-test';
  const tc = toolchain();
  if (tc.missing.length) {
    console.error(`ROOM-WASM-FAILED: the toolchain is missing: ${tc.missing.join('; ')}`);
    process.exit(1);
  }
  const t0 = Date.now();
  const built = build(join(cacheDir(), test ? 'target-dev-test' : 'target-dev'), test, true);
  const [wasm, stamp] = test ? [TEST_WASM, TEST_STAMP] : [WASM, STAMP];
  copyFileSync(built, wasm);
  writeFileSync(stamp, `# ${stamp.slice(root.length + 1)}: written by scripts/room-wasm.mjs ${cmd} (not in git): a quick build, never for the deploy\nkey ${treeKey(tc)}\nwasm ${wasmHash(wasm)}\ndev 1\n`);
  console.log(`${wasm.slice(root.length + 1)}: a dev build (${statSync(wasm).size} bytes, ${((Date.now() - t0) / 1000).toFixed(1)} s)`);
} else if (cmd === 'native') {
  const target = resolve(process.env.ROOM_WASM_TARGET || join(crate, 'target'));
  execFileSync('cargo', ['build', '--release', '--locked', '--bin', 'room-native', '--config', 'profile.release.opt-level=3'], {
    cwd: crate,
    stdio: 'inherit',
    env: { ...process.env, CARGO_TARGET_DIR: target, TB_BUILD: 'browser' },
  });
  console.log(join(target, 'release/room-native'));
} else if (cmd) {
  console.error('usage: node scripts/room-wasm.mjs ensure | ensure-test | ensure-space | plant [<out.wasm>] | dev | dev-test | check [--dist <dir>] [--space] | key | wasm <out.wasm> | native');
  process.exit(2);
}
