const BOT_CHAT_LIVE = true;

const g = globalThis as { __TB_BOTCHAT?: boolean; process?: { env?: Record<string, string | undefined> } };
export const BOT_CHAT_ON: boolean = g.__TB_BOTCHAT ?? (g.process?.env?.TB_BOTCHAT === '1' ? true : g.process?.env?.TB_BOTCHAT === '0' ? false : BOT_CHAT_LIVE);
