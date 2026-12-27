const QP_XP_LIVE = true;

const g = globalThis as { __TB_QPXP?: boolean; process?: { env?: Record<string, string | undefined> } };
export const QP_XP_ON: boolean = g.__TB_QPXP ?? (g.process?.env?.TB_QPXP === '1' ? true : g.process?.env?.TB_QPXP === '0' ? false : QP_XP_LIVE);
