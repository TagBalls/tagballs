const WEEKLY_LIVE = true;

/* Tests and local screenshots switch it on for themselves: globalThis.__TB_WEEKLY = true before the first import (the
   browser: an init script), or TB_WEEKLY=1 for a Node server; = false (or TB_WEEKLY=0) turns it off for tests of
   other things that expect every pool map at once. Never set in production. */
const g = globalThis as { __TB_WEEKLY?: boolean; process?: { env?: Record<string, string | undefined> } };
export const WEEKLY_ON: boolean = g.__TB_WEEKLY === false || g.process?.env?.TB_WEEKLY === '0' ? false : WEEKLY_LIVE || g.__TB_WEEKLY === true || g.process?.env?.TB_WEEKLY === '1';
