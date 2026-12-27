/* types for runTmp.mjs (per-run temp files and free ports for tests) */
export function tmpFile(name: string): string;
export function freePort(): Promise<number>;
export function freePorts(n: number, step?: number): Promise<number[]>;
