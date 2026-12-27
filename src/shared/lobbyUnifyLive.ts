const LOBBY_UNIFY_LIVE = true;

/* Tests and local screenshots switch it for themselves: globalThis.__TB_LOBBY = true (or false, for the old screens)
   before the first import (the browser: an init script), or TB_LOBBY=1 (or 0) for a Node server. Never set in
   production. */
const g = globalThis as { __TB_LOBBY?: boolean; process?: { env?: Record<string, string | undefined> } };
const off = g.__TB_LOBBY === false || g.process?.env?.TB_LOBBY === '0';
export const LOBBY_UNIFY_ON = !off && (LOBBY_UNIFY_LIVE || g.__TB_LOBBY === true || g.process?.env?.TB_LOBBY === '1');
