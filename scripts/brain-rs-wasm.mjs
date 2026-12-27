/* The Rust bot brain's WebAssembly module (brain-wasm/ -> src/server/brain_rs.wasm), built in the deploy, never
   committed (3 MB that every server-rs landing changes). The build: the brain and the Rust room it reaches for (every
   tb-rooms module but the network's, brain-wasm/build.rs) with scope 2's games (feature scope2), and the C the room
   calls (Box2D v3.2.0 patched by native/box2d/patch-box2d.sh as server-rs/build.rs does, tb2.c, musl's float trig) built
   for wasm32 by Zig 0.13.0 and linked with Zig's wasi libc.
   - The key: the hash of every source the build reads (sourceFiles: the crate, all of tb-rooms' sources and the maps
     they include, the C, this script) and the pinned toolchain (Rust 1.99.0, Zig 0.13.0, Box2D v3.2.0): a build
     refuses any other, so a cached module is valid on any machine, with the toolchain or without.
   - The cache: one module per key, outside git (BRAIN_RS_CACHE, else node_modules/.cache/brain-rs of the nearest
     node_modules up from this tree, shared by the worktrees that link it), with cargo's target folder beside it. An
     unchanged tree costs a hash of its sources and a copy. The C's two archives have a cache of their own beside it
     (WASM_C_CACHE, else wasm-c beside brain-rs: cCacheDir, cKey), shared with scripts/room-wasm.mjs.
   - `ensure` (npm run build:brainrs; scripts/deploy-workers.mjs before the site's build) puts the module for this
     tree's key at src/server/brain_rs.wasm with its stamp (src/server/brain_rs.stamp: key and the module's hash), from
     the cache, else built and cached; with the key's module not cached and no toolchain, it fails and says what is
     missing. `check [--dist <dir>]` (the deploy, after the build): the module's stamp is this tree's key, its bytes are
     the stamp's, and the built site holds those bytes.
   The build is reproducible: the same toolchain gives the same bytes on any machine and in any folder. Cargo.lock pins
   every crate and --locked holds it; Zig is one pinned release (its own clang, headers and libc) and the C flags are
   server-rs/build.rs's; the folders the build would write into the module (the crates' folder, the tree, Box2D's and
   Zig's) are mapped to fixed names (--remap-path-prefix, -ffile-prefix-map). `bytes <out>` builds into <out> without
   the cache, to compare.
   The module is rustc's output through wasm-opt -O3 (scripts/lib/wasmOpt.mjs: binaryen version_133, only the features
   it already uses; about 11% smaller, the same keys), as the Rust room's.
   Toolchain: Rust 1.99.0 with the wasm32-unknown-unknown target (rustup target add wasm32-unknown-unknown); Zig 0.13.0
   (the release archive from ziglang.org/download/0.13.0, unpacked anywhere: ZIG=<its zig>, else zig on PATH); Box2D
   v3.2.0 (BOX2D_SRC=<a checkout>, else cloned into native/box2d/.cache/box2d as server-rs/build.rs does). With a
   toolchain in a folder of its own, set RUSTUP_HOME and CARGO_HOME and put $CARGO_HOME/bin on PATH first; and
   WASM_OPT=<binaryen version_133's wasm-opt> (`. ~/.tagballs-toolchain/env.sh` on this Mac).
   `dev`: a quick build of the tree as it is for the dev site (no LTO; stamp `dev 1`, so `check` refuses it).
   Usage: node scripts/brain-rs-wasm.mjs ensure | dev | check [--dist <dir>] | key | bytes <out.wasm> */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { holdBuildLock } from './lib/buildLock.mjs';
import { wasmOpt, withWasmOpt } from './lib/wasmOpt.mjs';

const root = resolve(new URL('..', import.meta.url).pathname);
const crate = join(root, 'brain-wasm');
export const WASM = join(root, 'src/server/brain_rs.wasm');
const STAMP = join(root, 'src/server/brain_rs.stamp');
export const RUST_VERSION = '1.99.0';
export const ZIG_VERSION = '0.13.0';
export const BOX2D_TAG = 'v3.2.0';

const walk = (d, ok, out = []) => {
  for (const e of readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const p = join(d, e.name);
    if (e.isDirectory()) walk(p, ok, out);
    else if (ok(e.name)) out.push(p);
  }
  return out;
};
/* every file the build reads: the crate's manifest, lock, build script and sources, all of tb-rooms' sources, the maps
   and room base they include, the C, and this script (its flags) */
export function sourceFiles() {
  const out = [join(crate, 'Cargo.toml'), join(crate, 'Cargo.lock'), join(crate, 'build.rs')];
  walk(join(crate, 'src'), (n) => n.endsWith('.rs'), out);
  walk(join(root, 'server-rs/src'), (n) => n.endsWith('.rs'), out);
  walk(join(root, 'server-rs/maps'), (n) => n.endsWith('.json'), out);
  walk(join(root, 'server-rs/csrc'), (n) => /\.(c|h)$/.test(n), out);
  for (const f of ['server-rs/tests/room-base.json', 'native/box2d/tb2.c', 'native/box2d/patch-box2d.sh', 'native/box2d/onepoint.patch', 'scripts/brain-rs-wasm.mjs', 'scripts/lib/wasmOpt.mjs']) out.push(join(root, f));
  return out;
}
export function sourceHash(files = sourceFiles(), extra = '') {
  const h = createHash('sha256');
  /* (line ends as LF: a checkout on Windows hashes the same) */
  for (const f of files) h.update(relative(root, f) + '\0' + readFileSync(f, 'utf8').replace(/\r\n/g, '\n') + '\0');
  h.update(extra);
  return h.digest('hex');
}
export const wasmHash = (p = WASM) => createHash('sha256').update(readFileSync(p)).digest('hex');
export function readStamp(p = STAMP) {
  if (!existsSync(p)) return null;
  const o = {};
  for (const line of readFileSync(p, 'utf8').split('\n')) {
    const m = /^(\w+)\s+(\S+)/.exec(line);
    if (m) o[m[1]] = m[2];
  }
  return o;
}

const out1 = (cmd, args, o = {}) => {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], ...o }).trim();
  } catch {
    return null;
  }
};
const zigBin = () => process.env.ZIG || 'zig';
const box2dDir = () => resolve(process.env.BOX2D_SRC || join(root, 'native/box2d/.cache/box2d'));
/* the toolchain as the key sees it; `missing`: what a build would need and isn't here */
export function toolchain() {
  const rustc = out1('rustc', ['-vV']);
  const targets = out1('rustup', ['target', 'list', '--installed']);
  const zig = out1(zigBin(), ['version']);
  const missing = [];
  if (!rustc || !rustc.includes(`release: ${RUST_VERSION}`)) missing.push(`rustc ${RUST_VERSION} (found: ${rustc ? /release: (\S+)/.exec(rustc)?.[1] : 'none'})`);
  if (targets !== null && !targets.split('\n').includes('wasm32-unknown-unknown')) missing.push('the wasm32-unknown-unknown target (rustup target add wasm32-unknown-unknown)');
  if (zig !== ZIG_VERSION) missing.push(`zig ${ZIG_VERSION} as ZIG=<path> (found: ${zig ?? 'none'})`);
  /* (the key holds the pinned versions, not what is installed: a cached module serves a machine without the toolchain,
     and a build refuses a toolchain that isn't the pinned one) */
  return { text: `rustc ${RUST_VERSION} wasm32-unknown-unknown\nzig ${ZIG_VERSION}\nbox2d ${BOX2D_TAG}`, missing };
}
/* the brain module's own toolchain: the above and wasm-opt, its last step (toolchain itself stays the C's and Rust's:
   scripts/room-wasm.mjs builds on it) */
const brainToolchain = () => withWasmOpt(toolchain());
/* this tree's key: its sources and the toolchain */
export const treeKey = (tc = brainToolchain()) => sourceHash(sourceFiles(), tc.text);
/* where built modules are kept: BRAIN_RS_CACHE, else node_modules/.cache/brain-rs of the nearest installed node_modules */
export function cacheDir() {
  if (process.env.BRAIN_RS_CACHE) return resolve(process.env.BRAIN_RS_CACHE);
  for (let d = root; ; d = dirname(d)) {
    /* (a node_modules with packages in it: a dev server leaves a node_modules/.vite in a tree that has none of its own) */
    if (existsSync(join(d, 'node_modules/.bin'))) return join(realpathSync(join(d, 'node_modules')), '.cache/brain-rs');
    if (dirname(d) === d) return join(root, 'node_modules/.cache/brain-rs');
  }
}

/* the C: Box2D v3.2.0 patched as server-rs/build.rs patches it (patch-box2d.sh, then the scalar
   path's min and max as SSE's, as for every target but x86-64), tb2.c and musl's float trig, each compiled for wasm32 by
   Zig with server-rs/build.rs's flags; one archive, and Zig's wasi libc (malloc, memcpy, sqrtf and the rest Box2D
   calls; what isn't reached is left out by the link).
   Built once per key (cKey) into the C's cache (cCacheDir: <key>/libtb2wasm.a and <key>/libc.a); a build whose key is
   there returns those paths without running Zig or reading Box2D. A miss builds in <key>.part-<pid> (the archives'
   bytes differ a little by folder, as they did by target folder before the cache, but what the link keeps of them does
   not: the modules are byte-identical with and without the cache) and renames a folder holding
   just the two files to <key>: whole or not at all, and two builds of one key at once (the chain's modules side by
   side) both end with the same files. Only Zig 0.13.0's output is ever cached under a key */
export const cCacheDir = () => (process.env.WASM_C_CACHE ? resolve(process.env.WASM_C_CACHE) : join(dirname(cacheDir()), 'wasm-c'));
/* the C's key: every file that goes into the archives (patch-box2d.sh and the patch it applies, tb2.c, all of
   server-rs/csrc: trig.h, shim/, musl/), the pinned Zig and Box2D, and buildC's own text (every flag, the min/max edit,
   the files it compiles and the libc probe) */
export function cKey() {
  const files = ['native/box2d/patch-box2d.sh', 'native/box2d/onepoint.patch', 'native/box2d/tb2.c'].map((f) => join(root, f));
  walk(join(root, 'server-rs/csrc'), () => true, files);
  return sourceHash(files, `zig ${ZIG_VERSION}\nbox2d ${BOX2D_TAG}\n${buildC.toString()}`);
}
export function buildC(target) {
  /* (one build at a time in this target folder, until this process exits: scripts/lib/buildLock.mjs) */
  holdBuildLock(target);
  /* (where the C was built before its cache: <target>/brain-c, about 30 MB a folder) */
  rmSync(join(target, 'brain-c'), { recursive: true, force: true });
  const key = cKey();
  const cdir = cCacheDir();
  const libs = [join(cdir, key, 'libtb2wasm.a'), join(cdir, key, 'libc.a')];
  if (libs.every((f) => existsSync(f))) return libs;
  mkdirSync(cdir, { recursive: true });
  /* (a miss also clears the part folders of builds that are gone: killed by a time limit) */
  for (const n of readdirSync(cdir)) {
    const pid = Number(/\.part-(\d+)$/.exec(n)?.[1]);
    if (pid && pid !== process.pid) { try { process.kill(pid, 0); } catch (e) { if (e.code === 'ESRCH') rmSync(join(cdir, n), { recursive: true, force: true }); } }
  }
  const zig = zigBin();
  const zv = out1(zig, ['version']);
  if (zv !== ZIG_VERSION) throw new Error(`the C is built by zig ${ZIG_VERSION} only, as its key says (found: ${zv ?? 'none'}): ZIG=<zig ${ZIG_VERSION}>`);
  const zlib = resolve(JSON.parse(execFileSync(zig, ['env'], { encoding: 'utf8' })).lib_dir);
  const box2d = box2dDir();
  if (!existsSync(join(box2d, 'src'))) {
    /* (cloned beside it and renamed: the modules' builds run side by side and may all find it missing) */
    const part = `${box2d}.part-${process.pid}`;
    rmSync(part, { recursive: true, force: true });
    mkdirSync(dirname(box2d), { recursive: true });
    execFileSync('git', ['clone', '--depth', '1', '--branch', BOX2D_TAG, 'https://github.com/erincatto/box2d.git', part], { stdio: 'inherit' });
    try { renameSync(part, box2d); } catch (e) { rmSync(part, { recursive: true, force: true }); if (!existsSync(join(box2d, 'src'))) throw e; }
  }
  const tag = out1('git', ['-C', box2d, 'describe', '--tags', '--exact-match']);
  if (tag !== BOX2D_TAG) throw new Error(`BOX2D_SRC (${box2d}) is ${tag ?? 'not a git checkout at a tag'}, not Box2D ${BOX2D_TAG}`);
  const out = join(cdir, `${key}.part-${process.pid}`);
  rmSync(out, { recursive: true, force: true });
  const work = join(out, 'work');
  mkdirSync(work, { recursive: true });
  for (const d of ['include', 'src']) cpSync(join(box2d, d), join(work, d), { recursive: true });
  execFileSync('sh', [join(root, 'native/box2d/patch-box2d.sh'), work], { stdio: 'inherit' });
  {
    const p = join(work, 'src/contact_solver_wide.inl');
    let t = readFileSync(p, 'utf8'), n = 0;
    for (const c of ['x', 'y', 'z', 'w'])
      for (const [from, to] of [[`r.${c} = a.${c} <= b.${c} ? a.${c} : b.${c};`, `r.${c} = a.${c} < b.${c} ? a.${c} : b.${c};`], [`r.${c} = a.${c} >= b.${c} ? a.${c} : b.${c};`, `r.${c} = a.${c} > b.${c} ? a.${c} : b.${c};`]]) {
        n += t.split(from).length - 1;
        t = t.split(from).join(to);
      }
    if (n !== 8) throw new Error('scalar min/max not found as expected in contact_solver_wide.inl');
    writeFileSync(p, t);
  }
  const env = { ...process.env, ZIG_GLOBAL_CACHE_DIR: join(out, 'zcache'), ZIG_LOCAL_CACHE_DIR: join(out, 'zcache') };
  const maps = [`-ffile-prefix-map=${out}=/c`, `-ffile-prefix-map=${root}=/tagballs`, `-ffile-prefix-map=${box2d}=/box2d`, `-ffile-prefix-map=${zlib}=/zig`];
  const trig = join(root, 'server-rs/csrc/trig.h');
  const objs = [];
  const cc = (file, flags) => {
    const o = join(out, `${objs.length}-${basename(file, '.c')}.o`);
    execFileSync(zig, ['cc', '-target', 'wasm32-wasi', ...flags, '-ffp-contract=off', '-fno-builtin', '-include', trig, ...maps, '-c', file, '-o', o], { cwd: out, env, stdio: 'inherit' });
    objs.push(o);
  };
  const b2 = ['-O3', '-std=gnu17', '-DNDEBUG', '-DTB_SPEC_FAST=32.0f', '-DB2_MAX_WORLDS=512', '-DBOX2D_DISABLE_SIMD', '-I', join(work, 'include'), '-I', join(work, 'src'), '-I', join(root, 'server-rs/csrc/shim'), '-w'];
  for (const f of readdirSync(join(work, 'src')).filter((n) => n.endsWith('.c')).sort()) cc(join(work, 'src', f), b2);
  cc(join(root, 'native/box2d/tb2.c'), b2);
  for (const f of ['sinf', 'cosf', 'atan2f', 'atanf', '__sindf', '__cosdf', '__rem_pio2f', '__rem_pio2_large']) cc(join(root, 'server-rs/csrc/musl', `${f}.c`), ['-O2', '-DTB_MUSL_INTERNALS', '-I', join(root, 'server-rs/csrc/musl'), '-w']);
  const lib = join(out, 'libtb2wasm.a');
  execFileSync(zig, ['ar', 'rcs', lib, ...objs], { cwd: out, env });
  /* (Zig builds its wasi libc on the first link that asks for it, into its cache) */
  writeFileSync(join(out, 'libc-probe.c'), 'int main(void) { return 0; }\n');
  execFileSync(zig, ['cc', '-target', 'wasm32-wasi', '-O2', join(out, 'libc-probe.c'), '-o', join(out, 'libc-probe.wasm')], { cwd: out, env });
  const libc = walk(join(out, 'zcache'), (n) => n === 'libc.a')[0];
  if (!libc) throw new Error('no wasi libc.a in Zig\u2019s cache');
  const done = join(out, 'done');
  mkdirSync(done);
  copyFileSync(lib, join(done, 'libtb2wasm.a'));
  copyFileSync(libc, join(done, 'libc.a'));
  /* (another build of this key renamed its folder first: its files are these files) */
  try { renameSync(done, join(cdir, key)); } catch (e) { if (!libs.every((f) => existsSync(f))) throw e; }
  rmSync(out, { recursive: true, force: true });
  return libs;
}

/* cargo's build of the crate, into the target folder; returns the built file */
export function build(target = join(cacheDir(), 'target'), quick = false) {
  const cargoHome = resolve(process.env.CARGO_HOME || join(homedir(), '.cargo'));
  const flags = [`--remap-path-prefix=${cargoHome}=/cargo`, `--remap-path-prefix=${root}=/tagballs`];
  const args = ['build', '--release', '--locked', '--target', 'wasm32-unknown-unknown', '--features', 'scope2'];
  const tdir = target;
  for (const a of buildC(tdir)) flags.push(`-Clink-arg=${a}`);
  execFileSync('cargo', args, {
    cwd: crate,
    stdio: 'inherit',
    /* (quick: `dev`, no LTO, incremental: the same Rust and C, built in a fraction of the time; never cached or shipped) */
    env: { ...process.env, ...(quick ? { CARGO_PROFILE_RELEASE_LTO: 'false', CARGO_PROFILE_RELEASE_CODEGEN_UNITS: '16', CARGO_PROFILE_RELEASE_INCREMENTAL: 'true' } : {}), CARGO_TARGET_DIR: tdir, CARGO_ENCODED_RUSTFLAGS: flags.join('\x1f'), TB_BUILD: 'browser' },
  });
  /* (quick: rustc's output as it is, no wasm-opt) */
  const built = join(tdir, 'wasm32-unknown-unknown/release/brain_wasm.wasm');
  return quick ? built : wasmOpt(built, join(tdir, 'wasm32-unknown-unknown/release/brain_wasm.opt.wasm'));
}

/* the module for this tree's key at src/server/brain_rs.wasm, with its stamp: from the cache, else built and cached */
export function ensure() {
  const tc = brainToolchain();
  const key = treeKey(tc);
  const dir = cacheDir();
  const cached = join(dir, `${key}.wasm`);
  let from = 'cache';
  if (!existsSync(cached)) {
    /* (TB_ENSURE_CACHE_ONLY=1: the deploy chain's cache-first try, without a heavy lane: a miss exits 3 and builds nothing; tools/chain/steps.ts ensureRun) */
    if (process.env.TB_ENSURE_CACHE_ONLY === '1') { console.log(`NOT-CACHED: brain_rs.wasm key ${key.slice(0, 12)}`); process.exit(3); }
    if (tc.missing.length) {
      throw new Error(`the Rust bot brain's module must be built (its sources changed since the cached build; key ${key.slice(0, 12)}) and the toolchain is missing: ${tc.missing.join('; ')}. See scripts/brain-rs-wasm.mjs.`);
    }
    mkdirSync(dir, { recursive: true });
    const built = build();
    /* (whole or not at all: a build stopped halfway leaves no module under the key) */
    copyFileSync(built, `${cached}.part`);
    renameSync(`${cached}.part`, cached);
    from = 'built';
  }
  copyFileSync(cached, WASM);
  writeFileSync(STAMP, `# src/server/brain_rs.stamp: written by scripts/brain-rs-wasm.mjs ensure (not in git)\nkey ${key}\nwasm ${wasmHash()}\n`);
  return { key, from, bytes: readFileSync(WASM).length };
}
/* why the module isn't this tree's, '' when it is; with `dist`, also that the built site holds its bytes */
export function stale(dist = null) {
  const s = readStamp();
  if (!s || !existsSync(WASM)) return 'no module: node scripts/brain-rs-wasm.mjs ensure';
  if (s.dev) return 'src/server/brain_rs.wasm is a dev build (brain-rs-wasm.mjs dev), never for the deploy: node scripts/brain-rs-wasm.mjs ensure';
  if (s.key !== treeKey()) return 'src/server/brain_rs.wasm was built from other sources or another toolchain: node scripts/brain-rs-wasm.mjs ensure';
  if (s.wasm !== wasmHash()) return 'src/server/brain_rs.wasm is not the module its stamp names';
  if (dist) {
    /* (this build's own files, vite.config.ts build-files.json: scripts/carry-assets.mjs may have added the live
       build's older module beside it, for its open tabs) */
    const list = join(dist, 'build-files.json');
    const own = existsSync(list) ? JSON.parse(readFileSync(list, 'utf8')) : null;
    const files = (Array.isArray(own) ? own : own?.files ?? []).filter((f) => /(^|\/)brain_rs-[\w-]+\.wasm$/.test(f));
    if (files.length !== 1) return `the built site (${dist}) lists ${files.length} brain_rs modules of its own, not 1`;
    if (wasmHash(join(dist, files[0])) !== s.wasm) return `the built site's ${files[0]} is not the stamped module`;
  }
  return '';
}

/* (the commands only when run itself: scripts/room-wasm.mjs imports this file for buildC and has commands of the same names) */
const runItself = !!process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(new URL(import.meta.url).pathname);
const cmd = runItself ? process.argv[2] : undefined;
if (cmd === 'ensure') {
  try {
    const t0 = Date.now();
    const r = ensure();
    console.log(`brain_rs.wasm: ${r.from === 'cache' ? 'from the cache' : 'built and cached'} (key ${r.key.slice(0, 12)}, ${r.bytes} bytes, ${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  } catch (e) {
    console.error(`BRAIN-RS-FAILED: ${e.message}`);
    process.exit(1);
  }
} else if (cmd === 'check') {
  const at = process.argv.indexOf('--dist');
  const why = stale(at > 0 ? resolve(process.argv[at + 1]) : null);
  console.log(why ? `BRAIN-RS-STALE: ${why}` : 'brain_rs.wasm is this tree\u2019s build');
  process.exit(why ? 1 : 0);
} else if (cmd === 'dev') {
  /* a quick build of the tree as it is for the dev site (no LTO, incremental, its own target folder), at
     src/server/brain_rs.wasm with a stamp that says `dev 1`: never cached, `check` refuses it, ensure replaces it */
  const tc = toolchain();
  if (tc.missing.length) {
    console.error(`BRAIN-RS-FAILED: the toolchain is missing: ${tc.missing.join('; ')}`);
    process.exit(1);
  }
  const t0 = Date.now();
  copyFileSync(build(join(cacheDir(), 'target-dev'), true), WASM);
  writeFileSync(STAMP, `# src/server/brain_rs.stamp: written by scripts/brain-rs-wasm.mjs dev (not in git): a quick build, never for the deploy\nkey ${treeKey(tc)}\nwasm ${wasmHash()}\ndev 1\n`);
  console.log(`src/server/brain_rs.wasm: a dev build (${readFileSync(WASM).length} bytes, ${((Date.now() - t0) / 1000).toFixed(1)} s)`);
} else if (cmd === 'key') console.log(treeKey());
else if (cmd === 'bytes') {
  const t = join(dirname(resolve(process.argv[3])), 'target');
  copyFileSync(build(t), process.argv[3]);
}
