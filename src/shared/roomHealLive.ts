export const ROOM_HEAL_LIVE = true;

/* Tests switch it with globalThis.__TB_ROOMHEAL (true or false) before the first import, or TB_ROOMHEAL=1/0. */
const g = globalThis as { __TB_ROOMHEAL?: boolean; process?: { env?: Record<string, string | undefined> } };
const env = g.process?.env?.TB_ROOMHEAL;
