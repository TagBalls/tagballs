#!/usr/bin/env node
/* npm run setup: everything `npm run play` needs. Zig 0.13.0 and wasm-opt (Binaryen 133) are used from ZIG and WASM_OPT
   when those are set; else they are fetched once from their makers into .cache/tools and checked against the makers'
   own checksums. Rust comes from rustup (https://rustup.rs). Then: the game and the bots for the browser, the page,
   and the game server. The first run takes some minutes; later runs only build what changed. */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(new URL('..', import.meta.url).pathname), TOOLS = join(ROOT, '.cache/tools');
const linux = process.platform === 'linux', mac = process.platform === 'darwin', arm = process.arch === 'arm64';
const stop = (why) => { console.error(`setup: ${why}`); process.exit(1); };
if (!linux && !mac) stop('this script knows Linux and macOS. On Windows use WSL.');

async function get(url) {
  const r = await fetch(url);
  if (!r.ok) stop(`${url} answered ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}
async function unpack(name, url, sha, into) {
  console.log(`fetching ${name}`);
  const b = await get(url), is = createHash('sha256').update(b).digest('hex');
  if (is !== sha) stop(`${name}: the file's checksum is not the maker's`);
  mkdirSync(into, { recursive: true });
  const f = join(into, name);
  writeFileSync(f, b);
  execFileSync('tar', ['-xf', f, '-C', into, '--strip-components', '1']);
  rmSync(f);
}
async function zig() {
  if (process.env.ZIG) return process.env.ZIG;
  const dir = join(TOOLS, 'zig-0.13.0'), bin = join(dir, 'zig');
  if (!existsSync(bin)) {
    const all = JSON.parse((await get('https://ziglang.org/download/index.json')).toString()), one = all['0.13.0']?.[`${arm ? 'aarch64' : 'x86_64'}-${mac ? 'macos' : 'linux'}`];
    if (!one) stop('no Zig 0.13.0 for this machine: install it yourself and set ZIG');
    await unpack('zig.tar.xz', one.tarball, one.shasum, dir);
  }
  return bin;
}
async function wasmOpt() {
  if (process.env.WASM_OPT) return process.env.WASM_OPT;
  const dir = join(TOOLS, 'binaryen-133'), bin = join(dir, 'bin/wasm-opt');
  if (!existsSync(bin)) {
    const url = `https://github.com/WebAssembly/binaryen/releases/download/version_133/binaryen-version_133-${mac ? (arm ? 'arm64' : 'x86_64') : arm ? 'aarch64' : 'x86_64'}-${mac ? 'macos' : 'linux'}.tar.gz`;
    await unpack('binaryen.tar.gz', url, (await get(`${url}.sha256`)).toString().trim().split(/\s+/)[0], dir);
  }
  return bin;
}

if (spawnSync('cargo', ['--version']).status !== 0) stop('Rust is missing: get it from https://rustup.rs, then run this again');
if (spawnSync('rustup', ['--version']).status === 0) spawnSync('rustup', ['target', 'add', 'wasm32-unknown-unknown'], { stdio: 'inherit' });
const env = { ...process.env, ZIG: await zig(), WASM_OPT: await wasmOpt() };
const run = (say, cmd, args, cwd = ROOT) => {
  console.log(`\n== ${say}`);
  const r = spawnSync(cmd, args, { cwd, env, stdio: 'inherit' });
  if (r.status !== 0) stop(`${say} failed`);
};
run('the game for the browser', 'npm', ['run', 'build:roomrs']);
run('the bots for the browser', 'npm', ['run', 'build:brainrs']);
run('the page', 'npm', ['run', 'build']);
run('the game server', 'cargo', ['build', '--release', '--locked'], join(ROOT, 'server-rs'));
console.log('\nReady. Now: npm run play');
