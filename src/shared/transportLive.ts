const g = globalThis as { __TB_WT?: boolean; process?: { env?: Record<string, string | undefined> } };
const WEBTRANSPORT_LIVE = true;
const e = g.process?.env?.TB_WT;
export const WEBTRANSPORT = g.__TB_WT !== undefined ? g.__TB_WT : e === '1' ? true : e === '0' ? false : WEBTRANSPORT_LIVE;
/* how long a page waits for its session to open before it stays on the WebSocket */
export const WT_WAIT_MS = 4000;
export const WT_SNAP_WAIT_MS = 500;
export const WT_DRAIN_MS = 1000;
export const WT_OLD_GONE_MS = 600;
