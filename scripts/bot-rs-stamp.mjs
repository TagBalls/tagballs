/* bot-rs's stamp (bot-rs/wasm.stamp): the hash of the Rust source the committed src/server/bot_rs.wasm was built from,
   and the hash of that .wasm. The deploys run on fresh trees with Node only, so the built module is committed; this
   is how a change to the Rust without a rebuild (or a .wasm swapped without its source) gets caught
   (scripts/bot-rs-stale-test.ts).
   Usage: node scripts/bot-rs-stamp.mjs write   (npm run build:botrs runs it after copying the build in)
          node scripts/bot-rs-stamp.mjs check   (exit 1 on a mismatch) */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const crate = join(root, 'bot-rs');
const wasmPath = join(root, 'src/server/bot_rs.wasm');
const stampPath = join(crate, 'wasm.stamp');

/* every file the build reads: the manifest, the lock file, and every .rs under src/, in path order */
export function sourceFiles() {
  const out = ['Cargo.toml', 'Cargo.lock'].map((f) => join(crate, f));
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.rs')) out.push(p);
    }
  };
  walk(join(crate, 'src'));
  return out;
}
export function sourceHash() {
  const h = createHash('sha256');
  /* (line ends as LF: a checkout on Windows hashes the same) */
  for (const f of sourceFiles()) h.update(relative(crate, f) + '\0' + readFileSync(f, 'utf8').replace(/\r\n/g, '\n') + '\0');
  return h.digest('hex');
}
export const wasmHash = () => createHash('sha256').update(readFileSync(wasmPath)).digest('hex');
export function readStamp() {
  if (!existsSync(stampPath)) return null;
  const o = {};
  for (const line of readFileSync(stampPath, 'utf8').split('\n')) {
    const m = /^(\w+)\s+(\S+)/.exec(line);
    if (m) o[m[1]] = m[2];
  }
  return o;
}

const cmd = process.argv[2];
if (cmd === 'write') {
  writeFileSync(stampPath, `# bot-rs/wasm.stamp: written by npm run build:botrs (scripts/bot-rs-stamp.mjs); checked by scripts/bot-rs-stale-test.ts\nsource ${sourceHash()}\nwasm ${wasmHash()}\n`);
  console.log(`wrote ${relative(root, stampPath)}`);
} else if (cmd === 'check') {
  const s = readStamp();
  const src = sourceHash(), w = wasmHash();
  const bad = !s ? 'no stamp' : s.source !== src ? 'the Rust source changed since the .wasm was built: npm run build:botrs' : s.wasm !== w ? 'src/server/bot_rs.wasm is not the build the stamp names: npm run build:botrs' : '';
  console.log(bad ? `STALE: ${bad}` : 'bot_rs.wasm is current');
  process.exit(bad ? 1 : 0);
}
