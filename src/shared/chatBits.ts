

const CHATBITS_LIVE = true;

/* Tests and local screenshots switch it on for themselves: globalThis.__TB_CHATBITS = true before the first import (the
   browser: an init script), or TB_CHATBITS=1 for a Node server. Never set in production. */
const g = globalThis as { __TB_CHATBITS?: boolean; process?: { env?: Record<string, string | undefined> } };
export const CHATBITS_ON = CHATBITS_LIVE || g.__TB_CHATBITS === true || g.process?.env?.TB_CHATBITS === '1';


