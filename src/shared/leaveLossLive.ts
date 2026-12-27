const LEAVE_LOSS_LIVE = true;

const g = globalThis as { __TB_LEAVELOSS?: boolean; process?: { env?: Record<string, string | undefined> } };
export const LEAVE_LOSS_ON: boolean = g.__TB_LEAVELOSS ?? (g.process?.env?.TB_LEAVELOSS === '1' ? true : g.process?.env?.TB_LEAVELOSS === '0' ? false : LEAVE_LOSS_LIVE);
