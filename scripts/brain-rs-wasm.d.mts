/* (types for scripts/brain-rs-wasm.mjs) */
export const WASM: string;
export const RUST_VERSION: string;
export const ZIG_VERSION: string;
export const BOX2D_TAG: string;
export function sourceFiles(): string[];
export function sourceHash(files?: string[], extra?: string): string;
export function wasmHash(p?: string): string;
export function readStamp(p?: string): Record<string, string> | null;
export function toolchain(): { text: string; missing: string[] };
export function treeKey(tc?: { text: string; missing: string[] }): string;
export function cacheDir(): string;
export function ensure(): { key: string; from: 'cache' | 'built'; bytes: number };
export function stale(dist?: string | null): string;
export function build(target?: string, quick?: boolean): string;
