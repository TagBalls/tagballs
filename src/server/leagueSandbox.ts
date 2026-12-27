import { type QuickJSSyncVariant } from 'quickjs-emscripten-core';

type Base = QuickJSSyncVariant;
let base: Base | null = null;
let moduleOf: (() => Promise<WebAssembly.Module>) | null = null;
/* where the metered .wasm comes from: Node, the Worker, the browser and the kit each set it once (leagueQuickjs*.ts);
   each bot gets a fresh WebAssembly memory capped at LIMITS.wasmBytes */
export function setQuickJS(b: Base, mod: () => WebAssembly.Module | Promise<WebAssembly.Module>) {
  base = b;
  let once: Promise<WebAssembly.Module> | null = null;
  moduleOf = () => (once ??= Promise.resolve(mod()));
}

