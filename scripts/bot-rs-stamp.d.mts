export function sourceFiles(): string[];
export function sourceHash(): string;
export function wasmHash(): string;
export function readStamp(): { source?: string; wasm?: string } | null;
