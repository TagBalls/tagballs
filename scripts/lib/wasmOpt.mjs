import { execFileSync } from 'node:child_process';

export const BINARYEN_VERSION = '133';
export const WASM_OPT_FLAGS = ['--mvp-features', '--enable-sign-ext', '--enable-nontrapping-float-to-int', '--enable-bulk-memory', '--enable-mutable-globals', '-O3'];
const bin = () => process.env.WASM_OPT || 'wasm-opt';

/* what the key holds: the pinned release and the flags */
export const wasmOptText = `binaryen version_${BINARYEN_VERSION} ${WASM_OPT_FLAGS.join(' ')}`;

/* '' when the pinned wasm-opt is here, else what is missing */
export function wasmOptMissing() {
  let v = null;
  try {
    v = execFileSync(bin(), ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {}
  return v && v.includes(`(version_${BINARYEN_VERSION})`) ? '' : `binaryen version_${BINARYEN_VERSION}'s wasm-opt as WASM_OPT=<path> (found: ${v ?? 'none'})`;
}

/* a build's toolchain ({ text, missing }, scripts/brain-rs-wasm.mjs toolchain) with wasm-opt: its pinned release and
   flags in the key's text; when `need`, missing it when it isn't here */
export function withWasmOpt(tc, need = true) {
  const m = need ? wasmOptMissing() : '';
  return { text: `${tc.text}\n${wasmOptText}`, missing: m ? [...tc.missing, m] : tc.missing };
}

/* wasm-opt <inp> into <out>, awaited */
export function wasmOpt(inp, out) {
  execFileSync(bin(), [...WASM_OPT_FLAGS, inp, '-o', out], { stdio: 'inherit', env: { ...process.env, BINARYEN_CORES: process.env.BINARYEN_CORES || '4' } });
  return out;
}
