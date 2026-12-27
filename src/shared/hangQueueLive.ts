const HANG_QUEUE_DEFAULT = true;
const g = globalThis as { __TB_HANG_QUEUE?: boolean };
export const HANG_QUEUE_LIVE: boolean = g.__TB_HANG_QUEUE ?? HANG_QUEUE_DEFAULT;
