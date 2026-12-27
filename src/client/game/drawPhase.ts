/* The client benchmark's per-layer timer (scripts/bench/client-16.mjs): a function the page gets before it loads
   (window.__TB_PHASE, tests and measurements only) and drawFrame calls at each layer's start with the layer's name, so
   the time between two calls is that layer's. Absent: null, and each mark is one null check. */
export const phase: ((name: string) => void) | null = (globalThis as { __TB_PHASE?: (name: string) => void }).__TB_PHASE ?? null;
